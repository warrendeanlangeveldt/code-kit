// LEAN-15: prune only local, integrated branches created for a finished story or a short-lived agent.
// Worktree removal is separate. Never guess that an arbitrary merged branch is disposable.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { activeDeferrals } from './deferrals.mjs';
import { laneClaims } from './laneclaims.mjs';
import { readStories } from './plan.mjs';
import { waiting, readQueue } from './queue.mjs';
import { recordStatus, statePath } from './record.mjs';
import { readCache, teamOf } from './team.mjs';
import { storyOfBranch } from './teamfacts.mjs';

function git(root, args, optional = false) {
  const result = spawnSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  if (optional && result.status === 1) return '';
  if (result.status !== 0)
    throw Error(result.stderr?.trim() || 'Git could not inspect the local branches.');
  return result.stdout.trimEnd();
}
export function automaticBranches(root) {
  return (
    git(root, ['config', '--local', '--bool', '--get', 'codekit.pruneMerged'], true) === 'true'
  );
}
function planned(root, config) {
  const base = config.branches.protected[0];
  if (!base) throw Error('Branch cleanup needs a protected base.');
  const baseRef = 'refs/heads/' + base;
  const head = git(root, ['rev-parse', '--verify', baseRef]);
  const held = new Set([
    ...config.branches.protected,
    ...Object.keys(config.streams ?? {}).map((s) => 'lead/' + s),
    ...git(root, ['config', '--local', '--get-all', 'codekit.keepBranch'], true).split('\n'),
  ]);
  for (const field of git(root, ['worktree', 'list', '--porcelain', '-z']).split('\0')) {
    if (field.startsWith('branch refs/heads/')) held.add(field.slice(18));
  }
  const q = join(root, statePath(root, 'merge-queue.json'));
  if (existsSync(q)) {
    const raw = JSON.parse(readFileSync(q, 'utf8'));
    if (!Array.isArray(raw) || raw.some((e) => !e?.branch || !e.state))
      throw Error('Check the queue before cleaning branches.');
  }
  for (const e of waiting(readQueue(root))) {
    held.add(e.branch);
    for (const b of e.with ?? []) held.add(b);
  }
  const holds = new Set(activeDeferrals(root).map((e) => e.story));
  const claims = laneClaims(root);
  const team = readCache(root);
  const claimUnknown = teamOf(config) && !Array.isArray(team?.claims);
  for (const claim of team?.claims ?? []) if (claim.story) holds.add(claim.story.toUpperCase());
  for (const pull of team?.pulls ?? []) if (pull.branch) held.add(pull.branch);
  const lanes = new Set(['lead', ...Object.keys(config.lanes)]);
  const done = new Set(),
    unfinished = new Set();
  for (const story of config.docs?.plan ? readStories(root, config.docs.plan) : []) {
    (['done', 'dropped'].includes(story.status) ? done : unfinished).add(story.id);
  }
  const keepTips = new Set(
    git(root, ['for-each-ref', '--format=%(objectname)%09%(*objectname)', 'refs/tags/keep']).split(
      /[\t\n]/,
    ),
  );
  const candidates = [],
    kept = [];
  const names = git(root, [
    'for-each-ref',
    '--merged=' + head,
    '--format=%(refname:strip=2)%09%(objectname)%09%(upstream)%09%(symref)',
    'refs/heads',
  ]);
  for (const row of names.split('\n').filter(Boolean)) {
    const [branch, tip, upstream, symref] = row.split('\t');
    const lane = branch.split('/')[0],
      story = storyOfBranch(branch);
    const agent = /^worktree-agent-[a-f0-9]{8,}$/i.test(branch);
    const reason =
      held.has(branch) || keepTips.has(tip)
        ? 'protected, retained, checked out or queued'
        : upstream || symref
          ? 'tracks another ref'
          : agent
            ? null
            : !lanes.has(lane) || !story
              ? 'outside generated branch names'
              : claimUnknown || !done.has(story) || unfinished.has(story) || holds.has(story)
                ? 'story unfinished, held, claimed or unconfirmed'
                : claims.some((c) => c.lane === lane && (!c.story || c.story === story))
                  ? 'lane claimed'
                  : null;
    if (reason) kept.push({ branch, reason });
    else candidates.push({ branch, tip });
  }
  return { base, head, candidates, kept };
}
export function pruneBranches(root, config, apply = false) {
  const state = recordStatus(root);
  if (state.blocked || state.root !== root)
    throw Error('Run branch cleanup in the main checkout once migration has finished.');
  const report = { ...planned(root, config), removed: [], refused: [], receipt: null };
  if (!apply || !report.candidates.length) return report;
  // A local receipt is durable before Git changes anything. A branch name can be recreated
  // at its tip even after deletion removes its reflog. No force flag and no remote operations.
  const path = git(root, [
    'rev-parse',
    '--path-format=absolute',
    '--git-path',
    'code-kit/branch-cleanup',
  ]);
  mkdirSync(path, { recursive: true });
  report.receipt = join(path, randomUUID() + '.json');
  writeFileSync(
    report.receipt,
    JSON.stringify(
      {
        at: new Date().toISOString(),
        base: report.base,
        head: report.head,
        branches: report.candidates,
      },
      null,
      2,
    ) + '\n',
    { flag: 'wx', mode: 0o600 },
  );
  const before = report.candidates;
  for (let i = 0; i < before.length; i += 300) {
    const batch = before.slice(i, i + 300);
    if (git(root, ['rev-parse', '--verify', 'refs/heads/' + report.base]) !== report.head)
      throw Error('The base moved. Preview the remaining branches again.');
    const refs = new Set(
      git(root, [
        'for-each-ref',
        '--merged=' + report.head,
        '--format=%(refname:strip=2)%09%(objectname)',
        'refs/heads',
      ]).split('\n'),
    );
    const names = batch.filter((e) => refs.has(e.branch + '\t' + e.tip)).map((e) => e.branch);
    if (!names.length) {
      report.refused.push(...batch.map((e) => e.branch));
      continue;
    }
    // Git itself rechecks merge ancestry, locks and every checked-out branch at deletion time.
    const deleted = spawnSync('git', ['-C', root, 'branch', '-d', '--', ...names], {
      encoding: 'utf8',
    });
    if (deleted.error) throw deleted.error;
    const remaining = new Set(
      git(root, ['for-each-ref', '--format=%(refname:strip=2)', 'refs/heads']).split('\n'),
    );
    for (const e of batch)
      (remaining.has(e.branch) ? report.refused : report.removed).push(e.branch);
  }
  return report;
}

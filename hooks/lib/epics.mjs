// Stable groups are a projection of the protected plan on the existing merge queue.
import { execFileSync, spawnSync } from 'node:child_process';
import { committedStories, readStories, storyBranch } from './plan.mjs';
import { checkPhase, enforcing } from './productconfig.mjs';
import { impact, productModel } from './product.mjs';
import { isTestFile } from './testfiles.mjs';
import { ciFindings, looksLikeTest } from './ci.mjs';
import { waiting, readQueue } from './queue.mjs';
import { freshCheckout } from './checkout.mjs';

// Setup is a read. A draft can describe a mapper, but only an explicit impact
// request may run it. Never infer approval or change a gate from a command name.
export function validationPlan(root, config, files, base) {
  const policy = config?.product;
  const checks = (config?.checks ?? []).map((c) => ({
    name: c.name,
    id: c.id ?? null,
    phase: checkPhase(config, c),
    configured: c.phase ?? 'immediate',
    candidate: !c.phase && c.run.some(looksLikeTest),
    reuse: c.phase === 'epic' && c.fingerprint ? 'matching inputs' : null,
    fresh: c.phase === 'epic' && !c.fingerprint ? (c.fresh ?? 'No fingerprint configured.') : null,
  }));
  const problems = [];
  const plan = config?.docs?.plan ?? 'docs/plan.md';
  const stories = readStories(root, plan);
  const open = stories.filter(
    (s) => !['done', 'dropped'].includes(s.status) && s.lane !== 'design',
  );
  const groups = Map.groupBy(
    open.filter((s) => s.epic),
    (s) => s.epic,
  );
  const epics = [...groups].map(([id, members]) => ({ id, stories: members.map((s) => s.id) }));
  const unlinked = open.filter((s) => !s.epic || !s.scenarios?.length).map((s) => s.id);
  if (unlinked.length) problems.push('Link open stories to an Epic and Scenarios in ' + plan + '.');
  let obligations = null;
  if (policy?.map) {
    problems.push(
      'Run code-kit impact --all --json with the reviewed mapper to check the bindings.',
    );
  } else if (policy) {
    try {
      const scope = impact(root, config, productModel(root, config), { all: true });
      obligations = scope.obligations.length;
      problems.push(...scope.gaps);
    } catch (error) {
      problems.push(error.message);
    }
  }
  for (const s of open.filter((s) => s.fixes)) {
    if (!checks.some((c) => c.configured === 'regression' && c.id === s.regression))
      problems.push('Name a focused regression check for ' + s.id + ' with **Regression:**.');
  }
  const ci = ciFindings(root, base).filter((f) =>
    ['every-merge', 'every-pr', 'code-kit-checks'].includes(f.kind),
  );
  return {
    mode: policy?.mode ?? 'off',
    base,
    checks,
    epics,
    unlinked,
    obligations,
    problems,
    ci,
    testFiles: files.filter((f) => isTestFile(f, config)).length,
  };
}

export function validationPlanText(plan) {
  const lines = [
    'Epic validation (' +
      plan.mode +
      ') on ' +
      plan.base +
      '. Found ' +
      plan.testFiles +
      ' test files and ' +
      plan.epics.length +
      ' open epics.',
  ];
  for (const c of plan.checks) {
    const when =
      c.phase === 'epic' ? 'Integrated epic' : c.phase === 'regression' ? 'Focused fix' : 'Story';
    const timing =
      c.configured !== c.phase
        ? ' → ' + c.configured + ' after adoption'
        : c.candidate
          ? ' — review for epic validation'
          : '';
    const rerun = c.reuse
      ? ' Reuse only on matching inputs.'
      : c.fresh
        ? ' Run fresh. ' + c.fresh
        : '';
    lines.push(when + ' · ' + c.name + timing + '.' + rerun);
  }
  for (const e of plan.epics) lines.push(e.id + ' · ' + e.stories.join(', '));
  if (plan.unlinked.length) lines.push('Unlinked stories · ' + plan.unlinked.join(', '));
  if (plan.obligations !== null)
    lines.push(plan.obligations + ' proof obligations across all features.');
  lines.push(...plan.problems);
  for (const f of plan.ci)
    lines.push('Review repeated CI work in ' + f.file + ' (' + f.kind + ').');
  lines.push(
    plan.mode === 'enforce'
      ? 'Commit the reviewed plan and policy on the protected base. Run code-kit queue validate for the reviewed group.'
      : 'Story checks stay in place. Plan focused checks per story and broad suites per epic. Review the model and bindings before enabling enforcement.',
  );
  return lines.join('\n');
}

export const revision = (root, ref) =>
  execFileSync('git', ['-C', root, 'rev-parse', '--verify', ref], { encoding: 'utf8' }).trim();
export function epicScope(root, config, base, entries) {
  if (!enforcing(config)) return { entries, stories: [] };
  const stories = committedStories(root, config.docs.plan, base).filter(
    (s) => s.status !== 'dropped',
  );
  const seen = new Set();
  for (const s of stories) {
    if (seen.has(s.id)) throw Error('Duplicate story ' + s.id + ' in the protected plan.');
    seen.add(s.id);
  }
  const open = waiting(entries);
  const groups = new Map();
  for (const s of stories) {
    if (!s.epic) continue;
    const b = storyBranch(s);
    if (!groups.has(s.epic)) groups.set(s.epic, []);
    groups.get(s.epic).push(b);
  }
  return {
    stories,
    entries: entries.map((e) => {
      const s = stories.find((s) => storyBranch(s) === e.branch);
      if (!s?.epic || !open.includes(e)) return e;
      return {
        ...e,
        epic: s.epic,
        with: [...new Set([...(e.with ?? []), ...groups.get(s.epic)])].filter(
          (b) => b !== e.branch,
        ),
      };
    }),
  };
}

export function validateGroup(root, config, base, entries, group) {
  const { stories } = epicScope(root, config, base, entries);
  const names = group.map((m) => m.branch);
  const members = stories.filter((s) => names.includes(storyBranch(s)));
  const epics = new Set(members.map((s) => s.epic).filter(Boolean));
  for (const m of group) {
    if (!members.some((s) => storyBranch(s) === m.branch && s.epic && s.scenarios?.length))
      throw Error(
        'Assign ' +
          m.branch +
          ' to an Epic and Scenarios in the protected plan. Queue the lane’s story branch.',
      );
    if (!m.commit || !waiting(entries).some((e) => e.branch === m.branch && e.commit === m.commit))
      throw Error('Review and queue ' + m.branch + ' at its current commit.');
  }
  if (epics.size !== 1) throw Error('Use one stable epic ID for stories that land together.');
  for (const s of stories) {
    if (epics.has(s.epic) && !members.includes(s))
      throw Error('Queue ' + storyBranch(s) + ' to complete ' + s.epic + '.');
    if (!members.includes(s)) continue;
    for (const id of s.dependsOn) {
      const dep = stories.find((d) => d.id === id);
      if (!dep) throw Error('Resolve the missing dependency ' + id + ' of ' + s.id + '.');
      if (members.includes(dep) && dep.epic === s.epic) continue;
      const b = storyBranch(dep);
      const landed = entries.some(
        (e) =>
          e.branch === b &&
          e.state === 'merged' &&
          e.commit &&
          spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', e.commit, base]).status ===
            0,
      );
      if (
        !landed &&
        !(dep.status === 'done' && !dep.epic) &&
        !execFileSync(
          'git',
          [
            '-C',
            root,
            'log',
            '-1',
            '--format=%H',
            '--fixed-strings',
            '--grep=Merge ' + b + ' into ',
            base,
          ],
          { encoding: 'utf8' },
        ).trim()
      )
        throw Error('Integrate ' + id + ' before ' + s.id + '.');
    }
  }
  return { members, ids: [...epics].sort() };
}

// A lane may start from a provisional provider. Exclude only the reviewed
// commits already inherited by HEAD, pinned to the protected plan and base.
export function reviewBase(root, base, branch, config) {
  if (!enforcing(config) || !branch) return base;
  const sha = revision(root, base);
  const stories = committedStories(root, config.docs.plan, sha);
  const story = stories.find((s) => storyBranch(s) === branch);
  if (!story?.epic || !story.dependsOn.length) return base;
  const dependencies = waiting(readQueue(root)).filter(
    (entry) =>
      entry.provisional?.base === sha &&
      entry.provisional.epic === story.epic &&
      stories.some(
        (s) =>
          s.epic === story.epic &&
          story.dependsOn.includes(s.id) &&
          storyBranch(s) === entry.branch,
      ) &&
      spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', entry.commit, 'HEAD']).status ===
        0,
  );
  if (!dependencies.length) return base;
  const baseline = freshCheckout(root, sha, { prefix: 'code-kit-providers-', installsFrom: null });
  try {
    for (const dep of dependencies) {
      if (revision(root, 'refs/heads/' + dep.branch) !== dep.commit)
        throw Error('Review ' + dep.branch + ' again before relying on its handoff.');
      execFileSync(
        'git',
        [
          '-C',
          baseline.dir,
          '-c',
          'user.name=code-kit',
          '-c',
          'user.email=code-kit@localhost',
          'merge',
          '--no-edit',
          '--quiet',
          dep.commit,
        ],
        { stdio: 'pipe' },
      );
    }
    return revision(baseline.dir, 'HEAD');
  } finally {
    baseline.remove();
  }
}

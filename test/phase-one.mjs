import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  existsSync,
  statSync,
  rmSync,
  realpathSync,
  unlinkSync,
  symlinkSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { activeDeferrals, deferStories } from '../hooks/lib/deferrals.mjs';
import { readMarker, lastStatus } from '../hooks/lib/cloud.mjs';
import { recordPresence } from '../hooks/lib/adapters/hub/client.mjs';
import { actOf } from '../hooks/lib/adapters/claude.mjs';
import { laneClaims, claimLane, releaseLane } from '../hooks/lib/laneclaims.mjs';
import { startSession, endSession } from '../hooks/lib/sessions.mjs';
import { enqueue, dequeue, takeMergeLock, releaseMergeLock } from '../hooks/lib/queue.mjs';
import { reporter } from './proofs.mjs';

const results = reporter('record');

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, '../bin/code-kit.mjs');
const root = realpathSync(mkdtempSync(join(tmpdir(), 'code-kit-phase-one-')));
const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_COMMITTER_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.org',
  GIT_COMMITTER_EMAIL: 'test@example.org',
};
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
const fixture = JSON.stringify({
  ...JSON.parse(readFileSync(join(here, 'fixture.json'))),
  approvals: { lead: true, delegate: false },
});
function project(name) {
  const cwd = join(root, name);
  mkdirSync(cwd);
  const file = (p) => join(cwd, p);
  const put = (path, body) => {
    mkdirSync(dirname(file(path)), { recursive: true });
    writeFileSync(file(path), body);
  };
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  const invoke = (args, input = '', dir = cwd, status = 0) => {
    const res = spawnSync(process.execPath, args, { cwd: dir, env, encoding: 'utf8', input });
    assert.equal(res.status, status, args.join(' ') + '\n' + res.stdout + res.stderr);
    return res.stdout + res.stderr;
  };
  const kit = (...args) => invoke([cli, ...args]);
  const hook = (script, data, status = 0, args = [], dir = cwd) =>
    invoke(
      [join(here, '../hooks', script + '.mjs'), ...args],
      typeof data === 'string' ? data : JSON.stringify({ cwd: dir, ...data }),
      dir,
      status,
    );
  const bash = (command, status = 2) =>
    hook(
      'guard-bash',
      { agent_type: 'web-engineer', tool_name: 'Bash', tool_input: { command } },
      status,
    );
  const write = (path, status = 2) =>
    hook(
      'guard-paths',
      { agent_type: 'web-engineer', tool_name: 'Write', tool_input: { file_path: path } },
      status,
    );
  git('init', '-q', '-b', 'main');
  git('commit', '--allow-empty', '-qm', 'Start');
  return { cwd, file, put, git, invoke, kit, hook, bash, write };
}
try {
  {
    const { cwd, put, git, file, kit, invoke } = project('migration preflight');
    const config = JSON.parse(fixture);
    const old = '.claude/code-kit.json',
      current = '.code-kit/config.json';
    const workflow = '.github/workflows/check.yml';
    const structure = 'architecture/structure.yaml';
    const support = "support:\n  - '.claude/**'\n  - CLAUDE.md\n  - '.*'\n";
    const script = 'scripts/check path.py';
    const writeConfig = () => put(old, JSON.stringify(config));
    const commit = () => {
      git('add', '-A');
      git('commit', '-qm', 'Update migration inputs');
    };
    const preview = (...args) => JSON.parse(kit('migrate', ...args, '--json'));
    const check = { name: 'CI files', files: [old], run: ['touch should-never-run'] };
    config.checks.push(check);
    writeConfig();
    put('.gitignore', '/.agents/\n/.codex/\n/AGENTS.md\n');
    put(structure, support);
    put(script, '# ".code-kit/config.json"\nCONFIG = ROOT / ".claude" / "code-kit.json"\n');
    put(
      'tools/read.mjs',
      "/* .code-kit/config.json */\nreadFileSync(join(root,'.claude/code-kit.json'))\n",
    );
    put(workflow, '# Config read\nrun: cat .claude/code-kit.json\n');
    put('README.md', 'Use .claude/code-kit.json until migration.');
    put('comment.js', '// read .claude/code-kit.json\n/* old: .claude/state/reports/*.md */\n');
    put('data.bin', '\0.claude/code-kit.json');
    put('unrelated.ts', 'const name = ".claude/code-kit.json.old";');
    put('.claude/state/spec-check/web_st-1.md', 'evidence');
    git('add', '-f', '.claude/state/spec-check/web_st-1.md');
    commit();
    const head = git('rev-parse', 'HEAD');
    const checkBlocked = (args) => {
      const r = preview(...args);
      const failed = JSON.parse(invoke([cli, 'migrate', ...args, '--apply', '--json'], '', cwd, 1));
      assert.deepEqual(failed.problems, r.problems);
      assert.deepEqual(failed.preflight, r.preflight);
      assert.equal(git('rev-parse', 'HEAD'), head);
      assert.equal(git('status', '--porcelain'), '');
      assert.equal(existsSync(file('.code-kit')), false);
      assert.equal(existsSync(file('should-never-run')), false);
      return r.preflight;
    };
    const findings = checkBlocked([]);
    assert.deepEqual(checkBlocked(['--paused']), findings);
    assert.ok(findings.every((i) => i.blocking));
    const ignored = findings.filter((i) => i.kind === 'ignored');
    assert.deepEqual(ignored.map((i) => i.line).sort(), [1, 2, 3]);
    const paths = ignored.flatMap((i) => i.paths);
    for (const path of [
      'AGENTS.md',
      '.codex/hooks.json',
      '.agents/skills/code-kit-contract-design/SKILL.md',
    ])
      assert.ok(paths.includes(path), path);
    const place = findings.find((i) => i.kind === 'placement');
    assert.equal(place.file, structure);
    for (const path of [current, '.code-kit/state/spec-check/web_st-1.md', ...paths])
      assert.ok(place.paths.includes(path), path);
    assert.ok(!place.paths.includes(old));
    const reads = findings.filter((i) => i.kind === 'legacy-path');
    assert.deepEqual(
      reads.map((i) => i.file).sort(),
      [script, old, workflow, 'tools/read.mjs'].sort(),
    );
    assert.equal(reads.find((i) => i.file === script).line, 2);
    assert.match(
      kit('migrate'),
      /Blocked\. scripts\/check path\.py .*line 2.*\.code-kit\/config\.json/,
    );
    // A fix that is only in the paused checkout would not protect the move's commit.
    put(script, 'CONFIG = ROOT / ".code-kit" / "config.json"\n');
    assert.ok(preview('--paused').preflight.some((i) => i.file === script));
    put(
      script,
      'CONFIG = ROOT / ".code-kit" / "config.json"\nif not CONFIG.exists(): CONFIG = ROOT / ".claude" / "code-kit.json"\n',
    );
    put(
      'tools/read.mjs',
      "read(exists('.code-kit/config.json') ? '.code-kit/config.json' : '.claude/code-kit.json');",
    );
    put(workflow, 'run: cat .code-kit/config.json\n');
    put('.gitignore', '/.codex/*\n!/.codex/hooks.json\n');
    check.files.push(current);
    writeConfig();
    put(
      structure,
      support +
        "  - '.code-kit/**'\n  - '.codex/hooks.json'\n  - '.agents/skills/code-kit-*/**'\n  - AGENTS.md\n",
    );
    commit();
    put('scripts/exclusions.py', "HISTORY = ['.claude/state/']\n");
    commit();
    put('untracked.py', 'path = ".claude/code-kit.json"');
    assert.deepEqual(preview().problems, []);
    const advice = preview('--paused').preflight;
    assert.equal(advice.length, 1);
    assert.equal(advice[0].blocking, false);
    assert.equal(advice[0].file, 'scripts/exclusions.py');
    assert.match(kit('migrate'), /Review\. scripts\/exclusions\.py/);
    // A machine-specific exclude introduced after preview must still stop apply.
    put('.git/info/exclude', '/AGENTS.md\n');
    assert.match(invoke([cli, 'migrate', '--apply'], '', cwd, 1), /ignores AGENTS\.md/);
    assert.equal(existsSync(file('.code-kit')), false);
    put('.git/info/exclude', '');
    kit('migrate', '--apply');
    kit('init');
    assert.ok(existsSync(file(current)));
    assert.ok(existsSync(file('AGENTS.md')));
    assert.equal(existsSync(file('should-never-run')), false);
    results.pass(
      'preflight',
      'MIG-10 catches project dependencies and ignored wiring before a regular or paused migration',
    );
  }
  {
    const { file, put, git, kit } = project('ordinary-worktree');
    put('.claude/code-kit.json', fixture);
    put('.gitignore', '.claude/worktrees/\n');
    kit('instructions', '--write');
    git('add', '-A');
    git('commit', '-qm', 'Old record');
    const ordinary = file('.claude/worktrees/lane-test');
    git('worktree', 'add', '-q', ordinary);
    kit('migrate', '--apply');
    assert.equal(git('-C', ordinary, 'branch', '--show-current'), 'lane-test');
    assert.equal(JSON.parse(kit('check', '--json')).migration, null);
    const blocked = () => assert.match(JSON.parse(kit('next', '--json')).migration, /local record/);
    put('.claude/worktrees/lane-test/.lane', 'web');
    blocked();
    unlinkSync(join(ordinary, '.lane'));
    git('-C', ordinary, 'switch', '-q', '--detach');
    blocked();
    git('-C', ordinary, 'switch', '-qc', 'web/st-4');
    blocked();
    git('-C', ordinary, 'switch', '-q', 'lane-test');
    put('.claude/worktrees/lane-web/notes', 'unregistered');
    blocked();
    results.pass('worktrees', 'DIR-7 migration distinguishes ordinary worktrees from lane records');
  }
  {
    const { file, put, git, kit } = project('review-paths');
    put('.claude/code-kit.json', fixture);
    put('.gitignore', '.claude/state/\n');
    kit('instructions', '--write');
    git('add', '-A');
    git('commit', '-qm', 'Old record');
    const old = '.claude/state/reviews/web_st-4/view/default.png';
    const moved = '.code-kit/state/reviews/web_st-4/view/default.png';
    const reviews = '.code-kit/state/reviews.jsonl';
    const row = { verdict: 'evidence', branch: 'web/st-4', image: old, design: old, sha: 'abc' };
    const sent = JSON.stringify({ verdict: 'sent back', reason: old }) + '\n';
    const before = JSON.stringify(row) + '\r\n' + sent;
    const after = JSON.stringify({ ...row, image: moved }) + '\r\n' + sent;
    put('.claude/state/reviews.jsonl', before);
    kit('migrate', '--apply');
    assert.equal(readFileSync(file(reviews), 'utf8'), after);
    assert.equal(JSON.parse(kit('read', '--json')).reviews.evidence[0].image, moved);
    const head = git('rev-parse', 'HEAD');
    // A checkout already moved by an older CLI still has the old relative paths.
    put(reviews, before);
    assert.match(kit('migrate', '--paused'), /review screenshot/);
    assert.equal(readFileSync(file(reviews), 'utf8'), before);
    kit('migrate', '--paused', '--apply');
    assert.equal(readFileSync(file(reviews), 'utf8'), after);
    assert.equal(
      readFileSync(file('.code-kit/state/before-migration/reviews.jsonl'), 'utf8'),
      before,
    );
    assert.match(kit('migrate', '--apply'), /already in/);
    assert.equal(git('rev-parse', 'HEAD'), head);
    assert.equal(git('status', '--porcelain'), '');
    results.pass(
      'screenshots',
      'MIG-3 review screenshots follow the record, including after an earlier move',
    );
  }
  {
    const { cwd, file, git, put, kit, invoke, hook } = project('paused');
    const config = JSON.parse(fixture);
    config.approvals.delegate = { merge: true };
    put('.claude/code-kit.json', JSON.stringify(config));
    put('.claude/approval-log.jsonl', '{}\n');
    put('.gitignore', '.claude/state/\n.claude/approvals/\n.claude/worktrees/\n');
    const writer = 'apps/office/screens.evidence.spec.ts';
    put(writer, "const path = '../../.claude/state/evidence/st-2/';\n");
    put('notes.txt', 'original\n');
    put('docs/spec/plan.md', '### ST-4 A change\n\n**Lane:** web\n**Status:** review\n');
    kit('instructions', '--write');
    git('add', '-A');
    for (const name of ['a', 'b', 'c']) {
      const f = '.claude/state/reports/' + name + '.md';
      put(f, 'review ' + name);
      git('add', '-f', f);
    }
    git('commit', '-qm', 'Old record');
    const base = git('rev-parse', 'HEAD');
    git('switch', '-qc', 'lead/other');
    put('.claude/approval-log.jsonl', '{}\n{"branch":"lead/other"}\n');
    git('commit', '-qam', 'Separate approval history');
    git('switch', '-q', 'main');
    const lane = file('.claude/worktrees/lane-web');
    git('worktree', 'add', '-q', '-b', 'web/st-4', lane);
    const proof = '.claude/state/reports/web_st-4.md';
    put('.claude/worktrees/lane-web/' + proof, 'branch report');
    put('.claude/worktrees/lane-web/apps/office/title.ts', 'export const heading = "A";\n');
    git('-C', lane, 'add', '-f', proof, 'apps/office/title.ts');
    git('-C', lane, 'commit', '-qm', 'ST-4 Add the heading');
    const reviewed = git('-C', lane, 'rev-parse', 'HEAD');
    put('.claude/worktrees/lane-web/notes.txt', 'unfinished');
    put(proof, 'earlier notes');
    put('notes.txt', 'staged');
    git('add', 'notes.txt');
    put('notes.txt', 'still writing');
    put('sketch.txt', 'personal');
    enqueue(cwd, 'web/st-4', reviewed);
    const command = [cli, 'migrate', '--paused', '--apply', '--with', writer];
    assert.match(invoke([...command, '--with', 'notes.txt'], '', cwd, 1), /tracked evidence test/);
    const fail = () => invoke(command, '', cwd, 1);
    startSession(cwd, 'other');
    assert.match(fail(), /End session other/);
    endSession(cwd, 'other');
    claimLane(cwd, { lane: 'web', story: 'ST-4', session: 'x' });
    assert.match(fail(), /lanes release web/);
    releaseLane(cwd, 'web');
    takeMergeLock(cwd);
    assert.match(fail(), /queue lock/);
    releaseMergeLock(cwd);
    const queue = '.claude/state/merge-queue.json';
    const [entry] = JSON.parse(readFileSync(file(queue)));
    const merging = (pid) => put(queue, JSON.stringify([{ ...entry, state: 'merging', pid }]));
    merging(process.pid);
    assert.match(fail(), /live merge/);
    put(queue, JSON.stringify([{ ...entry, commit: base }]));
    assert.match(fail(), /queued commit/);
    merging(2147483646);
    put('.claude/approval-log.jsonl', '{}\n{}\n');
    assert.match(fail(), /tracked changes/);
    put('.claude/approval-log.jsonl', '{}\n');
    assert.match(invoke([cli, 'migrate', '--apply'], '', cwd, 1), /lead\/other/);
    const missingWriter = JSON.parse(kit('migrate', '--paused', '--json'));
    assert.ok(missingWriter.problems.some((p) => p.includes('--with ' + writer)));
    const preview = JSON.parse(kit('migrate', '--paused', '--with', writer, '--json'));
    assert.deepEqual(preview.problems, []);
    assert.ok(preview.carry.some((x) => x.includes('lead/other')));
    assert.ok(!existsSync(file('.code-kit')));
    git('worktree', 'lock', lane);
    assert.match(fail(), /step 5/);
    assert.match(invoke([cli, 'migrate', '--apply'], '', cwd, 1), /including --paused/);
    hook('guard-bash', { tool_input: { command: 'code-kit migrate --paused --apply' } }, 0);
    git('worktree', 'unlock', lane);
    invoke(command);
    assert.equal(
      git('show', 'HEAD:' + writer),
      "const path = '../../.code-kit/state/evidence/st-2/';",
    );
    assert.equal(git('show', 'HEAD:notes.txt'), 'original');
    assert.equal(git('show', ':notes.txt'), 'staged');
    assert.equal(readFileSync(file('notes.txt'), 'utf8'), 'still writing');
    assert.equal(readFileSync(file('sketch.txt'), 'utf8'), 'personal');
    assert.equal(
      readFileSync(file('.code-kit/worktrees/lane-web/notes.txt'), 'utf8'),
      'unfinished',
    );
    assert.equal(
      readFileSync(file('.code-kit/state/before-migration/reports/web_st-4.md'), 'utf8'),
      'earlier notes',
    );
    assert.equal(
      readFileSync(file('.code-kit/state/reports/web_st-4.md'), 'utf8'),
      'branch report',
    );
    assert.equal(git('rev-parse', 'web/st-4'), reviewed);
    const [kept] = JSON.parse(kit('queue', '--json'));
    assert.equal(kept.state, 'waiting');
    assert.equal(kept.commit, reviewed);
    assert.equal(kept.passed, entry.passed);
    assert.ok(existsSync(file('.codex/hooks.json')));
    assert.equal(JSON.parse(kit('verify', '--base', base, '--json')).problems, 0);
    assert.match(invoke([cli, 'queue', 'merge', '--delegated'], '', cwd, 1), /staged changes/);
    assert.equal(JSON.parse(kit('queue', '--json'))[0].state, 'waiting');
    assert.equal(git('show', ':notes.txt'), 'staged');
    git('restore', '--staged', 'notes.txt');
    assert.match(kit('queue', 'merge', '--delegated'), /Merged web\/st-4/);
    assert.equal(git('show', 'HEAD:.code-kit/state/reports/web_st-4.md'), 'branch report');
    assert.equal(git('ls-files', '.claude/state'), '');
    assert.equal(readFileSync(file('notes.txt'), 'utf8'), 'still writing');
    assert.equal(
      readFileSync(file('.code-kit/worktrees/lane-web/notes.txt'), 'utf8'),
      'unfinished',
    );
    results.pass(
      'resume',
      'MIG-9 paused migration preserves dirty checkouts, validates and resumes the reviewed queue',
    );
  }
  {
    const { cwd, file, git, put, kit, bash } = project('branches');
    put('.code-kit/config.draft.json', fixture);
    put(
      'docs/spec/plan.md',
      Array.from(
        { length: 9 },
        (_, i) =>
          '### ST-' +
          (i + 1) +
          ' Branch\n\n**Lane:** web\n**Status:** ' +
          (i === 1 ? 'in progress' : 'done') +
          '\n',
      ).join('\n'),
    );
    kit('init');
    git('add', '-A');
    git('commit', '-qm', 'Plan');
    for (const name of [
      'web/st-1',
      'web/st-2',
      'web/st-3',
      'web/st-4',
      'web/st-5',
      'web/st-6',
      'web/st-7',
      'web/st-8',
      'web/st-9',
      'web/st-10',
      'personal/topic',
      'worktree-agent-adef0123456789abc',
    ])
      git('branch', name);
    git('switch', '-q', 'web/st-3');
    git('commit', '--allow-empty', '-qm', 'Keep unmerged work');
    git('switch', '-q', 'main');
    git('config', '--local', 'codekit.keepBranch', 'web/st-4');
    git('worktree', 'add', '-q', file('other'), 'web/st-5');
    enqueue(cwd, 'web/st-6', git('rev-parse', 'web/st-6'));
    kit('queue', 'add', 'web/st-6', '--with', 'web/st-7');
    claimLane(cwd, { lane: 'web', story: 'ST-8', session: 'active' });
    deferStories(cwd, ['ST-9'], { reason: 'Still needed' });
    bash('code-kit worktrees branches --apply');
    const list = () =>
      JSON.parse(kit('worktrees', 'branches', '--json')).candidates.map((e) => e.branch);
    put(
      '.code-kit/state/team.json',
      JSON.stringify({ at: new Date().toISOString(), claims: [{ story: 'ST-1' }] }),
    );
    assert.deepEqual(list(), ['worktree-agent-adef0123456789abc']);
    put('.code-kit/state/team.json', JSON.stringify({ at: new Date().toISOString(), claims: [] }));
    assert.deepEqual(list(), ['web/st-1', 'worktree-agent-adef0123456789abc']);
    kit('worktrees', 'prune');
    assert.equal(list().length, 2);
    const r = JSON.parse(kit('worktrees', 'branches', '--apply', '--json'));
    assert.deepEqual(r.removed, ['web/st-1', 'worktree-agent-adef0123456789abc']);
    assert.equal(JSON.parse(readFileSync(r.receipt)).branches[0].tip, git('rev-parse', 'HEAD'));
    assert.deepEqual(list(), []);
    git('branch', 'web/st-1');
    git('config', '--local', 'codekit.pruneMerged', 'true');
    kit('worktrees', 'prune');
    assert.equal(git('branch', '--list', 'web/st-1'), '');
    for (const name of [
      'web/st-2',
      'web/st-3',
      'web/st-4',
      'web/st-5',
      'web/st-6',
      'web/st-7',
      'web/st-8',
      'web/st-9',
      'web/st-10',
      'personal/topic',
      'main',
    ])
      assert.ok(git('branch', '--list', name), name);
    results.pass(
      'prune',
      'LEAN-15 automatic and manual branch pruning keep protected, unfinished, queued and checked out branches',
    );
  }
  {
    const { cwd, file, put, kit, git, invoke, hook, bash, write } = project('fresh');
    assert.match(kit('migrate'), /nothing to move/);
    put('.code-kit/config.draft.json', fixture);
    put('.gitignore', 'dist/\n');
    kit('init');
    assert.equal(readFileSync(file('.gitignore'), 'utf8'), 'dist/\n');
    assert.equal(existsSync(file('.claude/code-kit.json')), false);
    const config = JSON.parse(kit('check', '--json'));
    assert.equal(config.layout, 'new');
    assert.equal(config.record.config, '.code-kit/config.json');
    const agent = '.claude/agents/web-engineer.md';
    const original = readFileSync(file(agent), 'utf8');
    assert.match(original, /\.code-kit\/state/);
    unlinkSync(file(agent));
    kit('init');
    assert.equal(readFileSync(file(agent), 'utf8'), original);
    assert.match(kit('adapters'), /claude .*session-start.*worktree.*write.*shell.*agent/);
    git('add', '-A');
    git('commit', '-qm', 'Setup');
    const personalised = original + '\nRead the maintainers guide first.\n';
    put(agent, personalised);
    git('commit', '-qam', 'Document the lane');
    unlinkSync(file(agent));
    kit('init');
    assert.equal(readFileSync(file(agent), 'utf8'), personalised);
    unlinkSync(file('.code-kit/.gitignore'));
    put('.code-kit/.gitattributes', 'bad');
    hook('guard-bash', { tool_input: { command: 'git status' } });
    assert.equal(
      readFileSync(file('.code-kit/.gitignore'), 'utf8'),
      'state/\napprovals/\nworktrees/\nconfig.draft.json\n',
    );
    assert.match(git('check-attr', 'merge', '.code-kit/approval-log.jsonl'), /union/);
    kit('approve', 'dep-dayjs', '--lane', 'web', '--reason', 'Dates');
    assert.ok(existsSync(file('.code-kit/approvals/web/dep-dayjs')));
    assert.match(readFileSync(file('.code-kit/approval-log.jsonl'), 'utf8'), /dep-dayjs/);
    git('add', '.code-kit/approval-log.jsonl');
    git('commit', '-qm', 'Record the grant');
    bash('cd .code-kit && echo x > state/loop.json');
    for (const path of [
      '.code-kit/config.json',
      '.code-kit/state/loop.json',
      '.code-kit/approval-log.jsonl',
      '.code-kit/approvals/web/kit',
      '.claude/code-kit.json',
      '.claude/approvals/web/kit',
      '.claude/approval-log.jsonl',
    ])
      write(path);
    bash('echo {} > .code-kit/approvals/web/kit');
    bash('echo {} > .code-kit/state/loop.json');
    bash('echo {} > .claude/code-kit.json');
    bash('echo {} | node hooks/guard-paths.mjs');
    bash('node hooks/lib/adapters/claude.mjs');
    bash('code-kit migrate --apply');
    assert.match(hook('guard-paths', '{', 2), /couldn't read/);
    hook('post-edit-check', '{');
    assert.match(readFileSync(file('.code-kit/state/events/lead.jsonl'), 'utf8'), /unreadable/);
    hook('guard-paths', { tool_name: 'MultiWrite', tool_input: { file_path: 'test.ts' } }, 2);
    hook(
      'guard-paths',
      {
        tool_name: 'Write',
        tool_input: { file_path: 'apps/office/x.ts', paths: ['.code-kit/config.json'] },
      },
      2,
    );
    const act = actOf({
      hook_event_name: 'PreToolUse',
      tool_name: 'Write',
      cwd,
      tool_input: { file_path: 'src/a.ts' },
    });
    assert.equal(act.event, 'before');
    assert.deepEqual(act.call.paths, [file('src/a.ts')]);
    hook('guard-agent', {
      session_id: 'lead',
      tool_input: {
        subagent_type: 'web-engineer',
        isolation: 'worktree',
        description: 'Build ST-4',
      },
    });
    const lane = hook('worktree-create', { name: 'agent-99' }).trim();
    assert.equal(lane, file('.code-kit/worktrees/lane-web'));
    assert.equal(JSON.parse(kit('sessions', '--json'))[0].tool, 'claude');
    git('-C', lane, 'switch', '-qc', 'web/st-4');
    invoke([cli, 'save-report', 'spec-check'], '| Requirement | Status |\n', lane);
    assert.ok(existsSync(file('.code-kit/state/spec-check/web_st-4.md')));
    assert.ok(!existsSync(join(lane, '.code-kit/state/spec-check/web_st-4.md')));
    hook(
      'guard-paths',
      { agent_type: 'web-engineer', tool_input: { file_path: 'apps/office/page.ts' } },
      0,
      [],
      lane,
    );
    const many = hook(
      'guard-paths',
      {
        agent_type: 'web-engineer',
        tool_name: 'Write',
        tool_input: { file_path: 'apps/office/page.ts', paths: ['.code-kit/config.json'] },
      },
      2,
      [],
      lane,
    );
    assert.match(many, /config.json/);
    hook(
      'guard-paths',
      { tool_name: 'mcp__files__save', tool_input: { path: '.code-kit/config.json' } },
      2,
      ['other'],
      lane,
    );
    // Run a real lane edit through both guards, log its result and hand the branch back.
    const who = { agent_id: 'web-4', agent_type: 'web-engineer', session_id: 'lead' };
    const edit = {
      ...who,
      tool_name: 'Write',
      tool_use_id: 'edit-4',
      tool_input: {
        file_path: join(lane, 'apps/office/page.ts'),
        content: 'export const title = "Office";\n',
      },
    };
    hook('guard-paths', edit, 0, [], lane);
    hook('act', edit, 0, ['start'], lane);
    mkdirSync(dirname(edit.tool_input.file_path), { recursive: true });
    writeFileSync(edit.tool_input.file_path, edit.tool_input.content);
    hook('post-edit-check', edit, 0, [], lane);
    hook('act', edit, 0, ['end'], lane);
    git('-C', lane, 'add', 'apps/office/page.ts');
    hook(
      'guard-bash',
      { ...who, tool_input: { command: 'git commit -m "ST-4 Office title"' } },
      0,
      [],
      lane,
    );
    git('-C', lane, 'commit', '-qm', 'ST-4 Office title');
    assert.match(hook('stop-check', who, 2, [], lane), /full report/);
    invoke(
      [cli, 'save-report', 'report'],
      'ST-4. Added the office title and checked the guarded edit.\n',
      lane,
    );
    hook('stop-check', who, 0, [], lane);
    hook('act', who, 0, ['handback'], lane);
    assert.equal(laneClaims(cwd).length, 0);
    const history = JSON.parse(kit('replay', 'ST-4', '--json')).acts;
    assert.ok(history.some((a) => a.kind === 'edit') && history.some((a) => a.kind === 'handback'));
    assert.ok(history.every((a) => a.tool === 'claude'));
    assert.equal(existsSync(join(lane, '.code-kit/state')), false);
    assert.equal(existsSync(file('.claude/state')), false);
    const plain = hook('worktree-create', { name: 'agent-101' }).trim();
    assert.equal(plain, file('.claude/worktrees/agent-101'));
    hook('worktree-done', { agent_id: '101' });
    assert.equal(existsSync(plain), false);
    assert.equal(git('status', '--porcelain'), '');
    const before = file('.code-kit/.gitignore');
    unlinkSync(before);
    symlinkSync(file('.gitignore'), before);
    assert.match(hook('guard-bash', { tool_input: { command: 'git status' } }, 2), /symbolic link/);
    assert.equal(readFileSync(file('.gitignore'), 'utf8'), 'dist/\n');
    unlinkSync(before);
    kit('check');
    git('switch', '-qc', 'history');
    kit('approve', 'dayjs', '--reason', 'One');
    git('commit', '-qam', 'First grant');
    git('switch', '-q', 'main');
    kit('approve', 'zod', '--reason', 'Two');
    git('commit', '-qam', 'Second grant');
    git('merge', '-q', '--no-edit', 'history');
    const grants = readFileSync(file('.code-kit/approval-log.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map(JSON.parse);
    assert.equal(grants.length, 3);
    assert.ok(grants.every((g) => g.tool === 'claude'));
    put('.claude/code-kit.json', '{}');
    assert.match(write('apps/office/page.ts'), /two places/);
    assert.match(invoke([cli, 'approve', 'dep-x', '--reason', 'x'], '', cwd, 1), /migrate/);
    const read = JSON.parse(kit('read', '--json'));
    assert.equal(read.next.step, 'wait');
    assert.match(read.migration, /two places/);
    assert.match(kit('status'), /migrate/);
    assert.match(kit('next'), /migrate/);
    assert.match(kit('check'), /migrate/);
  }
  {
    const { cwd, file, git, put, invoke } = project('legacy-ownership');
    put('.claude/code-kit.json', fixture);
    put('.gitattributes', '.claude/approval-log.jsonl merge=union\n');
    git('add', '-A');
    git('commit', '-qm', 'Old project without an owner for the root attributes');
    assert.match(invoke([cli, 'migrate', '--apply'], '', cwd, 1), /ownership of .gitattributes/);
    assert.equal(existsSync(file('.code-kit')), false);
  }
  {
    const { cwd, file, git, put, kit, invoke, hook, bash, write } = project('old');
    const oldConfig = JSON.parse(fixture);
    oldConfig.lead.paths.push('.gitattributes');
    const originalConfig = JSON.stringify(oldConfig);
    put('.claude/code-kit.json', originalConfig);
    put('.claude/approval-log.jsonl', '{"at":"2026-01-01"}\n');
    put('.claude/code-kit.baseline.json', '{}');
    put(
      '.gitignore',
      '.claude/settings.local.json\n.claude/state/\n.claude/approvals/\n.claude/worktrees/\n',
    );
    put('.gitattributes', '*.txt text\n.claude/approval-log.jsonl merge=union\n');
    put('CLAUDE.md', 'Project notes\n');
    put('.claude/agents/web-engineer.md', 'Keep these notes\n');
    kit('instructions', '--write');
    git('add', '-A');
    git('commit', '-qm', 'Old project');
    assert.match(
      bash('mkdir .code-kit && cp .claude/code-kit.json .code-kit/config.json'),
      /migrate/,
    );
    assert.match(kit('next'), /migrate/);
    assert.equal(existsSync(file('.code-kit')), false);
    assert.match(hook('session', { session_id: 'startup' }, 0, ['start']), /code-kit migrate/);
    assert.doesNotMatch(
      hook('session', { session_id: 'startup', source: 'compact' }, 0, ['start']),
      /code-kit migrate/,
    );
    hook('session', { session_id: 'startup' }, 0, ['end']);
    claimLane(cwd, { lane: 'web', story: 'ST-10', session: 's' });
    assert.equal(laneClaims(cwd).length, 1);
    const apply = [cli, 'migrate', '--apply'];
    const refused = () => invoke(apply, '', cwd, 1);
    assert.match(refused(), /ST-10.*lanes release web/);
    releaseLane(cwd, 'web');
    startSession(cwd, 'other');
    assert.match(refused(), /End session other/);
    endSession(cwd, 'other');
    enqueue(cwd, 'web/st-4', 'abc');
    assert.match(refused(), /queue/);
    dequeue(cwd, 'web/st-4');
    takeMergeLock(cwd);
    assert.match(refused(), /lock/);
    releaseMergeLock(cwd);
    git('switch', '-qc', 'change-rules');
    put('.claude/code-kit.json', originalConfig + '\n');
    git('commit', '-qam', 'Change config');
    git('switch', '-q', 'main');
    assert.match(refused(), /change-rules/);
    git('branch', '-D', 'change-rules');
    put('.claude/code-kit.json', originalConfig + '\n');
    assert.match(refused(), /tracked changes/);
    put('.claude/code-kit.json', originalConfig);
    git('branch', 'local-upstream');
    git('branch', '--set-upstream-to=local-upstream');
    git('commit', '--allow-empty', '-qm', 'An unpublished change');
    assert.match(refused(), /Push the main checkout/);
    git('branch', '--unset-upstream');
    const evidence = [
      'reports/web_st-2.md',
      'spec-check/web_st-2.md',
      'reports/evidence/web/image 1.png',
    ];
    for (const item of evidence) put('.claude/state/' + item, 'Recorded proof ' + item);
    git('add', '-f', '--', ...evidence.map((item) => '.claude/state/' + item));
    git('commit', '-qm', 'Track the evidence for a reviewed branch');
    put('.claude/state/reports/local.md', 'Private notes');
    const lane = file('.claude/worktrees/lane-web');
    git('worktree', 'add', '-q', '-b', 'web/st-4', lane);
    git('-C', lane, 'commit', '--allow-empty', '-qm', 'Lane work');
    const laneHead = git('-C', lane, 'rev-parse', 'HEAD');
    const branchConfig = join(lane, '.claude/code-kit.json');
    writeFileSync(branchConfig, originalConfig + ' ');
    assert.match(refused(), /tracked changes in .*lane-web/);
    writeFileSync(branchConfig, originalConfig);
    const clone = join(root, 'teammate');
    git('clone', '-q', cwd, clone);
    const another = (...args) => invoke([cli, ...args], '', clone);
    another('approve', 'dep-zod', '--reason', 'Yes');
    writeFileSync(join(clone, '.claude/state/reports/local.md'), 'Teammate notes');
    kit('approve', 'dep-dayjs', '--lane', 'web', '--reason', 'Dates');
    const time = statSync(file('.claude/approvals/web/dep-dayjs')).mtimeMs;
    put(
      '.claude/state/events/ST-4.jsonl',
      '{"id":"a","kind":"read","phase":"start","story":"ST-4"}\n',
    );
    deferStories(cwd, ['ST-9'], { reason: 'Await a decision' });
    put('.claude/state/cloud.json', JSON.stringify({ here: true, adapter: 'sprites' }));
    put('.claude/state/cloud-status.json', JSON.stringify({ version: '0.46.0' }));
    invoke([cli, 'migrate', '--apply', '--dry-run'], '', cwd, 1);
    const before = git('status', '--porcelain');
    const preview = JSON.parse(kit('migrate', '--json'));
    assert.deepEqual(preview.problems, []);
    assert.equal(preview.lanes[0].branch, 'web/st-4');
    assert.match(preview.steps[3].description, /3 tracked evidence files/);
    assert.ok(!preview.files.some((f) => f.includes('local.md')));
    assert.equal(before, git('status', '--porcelain'));
    assert.equal(existsSync(file('.code-kit')), false);
    const commits = Number(git('rev-list', '--count', 'HEAD'));
    git('worktree', 'lock', lane);
    assert.match(refused(), /step 5.*locked/i);
    assert.match(write('apps/office/x.ts'), /migration is under way/);
    hook('guard-bash', { tool_input: { command: 'code-kit migrate --apply' } }, 0);
    bash('code-kit migrate --apply');
    bash('code-kit migrate --apply && echo x > x');
    assert.match(
      invoke([cli, 'approve', 'dayjs', '--reason', 'dates'], '', cwd, 1),
      /migration is under way/,
    );
    assert.equal(JSON.parse(kit('migrate', '--json')).steps.filter((s) => s.done).length, 4);
    git('worktree', 'unlock', lane);
    const original = git('rev-parse', 'HEAD');
    const oldLog = git('show', 'HEAD:.claude/approval-log.jsonl');
    // A Git hook can reject the commit even after the audit log has been staged.
    const gate = '.git/hooks/pre-commit';
    put(gate, '#!/bin/sh\nexit 1\n');
    chmodSync(file(gate), 0o755);
    assert.match(refused(), /step 8/i);
    unlinkSync(file(gate));
    const log = '.code-kit/approval-log.jsonl';
    const pending = readFileSync(file(log), 'utf8');
    assert.ok(pending.startsWith(oldLog + '\n'));
    put(log, pending + '{}\n');
    assert.match(refused(), /tracked changes/);
    put(log, pending);
    kit('migrate', '--apply');
    assert.equal(readFileSync(file(log), 'utf8'), pending);
    const added = pending.slice(oldLog.length).trim().split('\n').map(JSON.parse);
    assert.ok(added.every((e) => e.approval === 'lead' && e.grantedAt === null));
    assert.equal(added.filter((e) => e.file === '.code-kit/config.json').length, 1);
    assert.ok(added.some((e) => e.file === '.claude/state/' + evidence[0]));
    assert.ok(!added.some((e) => e.file.includes('local.md')));
    assert.equal(JSON.parse(kit('verify', '--base', original, '--json')).problems, 0);
    assert.equal(Number(git('rev-list', '--count', 'HEAD')), commits + 1);
    assert.equal(statSync(file('.code-kit/approvals/web/dep-dayjs')).mtimeMs, time);
    for (const item of evidence)
      assert.equal(git('show', 'HEAD:.code-kit/state/' + item), 'Recorded proof ' + item);
    assert.equal(git('ls-files', '.claude/state'), '');
    assert.equal(git('ls-files', '.code-kit/state/reports/local.md'), '');
    assert.equal(readFileSync(file('.code-kit/state/reports/local.md'), 'utf8'), 'Private notes');
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(git('-C', file('.code-kit/worktrees/lane-web'), 'rev-parse', 'HEAD'), laneHead);
    assert.equal(
      JSON.parse(invoke([cli, 'check', '--json'], '', file('.code-kit/worktrees/lane-web'))).layout,
      'new',
    );
    assert.equal(
      readFileSync(file('.gitignore'), 'utf8'),
      '.claude/settings.local.json\n.claude/worktrees/\n',
    );
    assert.equal(readFileSync(file('.gitattributes'), 'utf8'), '*.txt text\n');
    assert.match(
      readFileSync(file('CLAUDE.md'), 'utf8'),
      /^Project notes[\s\S]*\.code-kit\/config.json/,
    );
    assert.match(
      readFileSync(file('.claude/agents/web-engineer.md'), 'utf8'),
      /^Keep these notes[\s\S]*\.code-kit\/state/,
    );
    assert.match(kit('replay', 'ST-4'), /claude/);
    assert.equal(activeDeferrals(cwd)[0].story, 'ST-9');
    assert.equal(readMarker(cwd).here, true);
    assert.equal(lastStatus(cwd).version, '0.46.0');
    recordPresence(cwd, 'hub', { agent: { type: 'web', at: Date.now() } });
    assert.ok(existsSync(file('.code-kit/state/hub-presence-hub.json')));
    assert.ok(!existsSync(file('.claude/state')));
    git('-C', clone, 'pull', '--ff-only', '-q');
    assert.match(
      hook('guard-paths', { tool_input: { file_path: 'x.ts' } }, 2, [], clone),
      /local record/,
    );
    another('migrate', '--apply');
    assert.equal(git('-C', clone, 'rev-parse', 'HEAD'), git('rev-parse', 'HEAD'));
    assert.ok(existsSync(join(clone, '.code-kit/approvals/dep-zod')));
    assert.match(another('migrate'), /already/);
    assert.equal(
      readFileSync(join(clone, '.code-kit/state/reports/local.md'), 'utf8'),
      'Teammate notes',
    );
    assert.equal(git('-C', clone, 'status', '--porcelain'), '');
    // Removing a line from before the move must still fail the append-only check.
    put(log, pending.slice(oldLog.length + 1));
    put(
      '.code-kit/baseline.json',
      JSON.stringify({ layers: { 'apps/office/page.ts': ['unexpected breach'] } }),
    );
    git('commit', '-qam', 'Remove a historical entry');
    const failed = JSON.parse(invoke([cli, 'verify', '--base', original, '--json'], '', cwd, 1));
    assert.ok(failed.found.baseline.some((f) => f.includes('unexpected breach')));
    assert.ok(failed.found.protected.some((f) => f.includes('append-only')));
    results.pass(
      'evidence',
      'MIG-3 tracked evidence stays in Git and local reports stay private across resume and pull',
    );
  }
  results.pass(
    'layout',
    'DIR, ADPT and MIG: new, old, interrupted migration, linked checkout and teammate clone',
  );
  {
    // MIG-11. Each lane checkout's own old state is carried into the shared record, file by file,
    // both by a full migration and on a project an earlier version had already moved.
    const { file, put, git, kit, invoke } = project('lane-state');
    put('.claude/code-kit.json', fixture);
    put('.gitignore', '.claude/state/\n.claude/worktrees/\n');
    kit('instructions', '--write');
    git('add', '-A');
    git('commit', '-qm', 'Old record');
    const before = file('.claude/worktrees/lane-web');
    git('worktree', 'add', '-q', '-b', 'web/st-4', before);
    const tracked = '.claude/state/reports/web_st-4.md';
    put('.claude/worktrees/lane-web/' + tracked, 'committed with the branch');
    git('-C', before, 'add', '-f', tracked);
    git('-C', before, 'commit', '-qm', 'ST-4 report');
    const leave = (dir) => {
      const put2 = (rel, body) => put(join(dir, '.claude/state', rel), body);
      put2('reports/web_st-1.md', 'only the lane has this');
      put2('spec-check/web_st-2.md', 'the same everywhere');
      put2('reports/web_st-3.md', 'the lane wrote this');
      put2('evidence/st-1/shot.png', 'png');
    };
    put('.claude/state/spec-check/web_st-2.md', 'the same everywhere');
    put('.claude/state/reports/web_st-3.md', 'the record wrote this');
    leave('.claude/worktrees/lane-web');
    const lane = '.code-kit/worktrees/lane-web';
    const archive = '.code-kit/state/before-migration/lane-web/';
    const carried = () => {
      const read = (p) => readFileSync(file(p), 'utf8');
      assert.equal(read('.code-kit/state/reports/web_st-1.md'), 'only the lane has this');
      assert.equal(read('.code-kit/state/spec-check/web_st-2.md'), 'the same everywhere');
      assert.equal(read('.code-kit/state/reports/web_st-3.md'), 'the record wrote this');
      assert.equal(read(archive + 'reports/web_st-3.md'), 'the lane wrote this');
      assert.equal(read(archive + 'evidence/st-1/shot.png'), 'png');
      assert.ok(!existsSync(file(archive + 'spec-check')), 'an identical copy was kept twice');
      assert.equal(read(join(lane, tracked)), 'committed with the branch');
      assert.equal(git('-C', file(lane), 'status', '--porcelain'), '');
    };
    assert.match(
      kit('migrate'),
      /lane-web\. Carry \.claude\/worktrees\/lane-web\/\.claude\/state  1 file/,
    );
    kit('migrate', '--apply');
    carried();
    assert.match(kit('migrate', '--apply'), /already in/);

    // A project moved before lanes' state was carried: migrate offers the carry, makes no commit,
    // and leaves a lane at work to finish its story first.
    leave(lane);
    unlinkSync(file('.code-kit/state/reports/web_st-1.md'));
    rmSync(file(archive), { recursive: true });
    const head = git('rev-parse', 'HEAD');
    claimLane(file(''), { lane: 'web', story: 'ST-4', session: 'busy' });
    assert.match(kit('migrate'), /lane-web waits\. Finish ST-4/);
    assert.match(kit('migrate', '--apply'), /lane-web waits/);
    assert.ok(existsSync(file(join(lane, '.claude/state/reports/web_st-1.md'))));
    releaseLane(file(''), 'web');
    const preview = JSON.parse(kit('migrate', '--json'));
    assert.match(preview.message, /No commit is made/);
    assert.match(
      preview.steps[0].description,
      /1 file to \.code-kit\/state, 1 copy the record already holds removed, 2 files kept in/,
    );
    assert.equal(preview.left[0].tracked, 1);
    assert.match(invoke([cli, 'migrate', '--apply'], '', file(lane), 1), /Only the lead/);
    assert.match(kit('migrate', '--apply'), /Done  Carry/);
    carried();
    assert.deepEqual(laneClaims(file('')), []);
    assert.equal(git('rev-parse', 'HEAD'), head);
    assert.match(kit('migrate'), /already in/);

    // A lane's copy that differs from one saved earlier is never overwritten.
    put(join(lane, '.claude/state/evidence/st-1/shot.png'), 'another png');
    assert.match(
      invoke([cli, 'migrate', '--apply'], '', file(''), 1),
      /Resolve the earlier saved copy/,
    );
    assert.equal(readFileSync(file(archive + 'evidence/st-1/shot.png'), 'utf8'), 'png');
    results.pass(
      'lane-state',
      "MIG-11 each lane checkout's old state is carried into the record, with no file lost",
    );
  }
  results.finish();
} finally {
  rmSync(root, { recursive: true, force: true });
}

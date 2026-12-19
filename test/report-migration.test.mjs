import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  realpathSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { migrate } from '../hooks/lib/migrate.mjs';
import { collect } from '../hooks/lib/run.mjs';

const run = (cwd, cmd, ...args) =>
  execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const git = (dir, ...args) => run(dir, 'git', ...args);
const put = (file, body) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
};
const paths = ['reports', 'spec-check'].map(
  (kind) => '.code-kit/state/' + kind + '/world_st-2144.md',
);
const fresh = ['New hand-back\n', '| Requirement | Proof |\n|---|---|\n| EW-67 | done |\n'];
function setup(t) {
  const cwd = process.cwd();
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kit-reports-')));
  t.after(() => {
    process.chdir(cwd);
    rmSync(root, { recursive: true, force: true });
  });
  process.chdir(root);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'Migration test');
  git(root, 'config', 'user.email', 'test@example.invalid');
  const config = JSON.stringify({
    version: 1,
    lead: { paths: ['docs/**'] },
    lanes: { world: { agent: 'world-engineer', paths: ['games/**'] } },
    branches: { protected: ['main'] },
  });
  put(join(root, '.claude/code-kit.json'), config);
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'before migration');
  git(root, 'branch', 'world/st-2144');
  put(join(root, '.code-kit/.gitignore'), 'state/\nworktrees/\n');
  git(root, 'mv', '.claude/code-kit.json', '.code-kit/config.json');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'migrate main');
  const lane = join(root, '.code-kit/worktrees/lane-world');
  git(root, 'worktree', 'add', '-q', lane, 'world/st-2144');
  paths.forEach((p, i) => put(join(lane, p.replace('.code-kit/', '.claude/')), 'old ' + i + '\n'));
  put(join(lane, 'games/carnival.txt'), 'carnival\n');
  git(lane, 'add', '.');
  git(lane, 'commit', '-qm', 'story with reports');
  git(lane, 'merge', '-q', '--no-commit', 'main');
  for (const p of paths) {
    mkdirSync(dirname(join(lane, p)), { recursive: true });
    git(lane, 'mv', p.replace('.code-kit/', '.claude/'), p);
  }
  git(lane, 'commit', '-qm', 'sync main and preserve the two reports');
  const head = git(lane, 'rev-parse', 'HEAD');
  const main = git(root, 'rev-parse', 'HEAD');
  paths.forEach((p, i) => {
    put(join(root, p), fresh[i]);
    put(join(lane, p), fresh[i]);
  });
  const repair = (apply = true) => migrate({ root, story: 'ST-2144', apply, version: 'test' });
  return { root, lane, head, main, repair };
}

test('MIG-3 migrated reports can be saved and collected again without changing protected Git paths', (t) => {
  const { root, lane, head, main, repair } = setup(t);
  assert.equal(git(lane, 'diff', '--name-only').split('\n').length, 2);
  const cli = join(import.meta.dirname, '../bin/code-kit.mjs');
  // The temporary repository has no connection with the host's live session.
  const env = { ...process.env };
  delete env.CLAUDE_CODE_SESSION_ID;
  delete env.CODEX_THREAD_ID;
  const invoke = (...flags) =>
    JSON.parse(
      execFileSync(process.execPath, [cli, 'migrate', '--story', 'ST-2144', '--json', ...flags], {
        cwd: root,
        env,
        encoding: 'utf8',
      }),
    );
  const preview = invoke();
  assert.deepEqual(preview.problems, []);
  assert.deepEqual(preview.files, paths);
  assert.equal(git(lane, 'rev-parse', 'HEAD'), head);
  const result = invoke('--apply');
  assert.deepEqual(result.problems, []);
  assert.equal(git(lane, 'rev-parse', 'HEAD^'), head);
  assert.equal(git(root, 'rev-parse', 'HEAD'), main);
  assert.equal(git(lane, 'diff', '--name-only', 'main...HEAD'), 'games/carnival.txt');
  assert.equal(git(lane, 'status', '--porcelain'), '');
  paths.forEach((p, i) => {
    assert.equal(git(lane, 'show', head + ':' + p), 'old ' + i);
    for (const dir of [root, lane]) assert.equal(readFileSync(join(dir, p), 'utf8'), fresh[i]);
    assert.equal(readFileSync(join(root, result.archives[i]), 'utf8'), fresh[i]);
  });
  assert.equal(repair().steps.length, 0);
  assert.equal(git(lane, 'rev-parse', 'HEAD'), result.commit);
  const job = { root, cwd: lane, branch: 'world/st-2144', started: Date.now() - 1 };
  paths.forEach((p, i) => put(join(lane, p), fresh[i] + 'Updated\n'));
  collect(job);
  paths.forEach((p, i) =>
    assert.equal(readFileSync(join(root, p), 'utf8'), fresh[i] + 'Updated\n'),
  );
  assert.equal(git(lane, 'status', '--porcelain'), '');
  assert.equal(git(root, 'status', '--porcelain'), '');
});

for (const [name, change, error] of [
  ['divergent central copy', ({ root }) => put(join(root, paths[0]), 'other report'), /different/],
  ['missing report', ({ root }) => unlinkSync(join(root, paths[1])), /missing/],
  [
    'invalid spec table',
    ({ root, lane }) => {
      for (const dir of [root, lane]) put(join(dir, paths[1]), 'no table');
    },
    /report copies/,
  ],
  [
    'symlink',
    ({ root, lane }) => {
      unlinkSync(join(root, paths[0]));
      symlinkSync(join(lane, paths[0]), join(root, paths[0]));
    },
    /symbolic link/,
  ],
  ['staged edit', ({ lane }) => git(lane, 'add', '-f', '--', paths[0]), /staged/],
  ['untracked file', ({ lane }) => put(join(lane, 'untouched.txt'), 'other'), /unrelated/],
  [
    'uncommitted game change',
    ({ lane }) => put(join(lane, 'games/carnival.txt'), 'my work'),
    /unrelated/,
  ],
  [
    'active lane',
    ({ root }) =>
      put(
        join(root, '.code-kit/state/lanes/world.json'),
        JSON.stringify({
          lane: 'world',
          story: 'ST-2144',
          session: 'other',
          since: new Date().toISOString(),
        }),
      ),
    /claim/,
  ],
  [
    'queued story',
    ({ root }) =>
      put(
        join(root, '.code-kit/state/merge-queue.json'),
        JSON.stringify([{ branch: 'world/st-2144', state: 'waiting' }]),
      ),
    /queued/,
  ],
  [
    'competing archive',
    ({ root, head }) =>
      put(
        join(root, '.code-kit/state/before-migration', head, 'reports/world_st-2144.md'),
        'different',
      ),
    /different/,
  ],
  [
    'report tracked by main',
    ({ root }) => {
      git(root, 'add', '-f', '--', paths[0]);
      git(root, 'commit', '-qm', 'tracked base evidence');
    },
    /branch-only/,
  ],
]) {
  test('MIG-3 refuse ' + name + ' and preserve work', (t) => {
    const context = setup(t);
    change(context);
    const { root, lane, repair } = context;
    const state = () =>
      [root, lane].map((dir) => [
        git(dir, 'rev-parse', 'HEAD'),
        git(dir, 'status', '--porcelain'),
        git(dir, 'diff', '--cached'),
        git(dir, 'diff'),
      ]);
    const before = state();
    assert.throws(() => repair(false), error);
    assert.throws(() => repair(), error);
    assert.deepEqual(state(), before);
  });
}

test('MIG-3 commit failure restores index and releases claim for retry', (t) => {
  const { lane, head, repair } = setup(t);
  git(lane, 'config', 'commit.gpgSign', 'true');
  git(lane, 'config', 'gpg.program', join(lane, 'missing-signer'));
  assert.throws(() => repair(), /sign|gpg/i);
  assert.equal(git(lane, 'rev-parse', 'HEAD'), head);
  assert.equal(git(lane, 'diff', '--cached'), '');
  git(lane, 'config', 'commit.gpgSign', 'false');
  assert.ok(repair().commit);
});

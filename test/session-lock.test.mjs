// Count real Git calls by the process holding the session election, independent of Git speed.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { withReadMemory } from '../hooks/lib/readcache.mjs';
import { projectWorktrees } from '../hooks/lib/rules.mjs';
import {
  endSession,
  noteWrite,
  readSession,
  setTask,
  startSession,
} from '../hooks/lib/sessions.mjs';

const cli = join(import.meta.dirname, '../bin/code-kit.mjs');
const edit = join(import.meta.dirname, '../hooks/post-edit-check.mjs');
const fixture = readFileSync(new URL('fixture.json', import.meta.url));
function setup(t) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'code-kit-election-')));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const root = join(temp, 'main');
  const git = (...args) => execFileSync('git', ['-C', root, ...args]);
  mkdirSync(root);
  git('init', '-q', '-b', 'main');
  writeFileSync(join(root, '.git/info/exclude'), '.code-kit/\n');
  mkdirSync(join(root, '.code-kit'));
  writeFileSync(join(root, '.code-kit/config.json'), fixture);
  const lock = join(root, '.code-kit/state/sessions/.election');
  const log = join(temp, 'calls');
  const env = { HOME: temp, PATH: temp + ':' + process.env.PATH, LOCK: lock, LOG: log };
  // Other processes may be discovering paths while this process holds the lock.
  writeFileSync(
    join(temp, 'git'),
    `#!/bin/bash
case " $* " in
  *" worktree list "*) query=list ;;
  *" --git-common-dir "*) query=common ;;
esac
if [[ -n "$query" ]]; then
  phase=outside
  if [[ -f "$LOCK" && $(<"$LOCK") == "$PPID "* ]]; then phase=locked; fi
  echo "$phase $query" >> "$LOG"
fi
PATH="\${PATH#*:}" exec git "$@"
`,
    { mode: 0o755 },
  );
  const kit = (cwd, ...args) =>
    execFileSync(process.execPath, [cli, ...args], { cwd, env, encoding: 'utf8' });
  return { temp, root, git, lock, log, env, kit };
}

test('SESS-2 and SESS-5 resolve paths before the election, including nested starts', (t) => {
  const { temp, root, git, log, env, kit } = setup(t);
  const tree = join(temp, 'worker');
  git('worktree', 'add', '-q', '--orphan', '-b', 'worker', tree);
  function count(name, run) {
    writeFileSync(log, '');
    run();
    const calls = readFileSync(log, 'utf8').trim().split('\n');
    // The main checkout comes from --git-common-dir; a full worktree list is the slow path.
    assert.ok(calls.includes('outside common'), name);
    assert.deepEqual(
      calls.filter((line) => line.startsWith('locked ')),
      [],
      name,
    );
    return calls.filter((line) => line === 'outside list').length;
  }
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'docs/note.md'), 'Notes\n');
  count('post-edit', () =>
    execFileSync(process.execPath, [edit], {
      cwd: root,
      env,
      input: JSON.stringify({
        cwd: root,
        session_id: 'first',
        tool_input: { file_path: 'docs/note.md' },
      }),
    }),
  );
  setTask(root, 'former', { title: 'Write notes', paths: ['docs/**'], branch: 'worker' });
  endSession(root, 'former');
  // takeTask -> setTask -> startSession all run in one election.
  assert.equal(
    count('take', () => kit(tree, 'task', 'take', 'former', '--session', 'second')),
    0,
  );
  const list = () =>
    Object.fromEntries(JSON.parse(kit(root, 'sessions', '--json')).map((s) => [s.id, s]));
  const { first, second } = list();
  assert.equal(first.role, 'lead');
  assert.deepEqual(first.wrote, ['docs/note.md']);
  assert.equal(first.editing.path, 'docs/note.md');
  assert.equal(second.role, 'working');
  assert.equal(second.task.title, 'Write notes');
  assert.deepEqual(second.task.paths, ['docs/**']);
  count('lead', () => kit(tree, 'sessions', 'lead', '--session', 'second'));
  for (let i = 1; i < 14; i++) writeFileSync(join(root, 'docs', i + '.md'), 'Notes\n');
  count('stop', () =>
    execFileSync(process.execPath, [cli, 'hook', 'codex', 'Stop'], {
      cwd: root,
      env,
      input: JSON.stringify({
        cwd: root,
        session_id: 'second',
        hook_event_name: 'Stop',
        last_assistant_message: 'Wrote notes.',
      }),
    }),
  );
  const after = list();
  assert.equal(after.first.role, 'working');
  assert.equal(after.second.role, 'lead');
  assert.equal(after.second.lastTurn.text, 'Wrote notes.');
  assert.deepEqual(after.second.task, second.task);
  kit(root, 'sessions', 'lead', '--session', 'first');
  assert.equal(list().second.role, 'working');
  assert.deepEqual(JSON.parse(kit(tree, 'task', '--json', '--session', 'second')), second.task);
  count('done', () => kit(tree, 'task', 'done', '--session', 'second'));
  assert.equal(JSON.parse(kit(root, 'task', '--json', '--session', 'second')), null);
});

test('READ-3 a reused worktree path reads the new project and its record layout', (t) => {
  const { root, temp, git, kit } = setup(t);
  const tree = join(temp, 'worker');
  const add = ['worktree', 'add', '-q', '--orphan', '-b', 'worker', tree];
  git(...add);
  noteWrite(tree, 'one', 'first.md');
  assert.ok(projectWorktrees(root).includes(tree));
  withReadMemory(() => {
    assert.equal(readSession(tree, 'one').role, 'lead');
    kit(root, 'sessions', 'lead', '--session', 'two');
    noteWrite(tree, 'one', 'second.md');
    assert.equal(readSession(tree, 'one').role, 'working');
  });
  git('worktree', 'remove', tree);
  assert.deepEqual(projectWorktrees(root), [root]);
  const other = join(temp, 'legacy');
  execFileSync('git', ['init', '-q', '-b', 'main', other]);
  mkdirSync(join(other, '.claude'));
  writeFileSync(join(other, '.claude/code-kit.json'), fixture);
  execFileSync('git', ['-C', other, ...add]);
  noteWrite(tree, 'one', 'legacy.md');
  assert.deepEqual(readSession(other, 'one').wrote, ['legacy.md']);
  assert.deepEqual(readSession(root, 'one').wrote, ['second.md', 'first.md']);
});

test('SESS-2 a lead change waits for an in-flight heartbeat and preserves its update', async (t) => {
  const { root, lock, env } = setup(t);
  startSession(root, 'first', Date.now() - 61_000);
  // Pause at the real facts callback, between reading the lead and writing the new model.
  const sessions = new URL('../hooks/lib/sessions.mjs', import.meta.url);
  const heartbeat = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import { seeSession } from '${sessions}';
    import { readFileSync, writeSync } from 'node:fs';
    seeSession(process.cwd(), 'first', Date.now(), () => {
      writeSync(1, 'ready');
      readFileSync(0);
      return { model: 'updated' };
    });
  `,
    ],
    { cwd: root, env, stdio: ['pipe', 'pipe', 'inherit'] },
  );
  const closed = once(heartbeat, 'close');
  let poll;
  let contended = false;
  try {
    await Promise.race([once(heartbeat.stdout, 'data'), closed]);
    assert.equal(readFileSync(lock, 'utf8').split(' ')[0], String(heartbeat.pid));
    // Release the heartbeat only once both processes have a lock candidate.
    poll = setInterval(() => {
      const candidates = readdirSync(dirname(lock)).filter((f) => f.startsWith('.election-'));
      if (candidates.length === 2) {
        contended = true;
        clearInterval(poll);
        heartbeat.stdin.end();
      }
    }, 10);
    await promisify(execFile)(process.execPath, [cli, 'sessions', 'lead', '--session', 'second'], {
      cwd: root,
      env,
    });
  } finally {
    clearInterval(poll);
    heartbeat.stdin.end();
    assert.deepEqual(await closed, [0, null]);
  }
  assert.ok(contended);
  const first = readSession(root, 'first');
  assert.equal(first.model, 'updated');
  assert.equal(first.role, 'working');
  assert.equal(readSession(root, 'second').role, 'lead');
  assert.ok(!existsSync(lock));
});

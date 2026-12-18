// Exercise actual Stop refusals in a disposable project. Count executions,
// including failures whose diagnostic changes every time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { prepareFinish } from '../hooks/lib/run.mjs';
import { claimLane } from '../hooks/lib/laneclaims.mjs';
import { headOf } from '../hooks/lib/events.mjs';
import { reportFile } from '../hooks/lib/record.mjs';
import { runCommand } from '../hooks/lib/checks.mjs';

test('a timed-out suite cannot keep working behind the next check', async (t) => {
  if (process.platform === 'win32') return t.skip('requires POSIX process groups');
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'code-kit-timeout-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  // Both shells finish on their own even when testing the broken runner.
  const result = runCommand(
    "(trap '' TERM; echo started; sleep 3; echo late >> events) & wait",
    cwd,
    1000,
  );
  assert.equal(result.error?.code, 'ETIMEDOUT');
  assert.match(result.output, /started/);
  const next = runCommand('echo next >> events', cwd, 5000);
  assert.equal(next.status, 0, next.output);
  await new Promise((resolve) => setTimeout(resolve, 2500));
  assert.equal(readFileSync(join(cwd, 'events'), 'utf8'), 'next\n');
});

test('Stop retries preserve a refusal without rerunning unchanged checks', (t) => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'code-kit-stop-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd });
  git('init', '-q', '-b', 'main');
  const config = JSON.parse(readFileSync(new URL('fixture.json', import.meta.url)));
  config.checks = [
    {
      name: 'suite',
      files: ['workers/**'],
      run: ['echo run >> .git/runs && wc -l < .git/runs && grep -q pass workers/job.ts'],
    },
  ];
  mkdirSync(join(cwd, '.claude'));
  writeFileSync(join(cwd, '.claude/code-kit.json'), JSON.stringify(config));
  writeFileSync(join(cwd, '.gitignore'), '.claude/state/\n');
  git('add', '-A');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'setup');
  mkdirSync(join(cwd, '.claude/state/spec-check'), { recursive: true });
  writeFileSync(
    join(cwd, '.claude/state/spec-check/main.md'),
    '| Requirement | Test |\n| --- | --- |\n| TEST-1 | counted check |\n',
  );
  mkdirSync(join(cwd, 'workers'));
  const edit = (text) => writeFileSync(join(cwd, 'workers/job.ts'), text);
  const stop = (retry = true, session = 'first') => {
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('../hooks/stop-check.mjs', import.meta.url))],
      {
        cwd,
        env: { PATH: process.env.PATH, CLAUDE_PROJECT_DIR: cwd, HOME: cwd },
        encoding: 'utf8',
        input: JSON.stringify({
          cwd,
          agent_type: 'backend-engineer',
          session_id: session,
          hook_event_name: 'Stop',
          stop_hook_active: retry,
        }),
      },
    );
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /suite:.*fails/);
    return result.stderr;
  };
  const runs = () => readFileSync(join(cwd, '.git/runs'), 'utf8').trim().split('\n').length;
  edit('fail');
  const original = stop(false);
  assert.equal(runs(), 1);
  assert.equal(stop(), original);
  assert.match(stop(), /won't block on it again/);
  assert.equal(runs(), 1);
  edit('more');
  stop();
  assert.equal(runs(), 2);
  stop(true, 'second');
  assert.equal(runs(), 3);
  stop(false, 'second');
  assert.equal(runs(), 4);
});

test('PROC-2 an explicit stop without edits cannot produce a successful hand-back', (t) => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'code-kit-incomplete-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd });
  const branch = 'backend/st-1';
  git('init', '-q', '-b', branch);
  mkdirSync(join(cwd, '.code-kit/state/reports'), { recursive: true });
  writeFileSync(
    join(cwd, '.code-kit/config.json'),
    readFileSync(new URL('fixture.json', import.meta.url)),
  );
  writeFileSync(join(cwd, '.gitignore'), '.code-kit/state/\n');
  git('add', '-A');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'setup');
  const id = 'incomplete';
  const job = {
    root: cwd,
    cwd,
    branch,
    head: headOf(cwd),
    lane: 'backend',
    story: 'ST-1',
    id,
    started: Date.now(),
  };
  claimLane(cwd, { lane: job.lane, story: job.story, session: id });
  const message = 'Not finished: waiting for the required contract.';
  writeFileSync(join(cwd, reportFile(cwd, branch)), message);
  prepareFinish(job, { project: cwd, cwd, agent: { type: 'backend-engineer', id }, message });
  assert.equal(job.proof, undefined);
  assert.equal(job.refusal.reason, message);
});

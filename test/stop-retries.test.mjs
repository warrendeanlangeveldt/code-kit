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
import { runChecks, runCommand } from '../hooks/lib/checks.mjs';
import { keptCheckoutOf } from '../hooks/lib/checkout.mjs';
import { proveFix } from '../hooks/lib/regression.mjs';
import { startSession } from '../hooks/lib/sessions.mjs';

for (const missing of [false, true]) {
  test(
    'MQ-7 grouped fix ' + (missing ? 'stays queued without its tool' : 'uses the project install'),
    (t) => {
      const parent = realpathSync(mkdtempSync(join(tmpdir(), 'code-kit-partners-')));
      t.after(() => rmSync(parent, { recursive: true, force: true }));
      const cwd = join(parent, 'project');
      mkdirSync(cwd);
      const git = (...args) => execFileSync('git', args, { cwd });
      const put = (name, text) => writeFileSync(join(cwd, name), text);
      const commit = () => {
        git('add', '-A');
        git('commit', '-qm', 'test');
      };
      const cli = (...args) =>
        spawnSync(
          process.execPath,
          [fileURLToPath(new URL('../bin/code-kit.mjs', import.meta.url)), ...args],
          {
            cwd,
            env: { PATH: process.env.PATH, HOME: cwd, TMPDIR: parent },
            encoding: 'utf8',
          },
        );
      git('init', '-q', '-b', 'main');
      git('config', 'user.name', 'Test');
      git('config', 'user.email', 'fixture@localhost');
      for (const dir of ['.code-kit', 'node_modules', 'apps/office'])
        mkdirSync(join(cwd, dir), { recursive: true });
      put('.gitignore', 'node_modules/\n.code-kit/state/\n.code-kit/approvals/\n');
      put('node_modules/installed.cjs', 'module.exports = 1;');
      const fixture = JSON.parse(readFileSync(new URL('fixture.json', import.meta.url)));
      fixture.approvals = { delegate: { merge: true } };
      const command = missing
        ? 'test -f apps/office/partner || code-kit-unavailable-check'
        : 'test -f node_modules/installed.cjs || exit 127; node apps/office/value.test.cjs';
      fixture.checks = [{ name: 'unit', files: ['apps/office/**'], run: [command] }];
      put('.code-kit/config.json', JSON.stringify(fixture));
      put('apps/office/value.cjs', 'module.exports = 0;');
      commit();
      git('checkout', '-qb', 'web/fix-value');
      put('apps/office/value.cjs', 'module.exports = 1;');
      put(
        'apps/office/value.test.cjs',
        "require('node:assert/strict').equal(require('./value.cjs'), require('installed.cjs'));",
      );
      commit();
      git('checkout', '-qb', 'web/st-2', 'main');
      put('apps/office/partner', 'ready');
      commit();
      git('checkout', '-q', 'main');
      assert.equal(cli('queue', 'add', 'web/fix-value', '--with', 'web/st-2').status, 0);
      assert.equal(cli('queue', 'add', 'web/st-2').status, 0);
      const merged = cli('queue', 'merge', '--delegated');
      const report = merged.stdout + merged.stderr;
      const entries = JSON.parse(cli('queue', '--json').stdout);
      assert.equal(merged.status, missing ? 1 : 0, report);
      assert.deepEqual(
        entries.map((e) => e.state),
        Array(2).fill(missing ? 'waiting' : 'merged'),
        report,
      );
      if (!missing) {
        startSession(cwd, 'lead');
        const brief = cli('lead', '--json');
        assert.equal(brief.status, 0, brief.stderr);
        assert.deepEqual(JSON.parse(brief.stdout).worktrees, []);
      }
    },
  );
}

function npmProject(t, script) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'code-kit-regression-')));
  const root = join(parent, 'project');
  mkdirSync(root);
  const git = (...args) => execFileSync('git', args, { cwd: root });
  const save = () => {
    git('add', '-A');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'test');
  };
  git('init', '-q', '-b', 'main');
  const kept = keptCheckoutOf(root, 'code-kit-fix-');
  t.after(() => {
    for (const dir of [kept, parent]) rmSync(dir, { recursive: true, force: true });
    for (const ext of ['.installs.count', '.installs.json', '.lock'])
      rmSync(kept + ext, { force: true });
  });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { test: script } }));
  const config = { anyActor: [], checks: [{ name: 'unit', files: ['**'], run: ['npm test'] }] };
  return { parent, root, save, config };
}

test('REG-1 npm runs the whole suite once and only the changed test for both proofs', (t) => {
  // A nested Node test runner detects recursion and silently declines to run.
  const context = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  if (context !== undefined) t.after(() => (process.env.NODE_TEST_CONTEXT = context));
  const { parent, root, save, config } = npmProject(t, 'node --test');
  const log = (text) =>
    "import {appendFileSync} from 'node:fs'; appendFileSync(" +
    JSON.stringify(join(parent, 'runs')) +
    ', ' +
    text +
    ');\n';
  writeFileSync(join(root, 'value.mjs'), 'export default 0;');
  writeFileSync(join(root, 'unrelated.test.mjs'), log("'other'"));
  save();
  const from = headOf(root);
  writeFileSync(join(root, 'value.mjs'), 'export default 1;');
  writeFileSync(
    join(root, 'value.test.mjs'),
    "import value from './value.mjs'; import assert from 'node:assert/strict';\n" +
      log('String(value)') +
      'assert.equal(value, 1);',
  );
  save();
  const changed = ['value.mjs', 'value.test.mjs'];
  const checks = runChecks(config, changed, root, { kind: 'lead' });
  assert.equal(checks.failure, null, checks.failure?.output);
  const prove = () =>
    proveFix({ root, from, base: 'main', changed, config, fix: { what: 'value' } });
  assert.deepEqual(prove(), []);
  const runs = readFileSync(join(parent, 'runs'), 'utf8');
  assert.equal(runs.replaceAll('other', ''), '110');
  assert.equal(runs.match(/other/g)?.length, 1, runs);
  assert.deepEqual(config.checks[0].run, ['npm test']);
  // The current tests use the corrected signature. On the old implementation a
  // static check would fail before the runtime assertion could be observed.
  config.checks.unshift({
    name: 'typecheck',
    files: ['**'],
    run: ["grep -q 'default 1' value.mjs || (echo 'error TS2345' && exit 1)"],
  });
  assert.deepEqual(prove(), []);
  assert.equal(readFileSync(join(parent, 'runs'), 'utf8'), runs + '10');
  config.checks[0].run = ['echo broken-candidate && exit 1'];
  assert.match(prove().join(' '), /broken-candidate/);
  config.checks.shift();
  writeFileSync(
    join(root, 'value.test.mjs'),
    "import value from './value.mjs'; if (!value) throw Error('setup did not complete');",
  );
  save();
  assert.match(prove().join(' '), /without showing an assertion/);
  // A changed command must use the original suite on both sides of the proof.
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ scripts: { test: 'node --test --test-reporter=spec' } }),
  );
  writeFileSync(
    join(root, 'value.test.mjs'),
    "import value from './value.mjs'; import assert from 'node:assert/strict'; assert.equal(value, 1);",
  );
  save();
  changed.push('package.json');
  assert.deepEqual(prove(), []);
  assert.equal(readFileSync(join(parent, 'runs'), 'utf8').match(/other/g)?.length, 3);
});

function vitestProject(t, script = 'vitest run') {
  const { parent, root, save, config } = npmProject(t, script);
  const put = (file, text) => writeFileSync(join(root, file), text);
  const log = join(parent, 'runs');
  // Let npm forward the arguments to a local runner. Record the files it actually
  // executes so the test can detect extra work without relying on timing.
  mkdirSync(join(root, 'node_modules/.bin'), { recursive: true });
  put('.gitignore', 'node_modules/\n');
  writeFileSync(
    join(root, 'node_modules/.bin/vitest'),
    `#!/usr/bin/env node
const fs = require('node:fs');
const { resolve } = require('node:path');
const args = process.argv.slice(2);
const files = args.filter(f => f.startsWith('./'));
if (!files.length) files.push(...fs.readdirSync('test').sort().map(f => './test/' + f));
const ran = [];
for (const file of files) {
  ran.push(file);
  try {
    require(resolve(file));
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
    if (args.includes('--bail=1')) break;
  }
}
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify([args, ran]) + '\\n');
`,
    { mode: 0o755 },
  );
  if (process.platform === 'win32') put('node_modules/.bin/vitest.cmd', '@node "%~dp0vitest" %*');
  mkdirSync(join(root, 'test'));
  mkdirSync(join(root, 'e2e'));
  put('value.cjs', 'module.exports = 0;');
  put('e2e/helper.cjs', "module.exports = require('../value.cjs');");
  put('test/unrelated.test.cjs', '');
  save();
  const from = headOf(root);
  put('value.cjs', 'module.exports = 1;');
  // The assertion fails only if both the changed helper and the code go back.
  put('e2e/helper.cjs', 'module.exports = 1;');
  put('test/a.test.cjs', "require('node:assert/strict').equal(require('../e2e/helper.cjs'), 1);");
  put('test/b.spec.cjs', "require('node:assert/strict').equal(require('../value.cjs'), 1);");
  save();
  const changed = ['value.cjs', 'e2e/helper.cjs', 'test/a.test.cjs', 'test/b.spec.cjs'];
  const prove = () =>
    proveFix({ root, from, base: 'main', changed, config, fix: { what: 'value' } });
  const runs = () => readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse);
  return { root, config, changed, put, save, prove, runs };
}

test('REG-1 Vitest stops after the first failure only when comparing against old code', (t) => {
  const { root, config, changed, prove, runs } = vitestProject(t);
  const { failure } = runChecks(config, changed, root, { kind: 'lead' });
  assert.equal(failure, null, failure?.output);
  assert.deepEqual(prove(), []);
  const files = ['./test/a.test.cjs', './test/b.spec.cjs'];
  assert.deepEqual(runs(), [
    [['run'], [...files, './test/unrelated.test.cjs']],
    [['run', ...files], files],
    [['run', '--bail=1', ...files], [files[0]]],
  ]);
  assert.deepEqual(config.checks[0].run, ['npm test']);
});

test('REG-1 Vitest still needs a failing assertion on old code', (t) => {
  const { put, save, prove } = vitestProject(t);
  put('test/b.spec.cjs', '');
  for (const [failure, reason] of [
    ['process.exitCode = 1;', /without showing an assertion/],
    ["throw Error('startup failed');", /without showing an assertion/],
    ["require('./absent.cjs');", /only because they call what the fix adds/],
    ["require('../value.cjs').missing();", /only because they call what the fix adds/],
  ]) {
    put('test/a.test.cjs', "if (!require('../value.cjs')) " + failure);
    save();
    assert.match(prove().join(' '), reason, failure);
  }
});

test('REG-1 Vitest can still prove the fix after setting aside an unreachable test', (t) => {
  const { put, save, prove, runs } = vitestProject(t);
  put('test/a.test.cjs', "if (!require('../value.cjs')) require('addedHelper');");
  save();
  assert.deepEqual(prove(), []);
  assert.deepEqual(
    runs().map(([args]) => args),
    [
      ['run', './test/a.test.cjs', './test/b.spec.cjs'],
      ['run', '--bail=1', './test/a.test.cjs', './test/b.spec.cjs'],
      ['run', '--bail=1', './test/b.spec.cjs'],
    ],
  );
});

test('REG-1 a Vitest timeout after an assertion still leaves the proof unfinished', (t) => {
  const { config, put, save, prove } = vitestProject(t);
  config.checks[0].timeoutSeconds = 2;
  put(
    'test/a.test.cjs',
    "if (!require('../value.cjs')) { setTimeout(() => {}, 5000); require('node:assert').fail(); }",
  );
  save();
  const problems = prove();
  assert.equal(problems.unrun, true);
  assert.match(problems.join(' '), /could not finish without the fix/);
});

test('REG-1 leaves custom Vitest scripts alone on both sides of the proof', (t) => {
  const { prove, runs } = vitestProject(t, 'vitest run --coverage');
  assert.deepEqual(prove(), []);
  assert.deepEqual(
    runs().map(([args]) => args),
    [
      ['run', '--coverage'],
      ['run', '--coverage'],
    ],
  );
});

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

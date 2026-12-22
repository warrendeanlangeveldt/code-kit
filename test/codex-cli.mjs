// Real CLI and disposable Git repository. Drive the local Responses wire protocol with
// fixed tool requests so the test needs no model credentials, account or external network.
import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  realpathSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
  symlinkSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { createServer } from 'node:http';
import { installedHooks } from '../hooks/lib/adapters/codex-hooks.mjs';
import { laneClaims } from '../hooks/lib/laneclaims.mjs';
import { readEvents } from '../hooks/lib/events.mjs';
import { sessions, startSession, makeLead, readSession } from '../hooks/lib/sessions.mjs';
import { checkpoint, leadBrief } from '../hooks/lib/lead.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, '../bin/code-kit.mjs');
const root = realpathSync(mkdtempSync(join(tmpdir(), 'Codex-kit-test-')));
const home = join(root, 'home'),
  cwd = join(root, 'project');
mkdirSync(home);
mkdirSync(cwd);
const env = {
  HOME: home,
  CODEX_HOME: home,
  PATH: process.env.PATH,
  GIT_AUTHOR_NAME: 'Code-Kit',
  GIT_AUTHOR_EMAIL: 'test@example.org',
  GIT_COMMITTER_NAME: 'Code-Kit',
  GIT_COMMITTER_EMAIL: 'test@example.org',
};
const git = (...a) => execFileSync('git', a, { cwd, env, encoding: 'utf8' }).trim();
const kit = (...args) =>
  spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: 'utf8' });
const put = (rel, body) => {
  mkdirSync(dirname(join(cwd, rel)), { recursive: true });
  writeFileSync(join(cwd, rel), body);
};
const input = [];
const replies = [
  [
    'shell',
    'printf "%s\\n" "| Requirement | Test |" "| --- | --- |" "| TEST-1 | node --test |" | node "' +
      cli +
      '" save-report spec-check',
  ],
  [
    'patch',
    '*** Begin Patch\n*** Add File: apps/office/a.txt\n+bad\n*** Add File: docs/illegal.txt\n+outside\n*** End Patch',
  ],
  [
    'patch',
    '*** Begin Patch\n*** Add File: apps/office/a.txt\n+Hello\n*** Update File: apps/office/b.txt\n@@\n-Before\n+World\n*** End Patch',
  ],
  ['message', 'ST-1 web/st-1 done'],
  [
    'shell',
    'printf "%s\\n" "Built and checked both files. TEST-1. git status." | node "' +
      cli +
      '" save-report report',
  ],
  ['message', 'ST-1 web/st-1 done. See the report.'],
];
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!req.url.endsWith('/responses') || input.length >= replies.length) {
    res.writeHead(400);
    res.end();
    return;
  }
  input.push(Buffer.concat(chunks).toString());
  const n = input.length;
  const [type, text] = replies[n - 1];
  const item =
    type === 'patch'
      ? {
          type: 'custom_tool_call',
          id: 'ct_' + n,
          call_id: 'edit' + n,
          name: 'apply_patch',
          input: text,
        }
      : type === 'shell'
        ? {
            type: 'function_call',
            id: 'fc_' + n,
            call_id: 'cmd' + n,
            name: 'exec_command',
            arguments: JSON.stringify({ cmd: text }),
          }
        : {
            type: 'message',
            role: 'assistant',
            id: 'msg_' + n,
            content: [{ type: 'output_text', text }],
          };
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const event = (e) => res.write('event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n');
  const id = 'resp_' + n;
  event({ type: 'response.created', response: { id, status: 'in_progress' } });
  event({ type: 'response.output_item.added', output_index: 0, item });
  event({ type: 'response.output_item.done', output_index: 0, item });
  event({ type: 'response.completed', response: { id, status: 'completed', output: [item] } });
  res.end();
});
try {
  git('init', '-q', '-b', 'main');
  git('commit', '--allow-empty', '-qm', 'start');
  put('apps/office/b.txt', 'Before\n');
  // PROC-2. Project checks can outlast the Stop hook. Observe when the real
  // runner invokes them without a ten-minute sleep.
  const fixture = JSON.parse(readFileSync(join(here, 'fixture.json')));
  const checkLog = join(home, 'checked');
  const probe = join(home, 'probe.cjs');
  writeFileSync(
    probe,
    `const fs = require('node:fs');
    const dir = '../../../.code-kit/state/runs';
    const file = fs.readdirSync(dir).find((name) => name.endsWith('.json'));
    const job = JSON.parse(fs.readFileSync(dir + '/' + file));
    fs.appendFileSync(${JSON.stringify(checkLog)}, job.ended ? 'after\\n' : 'during\\n');
    if (fs.existsSync('apps/office/reject.txt')) {
      console.error('Configured project check refused this edit');
      process.exit(1);
    }`,
  );
  fixture.checks.push({
    name: 'managed check',
    files: ['apps/office/**'],
    run: ['node "' + probe + '"'],
    timeoutSeconds: 1800,
  });
  put('docs/spec/office.md', '### TEST-1 Office files\n\nWrite Hello and World to two files.\n');
  put(
    'docs/spec/plan.md',
    '### ST-1 Office files\n\n**Lane:** web\n**Requirements:** TEST-1\n**Depends on:** none\n**Status:** todo\n\nBuild both files.\n\n### ST-2 Interrupted\n\n**Lane:** web\n**Requirements:** TEST-1\n**Depends on:** none\n**Status:** todo\n',
  );
  put(
    '.code-kit/config.draft.json',
    JSON.stringify({
      ...fixture,
      approvals: { delegate: { merge: true } },
    }),
  );
  const init = kit('init');
  assert.equal(init.status, 0, init.stderr);
  git('add', '-A');
  git('commit', '-qm', 'Setup');
  const base = git('rev-parse', 'HEAD');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  writeFileSync(
    home + '/models.json',
    JSON.stringify({
      models: [
        {
          slug: 'local-test',
          display_name: 'CLI integration',
          description: 'Local protocol test',
          default_reasoning_level: 'medium',
          supported_reasoning_levels: [],
          shell_type: 'unified_exec',
          visibility: 'list',
          supported_in_api: true,
          priority: 0,
          base_instructions: 'Test',
          apply_patch_tool_type: 'freeform',
          truncation_policy: { mode: 'tokens', limit: 10000 },
          supports_reasoning_summaries: false,
          support_verbosity: false,
          supports_parallel_tool_calls: false,
          experimental_supported_tools: [],
          context_window: 100000,
        },
      ],
    }),
  );
  const config =
    'model_provider="probe"\nmodel="local-test"\nmodel_catalog_json="' +
    home +
    '/models.json"\n[projects."' +
    cwd +
    '"]\ntrust_level="trusted"\n[model_providers.probe]\nname="probe"\nbase_url="http://127.0.0.1:' +
    server.address().port +
    '/v1"\nwire_api="responses"\nrequest_max_retries=0\nstream_max_retries=0\n';
  writeFileSync(home + '/config.toml', config);
  const args = ['run', 'ST-1', '--tool', 'codex', '--json'];
  const denied = kit(...args);
  assert.equal(denied.status, 1);
  assert.match(denied.stderr, /untrusted/);
  assert.equal(input.length, 0);
  assert.deepEqual(laneClaims(cwd), []);
  const list = await installedHooks(cwd, env);
  // Only the six definitions printed for this test project, only in this test's empty home.
  const own = list.filter(
    (h) =>
      h.sourcePath === join(cwd, '.codex/hooks.json') &&
      h.command.startsWith('code-kit hook codex '),
  );
  assert.equal(own.length, 6);
  const trust = own
    .map(
      (h) =>
        '[hooks.state.' +
        JSON.stringify(h.key) +
        ']\ntrusted_hash = ' +
        JSON.stringify(h.currentHash),
    )
    .join('\n');
  const trusted = config + trust + '\n';
  // CODEX-2. A trusted CLI still must reject an unavailable model before taking the lane.
  writeFileSync(home + '/config.toml', trusted.replace('model="local-test"', 'model="absent"'));
  for (const flags of [['--dry-run'], []]) {
    const refused = kit(...args, ...flags);
    assert.equal(refused.status, 1, refused.stdout);
    assert.match(refused.stderr, /absent.*not available.*local-test/);
    assert.deepEqual(laneClaims(cwd), []);
    assert.equal(existsSync(join(cwd, '.code-kit/worktrees/lane-web')), false);
    assert.equal(input.length, 0);
  }
  for (const settings of [trusted.replace('model="local-test"\n', ''), trusted]) {
    writeFileSync(home + '/config.toml', settings);
    const dry = kit(...args, '--dry-run');
    assert.equal(dry.status, 0, dry.stderr);
    assert.equal(JSON.parse(dry.stdout).model, 'local-test');
    assert.equal(readFileSync(home + '/config.toml', 'utf8'), settings);
    assert.deepEqual(laneClaims(cwd), []);
    assert.equal(input.length, 0);
  }
  async function launch(id, expected) {
    const child = spawn(process.execPath, [cli, ...args.map((a) => (a === 'ST-1' ? id : a))], {
      cwd,
      env,
      timeout: 70000,
    });
    let out = '',
      err = '';
    child.stdout.on('data', (b) => (out += b));
    child.stderr.on('data', (b) => (err += b));
    const status = await new Promise((r) => child.on('close', r));
    assert.equal(
      status,
      expected,
      err.slice(-2200) + '\n' + input.map((i) => i.slice(-250)).join('\n'),
    );
    return expected ? err : JSON.parse(out);
  }
  const result = await launch('ST-1', 0);
  assert.equal(readFileSync(checkLog, 'utf8'), 'after\n');
  assert.equal(input.length, 6);
  assert.equal(JSON.parse(input[0]).model, 'local-test');
  assert.match(input[2], /blocked by PreToolUse/i);
  assert.match(input[2], /docs\/illegal.txt/);
  assert.match(input[4], /save-report report on this branch/);
  assert.equal(result.branch, 'web/st-1');
  assert.equal(git('rev-parse', 'HEAD'), base);
  assert.equal(git('show', 'web/st-1:apps/office/a.txt'), 'Hello');
  assert.equal(git('show', 'web/st-1:apps/office/b.txt'), 'World');
  assert.equal(git('ls-tree', 'web/st-1', 'docs/illegal.txt'), '');
  assert.ok(existsSync(join(cwd, result.report)));
  assert.deepEqual(laneClaims(cwd), []);
  const events = readEvents(cwd, 'ST-1');
  assert.ok(
    events.some(
      (e) => e.kind === 'edit' && e.target.includes('a.txt') && e.target.includes('b.txt'),
    ),
  );
  assert.equal(events.filter((e) => e.kind === 'handback' && e.tool === 'codex').length, 1);
  assert.ok(sessions(cwd).some((s) => s.id === result.session && s.tool === 'codex' && s.ended));
  assert.equal(git('status', '--porcelain'), '');
  // A trusted installed lead sees one review and then the next scheduled
  // action through Stop continuation. The second reply makes no progress.
  symlinkSync(cli, join(home, 'code-kit'));
  env.PATH = home + delimiter + env.PATH;
  const start = input.length;
  replies.push(
    ['shell', 'node "' + cli + '" queue add web/st-1'],
    ['message', 'Queued the reviewed branch.'],
    ['shell', 'node "' + cli + '" lead step --json'],
    ['message', 'Waiting.'],
  );
  const driver = spawn(
    'codex',
    ['exec', '--sandbox', 'workspace-write', '--cd', cwd, 'code-kit lead --auto --tool claude'],
    { cwd, env, timeout: 60000, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let details = '';
  driver.stderr.on('data', (b) => (details += b));
  const exit = await new Promise((resolve) => driver.on('close', resolve));
  assert.equal(exit, 0, details.slice(-1300));
  assert.ok(input[start].includes('Review ST-1'), input[start].slice(-950));
  assert.equal(
    input.length,
    start + 4,
    details.slice(-1300) + '\n' + input[start + 1]?.slice(-850),
  );
  assert.ok(input[start + 2].includes('queue merge --delegated'), input[start + 2].slice(-1100));
  const response = JSON.parse(input[start + 3])
    .input.filter((i) => i.type === 'function_call_output')
    .at(-1)?.output;
  assert.match(response, /queue merge --delegated/);
  assert.equal(kit('queue', 'drop', 'web/st-1').status, 0);
  console.log(
    'ok   ENGINE-1 installed Codex moves from review to merge and stops without progress',
  );
  // The same lane may be reused, but a stopped process must never finish or lose work.
  replies.push(
    replies[0],
    ['patch', '*** Begin Patch\n*** Add File: apps/office/reject.txt\n+Refused\n*** End Patch'],
    replies[4],
    ['message', 'ST-2 web/st-2 ready for checks.'],
  );
  const failed = await launch('ST-2', 1);
  assert.match(failed, /Configured project check refused this edit/);
  assert.equal(readFileSync(checkLog, 'utf8'), 'after\nafter\n');
  assert.equal(git('rev-parse', 'web/st-2'), base);
  const lane = join(cwd, '.code-kit/worktrees/lane-web');
  assert.equal(git('-C', lane, 'diff', '--cached', '--name-only'), '');
  assert.equal(readFileSync(join(lane, 'apps/office/reject.txt'), 'utf8'), 'Refused\n');
  assert.ok(!readEvents(cwd, 'ST-2').some((e) => e.kind === 'handback'));
  assert.deepEqual(laneClaims(cwd), []);
  rmSync(join(lane, 'apps/office/reject.txt'));
  // PROC-2. A worker explicitly stopping with reports and valid edits must
  // leave those edits for recovery without another project check or commit.
  const reason = 'Not finished: ST-2 needs another pass.';
  replies.push(
    replies[0],
    ['patch', '*** Begin Patch\n*** Add File: apps/office/draft.txt\n+Draft\n*** End Patch'],
    replies[4],
    ['message', reason],
  );
  const unfinished = await launch('ST-2', 1);
  assert.ok(unfinished.includes(reason), unfinished);
  assert.equal(readFileSync(checkLog, 'utf8'), 'after\nafter\n');
  assert.equal(git('rev-parse', 'web/st-2'), base);
  assert.equal(git('-C', lane, 'diff', '--cached', '--name-only'), '');
  assert.equal(readFileSync(join(lane, 'apps/office/draft.txt'), 'utf8'), 'Draft\n');
  assert.ok(!readEvents(cwd, 'ST-2').some((e) => e.kind === 'handback'));
  assert.deepEqual(laneClaims(cwd), []);
  rmSync(join(lane, 'apps/office/draft.txt'));
  replies.push(replies[0], [
    'patch',
    '*** Begin Patch\n*** Add File: apps/office/c.txt\n+Unfinished\n*** End Patch',
  ]);
  await launch('ST-2', 1);
  assert.equal(git('rev-parse', 'web/st-2'), base);
  const partial = join(cwd, '.code-kit/worktrees/lane-web/apps/office/c.txt');
  assert.equal(readFileSync(partial, 'utf8'), 'Unfinished\n');
  assert.deepEqual(laneClaims(cwd), []);
  const stopped = readEvents(cwd, 'ST-2');
  assert.ok(stopped.some((e) => e.kind === 'stopped' && e.tool === 'codex'));
  assert.ok(!stopped.some((e) => e.kind === 'handback'));
  const retry = kit(...args.map((a) => (a === 'ST-1' ? 'ST-2' : a)));
  assert.equal(retry.status, 1);
  assert.match(retry.stderr, /finish or recover/);
  assert.equal(readFileSync(partial, 'utf8'), 'Unfinished\n');
  // The interactive path, including the thread id the CLI provides to a child
  // process and the context that actually reaches the model on the next turn.
  startSession(cwd, 'previous', Date.now(), { tool: 'claude' });
  makeLead(cwd, 'previous');
  checkpoint(cwd, 'previous', 'Inspect the interrupted story before reuse', 'ST-2');
  const before = input.length;
  replies.push(
    [
      'shell',
      'node "' + cli + '" lead checkpoint --story ST-2 -- "Resume from the preserved file"',
    ],
    ['message', 'Review the remaining file.'],
  );
  // An app launching Codex names its terminal; Codex's hooks inherit it and code-kit records it (CONT-6).
  const lead = spawn(
    'codex',
    ['exec', '--sandbox', 'workspace-write', '--cd', cwd, 'code-kit lead'],
    {
      cwd,
      env: { ...env, CODE_KIT_TERMINAL: 'studio-terminal-1' },
      timeout: 60000,
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  );
  let diagnostic = '';
  lead.stderr.on('data', (b) => (diagnostic += b));
  const code = await new Promise((r) => lead.on('close', r));
  assert.equal(code, 0, diagnostic.slice(-1200));
  assert.equal(
    input.length,
    before + 2,
    diagnostic.slice(-1500) +
      ' sessions ' +
      JSON.stringify(sessions(cwd).map((s) => [s.id, s.role, s.handover])),
  );
  assert.ok(
    input[before].includes('Inspect the interrupted story before reuse'),
    diagnostic.slice(-1200),
  );
  assert.ok(
    input[before + 1].includes('Saved the lead checkpoint.'),
    input[before + 1].slice(-1100),
  );
  const current = sessions(cwd).find((s) => s.handover?.from === 'previous');
  assert.equal(current.tool, 'codex');
  assert.equal(current.terminal, 'studio-terminal-1');
  assert.equal(current.progress.text, 'Resume from the preserved file');
  assert.equal(readSession(cwd, 'previous').role, 'working');
  makeLead(cwd, 'previous');
  const recovered = leadBrief(cwd, 'previous');
  assert.equal(recovered.checkpoint.story, 'ST-2');
  assert.equal(recovered.lastTurn.text, 'Review the remaining file.');
  assert.ok(
    recovered.worktrees.some(
      (w) =>
        w.branch === 'web/st-2' && w.clean === false && w.files.some((f) => f.includes('c.txt')),
    ),
  );
  assert.equal(readFileSync(partial, 'utf8'), 'Unfinished\n');
  console.log(
    'ok   CONT-5 installed Codex receives handover, saves its checkpoint and returns the lead',
  );
  console.log(
    'ok   CODEX trusted exec, atomic refusal, Stop continuation, reports, guarded commit and hand-back',
  );
} finally {
  server.close();
  rmSync(root, { recursive: true, force: true });
}

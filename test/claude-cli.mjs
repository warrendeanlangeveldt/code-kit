// Installed CLI, isolated project and loopback Messages wire. No provider account.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  realpathSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { laneClaims } from '../hooks/lib/laneclaims.mjs';
import { readEvents } from '../hooks/lib/events.mjs';
import { startSession, readSession } from '../hooks/lib/sessions.mjs';
const here = dirname(fileURLToPath(import.meta.url)),
  cli = join(here, '../bin/code-kit.mjs');
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'Codex-kit-claude-')));
const cwd = join(dir, 'project'),
  home = join(dir, 'home');
mkdirSync(cwd);
mkdirSync(home);
const env = {
  HOME: home,
  CLAUDE_CONFIG_DIR: join(home, '.claude'),
  PATH: process.env.PATH,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'code-kit@example.org',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'code-kit@example.org',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  DISABLE_AUTOUPDATER: '1',
  ANTHROPIC_API_KEY: 'offline-integration',
};
const run = (bin, ...args) => execFileSync(bin, args, { cwd, env, encoding: 'utf8' }).trim();
const kit = (...args) => run(process.execPath, cli, ...args);
const git = (...args) => run('git', ...args);
const put = (path, data) => {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), data);
};
const requests = [];
const actions = [
  [
    'Bash',
    {
      command:
        'printf "%s\\n" "| Requirement | Test |" "| --- | --- |" "| TEST-1 | node --test |" | code-kit save-report spec-check',
    },
  ],
  ['Write', { file_path: 'docs/illegal.txt', content: 'not owned\n' }],
  ['Write', { file_path: 'apps/office/inside.txt', content: 'Owned\n' }],
  [
    'Bash',
    {
      command:
        'printf "%s\\n" "Built the title. TEST-1. Checked files." | code-kit save-report report',
    },
  ],
  ['text', 'ST-1 web/st-1 done. Read the report.'],
];
const server = createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const b of req) chunks.push(b);
    if (req.url.split('?')[0] !== '/v1/messages') {
      res.writeHead(404);
      res.end();
      return;
    }
    const call = JSON.parse(Buffer.concat(chunks));
    const extra = !JSON.stringify(call.messages).includes('ST-1');
    const [kind, value] = extra
      ? ['text', 'No suggestions.']
      : (actions[requests.length] ?? ['text', 'Stop.']);
    if (!extra) requests.push(call);
    const id = 'msg_' + requests.length;
    const item =
      kind === 'text'
        ? { type: 'text', text: value }
        : { type: 'tool_use', id: 'tool_' + requests.length, name: kind, input: value };
    const stop_reason = kind === 'text' ? 'end_turn' : 'tool_use';
    const message = {
      id,
      type: 'message',
      role: 'assistant',
      model: call.model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 110, output_tokens: 1 },
    };
    if (!call.stream) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ...message, content: [item], stop_reason }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (type, d) =>
      res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...d }) + '\n\n');
    send('message_start', { message });
    send('content_block_start', {
      index: 0,
      content_block: kind === 'text' ? { type: 'text', text: '' } : { ...item, input: {} },
    });
    send('content_block_delta', {
      index: 0,
      delta:
        kind === 'text'
          ? { type: 'text_delta', text: value }
          : { type: 'input_json_delta', partial_json: JSON.stringify(value) },
    });
    send('content_block_stop', { index: 0 });
    send('message_delta', {
      delta: { stop_reason, stop_sequence: null },
      usage: { output_tokens: 30 },
    });
    send('message_stop', {});
    res.end();
  } catch (e) {
    res.writeHead(500);
    res.end(e.message);
  }
});
try {
  git('init', '-qb', 'main');
  git('commit', '--allow-empty', '-qm', 'Start');
  put(
    'docs/spec/plan.md',
    '### ST-1 Office title\n\n**Lane:** web\n**Requirements:** TEST-1\n**Depends on:** none\n**Status:** todo\n',
  );
  put(
    'docs/spec/title.md',
    '### TEST-1 Office title\n\nWrite the title in the office directory.\n',
  );
  const config = JSON.parse(readFileSync(join(here, 'fixture.json')));
  config.approvals.delegate = { merge: true };
  put('.code-kit/config.draft.json', JSON.stringify(config));
  kit('init');
  git('add', '-A');
  git('commit', '-qm', 'Setup');
  const base = git('rev-parse', 'HEAD');
  startSession(cwd, 'driver', Date.now(), { tool: 'codex' });
  env.CODEX_THREAD_ID = 'driver';
  const hook = (event, fields = {}) =>
    execFileSync(process.execPath, [cli, 'hook', 'codex', event], {
      cwd,
      env,
      encoding: 'utf8',
      input: JSON.stringify({ hook_event_name: event, cwd, session_id: 'driver', ...fields }),
    }).trim();
  const begin = () => hook('UserPromptSubmit', { prompt: 'code-kit lead --auto --tool claude' });
  const stop = () => hook('Stop', { last_assistant_message: 'Step complete.' });
  assert.match(begin(), /code-kit run ST-1 --tool claude/);
  assert.equal(stop(), '');
  assert.equal(readSession(cwd, 'driver').cycle, null);
  assert.match(begin(), /code-kit run ST-1 --tool claude/);
  assert.equal(JSON.parse(kit('lead', 'step', '--json')).tool, 'claude');
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:' + server.address().port;
  const args = ['run', 'ST-1', '--tool', 'claude', '--json'];
  assert.equal(JSON.parse(kit(...args, '--dry-run')).lane, 'web');
  assert.deepEqual(laneClaims(cwd), []);
  assert.equal(requests.length, 0);
  const proc = spawn(process.execPath, [cli, ...args], { cwd, env, timeout: 65000 });
  let output = '',
    error = '';
  proc.stdout.on('data', (b) => (output += b));
  proc.stderr.on('data', (b) => (error += b));
  const code = await new Promise((resolve) => proc.on('close', resolve));
  assert.equal(
    code,
    0,
    error.slice(-800) +
      '\n' +
      requests
        .slice(1, 7)
        .map((r) => JSON.stringify(r.messages.at(-1)).slice(0, 360))
        .join('\n'),
  );
  const outcome = JSON.parse(output);
  assert.equal(outcome.tool, 'claude');
  assert.equal(outcome.branch, 'web/st-1');
  assert.ok(requests.some((r) => JSON.stringify(r.messages.at(-1)).includes('docs/illegal.txt')));
  assert.equal(git('show', 'web/st-1:apps/office/inside.txt'), 'Owned');
  assert.equal(git('ls-tree', 'web/st-1', 'docs/illegal.txt'), '');
  assert.equal(git('rev-parse', 'HEAD'), base);
  assert.ok(existsSync(join(cwd, outcome.report)));
  assert.deepEqual(laneClaims(cwd), []);
  assert.equal(readSession(cwd, 'driver').role, 'lead');
  const child = readSession(cwd, outcome.session);
  assert.ok(child.ended && child.managed && child.role === 'working');
  const events = readEvents(cwd, 'ST-1');
  assert.equal(events.filter((e) => e.kind === 'handback' && e.tool === 'claude').length, 1);
  assert.equal(git('status', '--porcelain'), '');
  const review = JSON.parse(stop());
  assert.equal(review.decision, 'block');
  assert.match(review.reason, /Review ST-1/);
  kit('queue', 'add', 'web/st-1');
  const merge = JSON.parse(stop());
  assert.match(merge.reason, /code-kit queue merge --delegated/);
  kit('queue', 'merge', '--delegated');
  assert.equal(git('show', 'main:apps/office/inside.txt'), 'Owned');
  assert.equal(stop(), '');
  assert.equal(readSession(cwd, 'driver').cycle, null);
  console.log('ok   ENGINE-1 ENGINE-2 dispatch, stop, review and delegated merge');
  console.log(
    'ok   PROC-1 PROC-2 installed Claude lane under a Codex lead, refused edit, proof, commit and release',
  );
  // Reopen the same checkout as an ordinary Claude lead using the actual plugin.
  const note = 'Confirm the title after the local merge';
  kit('lead', 'checkpoint', '--story', 'ST-1', '--', note);
  const before = requests.length;
  const { CODEX_THREAD_ID: _thread, ...native } = env;
  const lead = spawn(
    'claude',
    [
      '-p',
      '--no-session-persistence',
      '--strict-mcp-config',
      '--plugin-dir',
      join(here, '..'),
      '--',
      'code-kit lead',
    ],
    { cwd, env: native, timeout: 55000, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let diagnostics = '';
  lead.stderr.on('data', (b) => (diagnostics += b));
  const result = await new Promise((r) => lead.on('close', r));
  assert.equal(result, 0, diagnostics.slice(-800));
  assert.equal(readSession(cwd, 'driver').role, 'working', diagnostics.slice(-800));
  assert.ok(
    requests.slice(before).some((r) => JSON.stringify(r.messages).includes(note)),
    'Installed Claude must receive the Codex checkpoint',
  );
  const back = hook('UserPromptSubmit', { prompt: 'code-kit lead' });
  assert.match(back, /codex now leads after claude/);
  assert.ok(back.includes(note));
  console.log(
    'ok   CONT-5 installed Claude receives the Codex checkpoint through the plugin and hands it back',
  );
} finally {
  server.close();
  rmSync(dir, { recursive: true, force: true });
}

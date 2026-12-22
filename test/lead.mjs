// CONT-1 to CONT-4. One real Git project, both tools' session and prompt entry points.
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { claimLane } from '../hooks/lib/laneclaims.mjs';
import { reporter } from './proofs.mjs';
import { enqueue, pauseQueue } from '../hooks/lib/queue.mjs';
import { deferStories } from '../hooks/lib/deferrals.mjs';
import { writeLoop } from '../hooks/lib/loop-state.mjs';
import { recordRequest } from '../hooks/lib/rules.mjs';
import { askQuestion, readQuestions } from '../hooks/lib/questions.mjs';
import { decisionsFor } from '../hooks/lib/decisionstore.mjs';
import {
  leadSessions,
  makeLead,
  readSession,
  startSession,
  SESSION_LIVE_MS,
} from '../hooks/lib/sessions.mjs';
const proof = reporter('lead');
const here = dirname(fileURLToPath(import.meta.url));
const root = realpathSync(mkdtempSync(join(tmpdir(), 'Codex-kit-lead-')));
const cli = join(here, '../bin/code-kit.mjs');
const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.org',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.org',
};
for (const name of [
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_PROJECT_DIR',
  'CODEX_THREAD_ID',
  'CODE_KIT_RUN',
  'CODE_KIT_SESSION',
])
  delete env[name];
const git = (...args) => execFileSync('git', args, { env, cwd: root, encoding: 'utf8' }).trim();
const put = (rel, text) => {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const me = (id) =>
  id
    ? { ...env, [id.startsWith('claude') ? 'CLAUDE_CODE_SESSION_ID' : 'CODEX_THREAD_ID']: id }
    : env;
const run = (id, args, data, status = 0) => {
  const r = spawnSync(process.execPath, args, {
    cwd: root,
    env: me(id),
    input: data ? JSON.stringify(data) : '',
    encoding: 'utf8',
  });
  assert.equal(r.status, status, args.join(' ') + ' ' + r.stderr + r.stdout);
  return r.stdout + r.stderr;
};
const kit = (id, ...args) => run(id, [cli, ...args]);
const brief = (id) => JSON.parse(kit(id, 'lead', '--json'));
const hooks = {
  SessionStart: ['session', 'start'],
  SessionEnd: ['session', 'end'],
  UserPromptSubmit: ['lead-prompt'],
  Stop: ['stop-check'],
  PreToolUse: ['guard-bash'],
};
function invocation(id, kind, data) {
  const [script, ...extra] = hooks[kind];
  return [
    id.startsWith('claude')
      ? [join(here, '../hooks/' + script + '.mjs'), ...extra]
      : [cli, 'hook', 'codex', kind],
    { cwd: root, session_id: id, hook_event_name: kind, ...data },
  ];
}
const event = (id, kind, data = {}, status = 0) => run(id, ...invocation(id, kind, data), status);
const prompt = (id, text) => {
  const result = event(id, 'UserPromptSubmit', { prompt: text });
  return result ? JSON.parse(result).hookSpecificOutput.additionalContext : '';
};
const refuse = (id, command) =>
  event(
    id,
    'PreToolUse',
    { tool_name: 'Bash', tool_input: { command }, tool_use_id: 'test-refusal' },
    2,
  );
const save = (id, text) => kit(id, 'lead', 'checkpoint', '--story', 'ST-1', '--', text);
const A = 'claude-a',
  B = 'codex-b',
  C = 'codex-c';
try {
  git('init', '-q', '-b', 'main');
  git('commit', '-qm', 'Start', '--allow-empty');
  const fixture = JSON.parse(readFileSync(join(here, 'fixture.json'), 'utf8'));
  fixture.approvals.delegate = { protected: ['design'] };
  put('.code-kit/config.draft.json', JSON.stringify(fixture));
  put('docs/spec/office.md', '### TEST-1 Office files\n\nKeep the office title visible.\n');
  put(
    'docs/spec/plan.md',
    '### ST-1 Office files\n\n**Lane:** web\n**Requirements:** TEST-1\n**Depends on:** none\n**Status:** todo\n',
  );
  kit(null, 'init');
  for (const name of ['AGENTS.md', 'CLAUDE.md'])
    assert.match(readFileSync(join(root, name), 'utf8'), /code-kit lead checkpoint/);
  git('add', '-A');
  git('commit', '-qm', 'Setup');
  const head = git('rev-parse', 'HEAD');
  event(B, 'SessionStart', { model: 'gpt' });
  const auto = 'code-kit lead --auto';
  assert.match(prompt(B, auto), /code-kit run ST-1 --tool codex/);
  assert.ok(readSession(root, B).cycle);
  prompt(B, 'Explain the plan');
  assert.equal(readSession(root, B).cycle, null);
  assert.match(prompt(B, auto), /code-kit run ST-1/);
  event(A, 'SessionStart', { model: 'opus' });
  prompt(A, 'code-kit lead');
  assert.equal(readSession(root, B).cycle, null);
  assert.equal(event(B, 'Stop', { last_assistant_message: 'old lead' }), '');
  assert.equal(JSON.parse(kit(B, 'lead', 'step', '--json')).automatic, false);
  assert.equal(brief(A).lead.id, A);
  proof.pass('stop', 'ENGINE-2 a new human turn or change of lead cancels automatic work');
  // A brief slower than the prompt hook's budget becomes a note, delivered once, and --auto starts
  // the loop when the turn ends, where the Stop hook has the time.
  env.CODE_KIT_PROMPT_BUDGET_MS = '1';
  const slow = prompt(B, auto);
  delete env.CODE_KIT_PROMPT_BUDGET_MS;
  assert.match(slow, /This session \(codex-b\) leads the project now/);
  assert.match(slow, /handover brief takes longer to build here[\s\S]*code-kit lead --json/);
  assert.match(slow, /loop starts when this turn ends/);
  assert.equal(readSession(root, B).handover.pending, false);
  assert.equal(readSession(root, B).cycle.key, null);
  assert.match(event(B, 'Stop', { last_assistant_message: 'Read it.' }), /code-kit run ST-1/);
  assert.equal(prompt(B, 'Explain the plan'), '');
  prompt(A, 'code-kit lead');
  proof.pass('budget', 'CONT-2 a slow handover brief keeps the prompt hook inside its limit');
  event(A, 'SessionStart', { model: 'opus' });
  save(A, 'Verify visibility on narrow screens');
  event(A, 'Stop', { last_assistant_message: 'Checked layout. token=never-save-this' });
  put(
    '.git/quota.jsonl',
    JSON.stringify({
      type: 'assistant',
      isApiErrorMessage: true,
      error: 'rate_limit',
      quotaLimits: { resetsAt: Math.floor(Date.now() / 1000) + 3600 },
    }) + '\n',
  );

  const ask = [
    'ask',
    'Keep the old title?',
    '--story',
    'ST-1',
    '--blocks',
    '--option',
    'Approve: Use it on all screens',
    '--option',
    'Hold',
  ];
  assert.match(kit(A, ...ask), /Q-1/);
  recordRequest(
    root,
    { kind: 'lane', lane: 'web', label: 'web', session: A },
    ['design'],
    'design/approved-screens.json',
    'Title approval',
  );
  put('docs/in-progress.md', 'uncommitted');
  assert.ok(claimLane(root, { lane: 'web', story: 'ST-1', session: 'live-run' }).ok);
  deferStories(root, ['ST-1'], { reason: 'Keep the release on hold', session: A });
  writeLoop(root, true);
  pauseQueue(root, 'Review first', A);
  enqueue(root, 'web/st-1', head);
  event(B, 'SessionStart', { model: 'gpt' });
  assert.equal(brief(B).role, 'working');
  assert.match(prompt(B, 'continue'), /claude session/);
  assert.equal(leadSessions(root)[0].id, A);
  assert.match(refuse(B, 'code-kit sessions lead'), /person/);
  assert.match(refuse(B, 'code-kit lead checkpoint --session ' + A + ' -- bad'), /lead/i);
  assert.match(run(B, [cli, 'lead', 'checkpoint', '--', 'bad'], null, 1), /current lead/);
  assert.match(
    run(B, [cli, 'lead', 'checkpoint', '--session', A, '--', 'bad'], null, 1),
    /active lead/,
  );
  event(B, 'UserPromptSubmit', { agent_id: 'child', prompt: 'code-kit lead' });
  assert.equal(leadSessions(root)[0].id, A);
  event(A, 'Stop', { transcript_path: join(root, '.git/quota.jsonl') });
  const moved = prompt(B, 'code-kit lead --auto');
  assert.match(moved, /Automatic work is on hold/);
  assert.ok(!readSession(root, B).cycle);
  assert.match(moved, /codex now leads after claude/);
  assert.match(moved, /Keep the old title/);
  assert.match(moved, /Verify visibility/);
  assert.match(moved, /paused/);
  assert.doesNotMatch(moved, /never-save-this/);
  const current = brief(B);
  assert.equal(current.lead.model, 'gpt');
  assert.equal(current.from.model, 'opus');
  assert.equal(current.lastTurn.error, 'rate_limit');
  assert.ok(current.lastTurn.resetsAt);
  assert.match(current.lastTurn.text, /Checked layout/);
  assert.equal(current.checkout.head, git('rev-parse', '--short', 'HEAD'));
  assert.equal(current.checkout.branch, 'main');
  assert.ok(current.checkout.dirty.includes('?? docs/in-progress.md'));
  assert.equal(current.lanes[0].session, 'live-run');
  assert.equal(current.queuePaused.reason, 'Review first');
  assert.equal(current.loopPaused, true);
  const loop = JSON.parse(kit(B, 'loop', '--json', '--session', B));
  assert.equal(loop.sharedLead, true);
  assert.equal(loop.paused, true);
  assert.equal(loop.lead.session, B);
  assert.equal(loop.role, 'lead');
  const board = JSON.parse(kit(B, 'board', '--json'));
  assert.equal(board.build, 'paused');
  assert.equal(board.lead.tool, 'codex');
  assert.equal(board.progress.total, 1);
  assert.equal(board.queuePaused.reason, 'Review first');
  assert.equal(board.queue[0].branch, 'web/st-1');
  assert.ok(board.lanes.some((l) => l.name === 'web' && l.active && l.story === 'ST-1'));
  assert.deepEqual(board.needs.find((d) => d.id === 'Q-1')?.options, [
    { label: 'Approve', effect: 'Use it on all screens' },
    { label: 'Hold', effect: null },
  ]);
  const screen = kit(B, 'board');
  assert.doesNotMatch(screen, /\[object Object\]/);
  assert.match(
    screen,
    /Needs you[\s\S]*Keep the old title\?  Approve \(Use it on all screens\)  Hold$/m,
  );
  proof.pass(
    'board',
    'BOARD-1 BOARD-2 shared live board includes the paused queue, claims and decisions',
  );
  assert.equal(current.holds[0].reason, 'Keep the release on hold');
  assert.equal(current.queue.length, 1);
  assert.equal(current.work[0].id, 'ST-1');
  assert.deepEqual(current.decisions.map((d) => d.kind).sort(), ['answer', 'approve']);
  assert.equal(brief(A).role, 'working');
  assert.equal(decisionsFor(root, A).mine.length, 0);
  assert.match(refuse(A, 'code-kit run ST-1 --tool codex'), /working/);
  assert.match(refuse(A, 'git add docs/in-progress.md'), /working/);
  assert.equal(readQuestions(root)[0].session, A);
  assert.match(kit(B, ...ask), /Q-1 is already open/);
  assert.equal(prompt(B, 'continue'), '');
  kit(null, 'ask', 'answer', 'Q-1', '--via', 'pane', '--', 'Keep it.');
  assert.match(prompt(B, 'resume'), /Keep it/);
  assert.equal(prompt(B, 'resume'), '');
  save(B, 'Verified layout. Check the keyboard next.');
  // A tool call with no completion must stay visible on the return trip.
  event(B, 'PreToolUse', {
    tool_name: 'Bash',
    tool_input: { command: 'node --test' },
    tool_use_id: 'interrupted',
  });
  const back = prompt(A, '/code-kit:lead');
  assert.ok(
    brief(A).leadWork.open.some((a) => a.act === 'interrupted' && a.target === 'node --test'),
  );
  const reconcile = [
    'reconcile',
    'lead',
    '--act',
    'interrupted',
    '--found',
    'not-done',
    '--how',
    'No test result was recorded',
  ];
  assert.match(run(B, [cli, ...reconcile], null, 1), /current lead/);
  assert.match(kit(A, ...reconcile), /Recorded act interrupted/);
  assert.ok(!brief(A).leadWork.open.some((a) => a.act === 'interrupted'));
  assert.match(back, /claude now leads after codex/);
  assert.match(back, /Check the keyboard/);
  assert.match(back, /Keep it/);
  assert.equal(brief(A).decisions.length, 1);
  assert.equal(leadSessions(root).length, 1);
  assert.equal(prompt(A, 'continue'), '');
  assert.equal(readFileSync(join(root, 'docs/in-progress.md'), 'utf8'), 'uncommitted');
  assert.equal(git('rev-parse', 'HEAD'), head);
  proof.pass(
    'transfer',
    'CONT-1/2 Claude to Codex and back preserves work, decisions and paused queues',
  );
  event(A, 'Stop', { transcript_path: join(root, '.git/quota.jsonl') });
  assert.match(prompt(B, 'continue'), /Check the keyboard/);
  assert.equal(leadSessions(root)[0].id, B);
  prompt(A, '/code-kit:lead');
  event(A, 'SessionEnd');
  assert.match(prompt(B, 'continue'), /Check the keyboard/);
  event(B, 'SessionEnd');
  event(C, 'SessionStart');
  assert.match(prompt(C, 'resume'), /Check the keyboard/);
  assert.equal(prompt(C, 'continue'), '');
  assert.equal(brief(C).lanes[0].session, 'live-run');
  startSession(root, 'process', Date.now(), { tool: 'codex', working: true });
  assert.throws(() => makeLead(root, 'process'), /managed lane/);
  startSession(root, 'other');
  askQuestion(root, { session: 'other', by: 'other', question: 'Private task?' });
  makeLead(root, 'other', Date.now(), 'billing');
  askQuestion(root, { session: 'other', by: 'lead', question: 'Billing question?' });
  startSession(root, 'billing-next');
  makeLead(root, 'billing-next', Date.now(), 'billing');
  assert.deepEqual(
    decisionsFor(root, 'billing-next').mine.map((d) => d.what),
    ['Billing question?'],
  );
  assert.deepEqual(
    decisionsFor(root, 'other').mine.map((d) => d.what),
    ['Private task?'],
  );
  assert.equal(brief(C).decisions.length, 1);
  kit(C, 'requests', 'drop', brief(C).decisions[0].id, '--reason', 'No longer changing the title');
  assert.equal(brief(C).decisions.length, 0);
  const grant = [
    'approve',
    'design',
    '--lane',
    'web',
    '--story',
    'ST-1',
    '--delegated',
    '--reason',
    'Check the revised title',
  ];
  assert.match(run(A, [cli, ...grant], null, 1), /active lead/);
  kit(C, ...grant);
  const audit = () => readFileSync(join(root, '.code-kit/approval-log.jsonl'), 'utf8');
  const log = audit();
  assert.equal(JSON.parse(log.trim().split('\n').at(-1)).tool, 'codex');
  assert.equal(brief(C).approvals[0].name, 'design');
  assert.equal(readSession(root, 'billing-next').progress, null);
  assert.equal(leadSessions(root).length, 2);
  kit('billing-next', 'lead', 'checkpoint', '--', 'Review subscriptions');
  makeLead(root, 'billing-next', Date.now(), 'marketing');
  assert.equal(decisionsFor(root, 'billing-next').mine.length, 0);
  makeLead(root, 'billing-next', Date.now(), 'billing');
  assert.equal(readSession(root, 'billing-next').progress.text, 'Review subscriptions');
  assert.equal(decisionsFor(root, 'billing-next').mine.length, 1);
  proof.pass('recover', 'CONT-3 automatic recovery, separate streams, workers and managed lanes');
  event(C, 'SessionEnd');
  event('billing-next', 'SessionEnd');
  await Promise.all(
    ['claude-d', 'codex-e'].map(
      (id) =>
        new Promise((resolve, reject) => {
          const [args, payload] = invocation(id, 'SessionStart', {});
          const p = spawn(process.execPath, args, {
            cwd: root,
            env: me(id),
            stdio: ['pipe', 'ignore', 'inherit'],
          });
          p.on('error', reject);
          p.on('exit', (status) =>
            status === 0 ? resolve() : reject(Error('Concurrent start ' + status)),
          );
          p.stdin.end(JSON.stringify(payload));
        }),
    ),
  );
  assert.equal(leadSessions(root).length, 1);
  const winner = leadSessions(root)[0];
  assert.equal(brief(winner.id).approvals[0].lane, 'web');
  assert.equal(audit(), log);
  assert.equal(winner.progress.text, 'Verified layout. Check the keyboard next.');
  const future = Date.now() + SESSION_LIVE_MS + 1000;
  startSession(root, 'codex-f', future, { tool: 'codex' });
  assert.equal(leadSessions(root, future).length, 1);
  assert.equal(readSession(root, winner.id).role, 'working');
  assert.equal(readSession(root, 'codex-f').handover.from, winner.id);
  proof.pass('concurrent', 'CONT-4 concurrent starts and stale leads retain one owner');
  fixture.docs.plan = 'docs/plan';
  put('docs/plan/marketing.md', readFileSync(join(root, 'docs/spec/plan.md'), 'utf8'));
  put(
    'docs/plan/billing.md',
    '### ST-2 Invoice title\n\n**Lane:** mobile\n**Requirements:** TEST-2\n**Depends on:** none\n**Status:** todo\n',
  );
  put('docs/spec/invoices.md', '### TEST-2 Invoice title\n\nShow the invoice title.\n');
  fixture.streams = {
    billing: { lanes: ['mobile'], plan: 'docs/plan/billing.md' },
    marketing: { lanes: ['web'], plan: 'docs/plan/marketing.md' },
  };
  put('.code-kit/config.json', JSON.stringify(fixture));
  askQuestion(root, {
    session: 'billing-next',
    by: 'lead',
    question: 'Choose the invoice title?',
    story: 'ST-2',
    blocks: true,
  });
  const billing = JSON.parse(kit('billing-next', 'board', '--json'));
  assert.equal(billing.stream, 'billing');
  assert.ok(billing.needs.some((d) => d.text === 'Billing question?'));
  assert.ok(!billing.lanes.some((l) => l.name === 'web'));
  assert.ok(billing.lanes.some((l) => l.name === 'data'));
  assert.deepEqual(billing.queue, []);
  const marketing = JSON.parse(kit(null, 'board', '--stream', 'marketing', '--json'));
  assert.ok(marketing.lanes.some((l) => l.name === 'web'));
  assert.ok(!JSON.stringify(marketing).includes('Billing question?'));
  assert.ok(!JSON.stringify(marketing).includes('Choose the invoice title?'));
  assert.equal(billing.progress.total, 1);
  assert.match(run(null, [cli, 'board', '--stream', 'unknown'], null, 1), /no stream/);
  const watch = spawn(process.execPath, [cli, 'board', '--json', '--watch'], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
    timeout: 20000,
  });
  const closed = new Promise((resolve) => watch.once('close', resolve));
  const snapshots = [];
  try {
    for await (const line of createInterface({ input: watch.stdout })) {
      snapshots.push(JSON.parse(line).loopPaused);
      if (snapshots.length === 2) break;
      writeLoop(root, !snapshots[0]);
    }
  } finally {
    watch.kill();
    await closed;
  }
  assert.deepEqual(snapshots, [true, false]);
  assert.equal(audit(), log);
  proof.pass('watch', 'BOARD-2 scoped decisions, shared lanes and watch read live changes');

  // An app names the terminal it launched a tool in (CODE_KIT_TERMINAL); the tool's hooks inherit it.
  const inTerminal = (id, kind, terminal, data = {}) => {
    const [args, payload] = invocation(id, kind, data);
    const r = spawnSync(process.execPath, args, {
      cwd: root,
      env: terminal === undefined ? me(id) : { ...me(id), CODE_KIT_TERMINAL: terminal },
      input: JSON.stringify(payload),
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr + r.stdout);
  };
  const T = 'codex-terminal';
  inTerminal(T, 'SessionStart', 'studio-6f1c2a');
  assert.equal(readSession(root, T).terminal, 'studio-6f1c2a');
  assert.equal(readSession(root, T).tool, 'codex');
  // Hooks without it leave the launch's terminal; a later act in another named terminal moves it at once.
  inTerminal(T, 'UserPromptSubmit', undefined, { prompt: 'Explain the plan' });
  assert.equal(readSession(root, T).terminal, 'studio-6f1c2a');
  inTerminal(T, 'UserPromptSubmit', 'studio-9b2e', { prompt: 'Explain the plan' });
  assert.equal(readSession(root, T).terminal, 'studio-9b2e');
  const listed = JSON.parse(kit(null, 'sessions', '--json')).find((s) => s.id === T);
  assert.equal(listed.terminal, 'studio-9b2e');
  assert.equal(listed.tool, 'codex');
  const read = JSON.parse(kit(null, 'read', '--json')).sessions;
  assert.deepEqual(
    [read.find((s) => s.id === T)?.tool, read.find((s) => s.id === T)?.terminal],
    ['codex', 'studio-9b2e'],
  );
  assert.equal(read.find((s) => s.id === A)?.tool, 'claude');
  // A value that isn't id-shaped names no terminal; a new launch without one keeps none.
  event(T, 'SessionEnd');
  inTerminal(T, 'SessionStart', '../etc; rm');
  assert.equal(readSession(root, T).terminal, null);
  inTerminal('claude-t', 'SessionStart', 'studio-claude');
  assert.equal(readSession(root, 'claude-t').terminal, 'studio-claude');
  proof.pass('terminal', 'CONT-6 a session records the app terminal it was launched in');
  proof.finish();
} finally {
  rmSync(root, { recursive: true, force: true });
}

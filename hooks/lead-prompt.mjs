#!/usr/bin/env node
// UserPromptSubmit (docs/specs/23-the-team.md, SESS-2; docs/specs/31-streams-and-platform.md, STRM-2):
// the person typing `/code-kit:lead [stream]` is their own choice of lead, so it's recorded as the prompt
// arrives. The agent can't run `sessions lead` itself (guard-bash refuses it); the skill only confirms.
// HLTH-6 (docs/specs/39-the-computers-health.md): every prompt in a code-kit project is told, in one line,
// when the computer is under strain.
import { hookAct, answer } from './lib/hook.mjs';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { toolOf } from './lib/adapters/agents.mjs';

import { fileURLToPath } from 'node:url';
import { notePrompt } from './lib/cloud.mjs';
import { loadConfig } from './lib/config.mjs';
import { readHealth, strainWords } from './lib/health.mjs';
import { leadStep, startCycle } from './lib/lead-engine.mjs';
import { leadBrief, leadText } from './lib/lead.mjs';
import { LAYOUTS, record } from './lib/record.mjs';
import {
  mainCheckoutLead,
  memberOf,
  readSession,
  rememberLead,
  resumeLead,
  seeSession,
  terminalHere,
} from './lib/sessions.mjs';
import { hasStreams } from './lib/streams.mjs';

// The prompt hook must answer inside its limit (10 seconds in hooks.json) on a project of any size.
// The handover brief can take longer: it reads every lane's worktree and branch. So the hook builds
// it in a child it stops at BUDGET_MS, and a brief that isn't ready in time becomes a short note to
// read it with the CLI. Either way the handover is delivered once, so a slow brief never repeats.
const BUDGET_MS = Number(process.env.CODE_KIT_PROMPT_BUDGET_MS) || 7000;
const started = Date.now();
const self = fileURLToPath(import.meta.url);
if (process.argv[2] === '--brief') {
  // The child: the brief, and the loop's first step when the person asked for --auto.
  const [root, id, worker, auto] = process.argv.slice(3);
  const brief = leadBrief(root, id);
  const action =
    auto === 'auto' && brief.role === 'lead'
      ? leadStep(root, id, worker === '-' ? null : worker, brief)
      : null;
  process.stdout.write(JSON.stringify({ brief, action }));
  process.exit(0);
}
const left = () => BUDGET_MS - (Date.now() - started);
function briefInTime(root, id, worker, auto) {
  if (left() < 1) return null;
  const run = spawnSync(
    process.execPath,
    [self, '--brief', root, id, worker ?? '-', auto ? 'auto' : 'once'],
    { cwd: root, encoding: 'utf8', timeout: left(), killSignal: 'SIGKILL', maxBuffer: 64 << 20 },
  );
  if (run.error?.code === 'ETIMEDOUT' || run.signal) return null;
  if (run.status !== 0) throw Error((run.stderr || 'The brief stopped.').trim().split('\n').pop());
  return JSON.parse(run.stdout);
}

// --auto without the brief: the loop's first step is read when this turn ends, by the Stop hook,
// which has the time (lead-engine.mjs, advanceCycle).
function startLater(worker) {
  if (!toolOf(input.tool)?.capabilities.stopContinuation)
    return 'Use the native lead loop in this session. Its project settings still apply.';
  const cycle = { token: randomUUID(), tool: worker ?? null, key: null };
  return rememberLead(project, session, { cycle })
    ? 'The loop starts when this turn ends: read the handover, then finish your turn.'
    : 'Leadership moved. Stop here.';
}

const input = hookAct('prompt');
const asked = String(input.prompt ?? '').match(
  /^\s*(?:\/(?:code-kit:)?lead|code-kit lead)(?:\s+((?!--auto\b)[a-zA-Z0-9_-]+))?(?:\s+(--auto)(?:\s+--tool\s+([\w-]+))?)?\s*$/,
);
const session = input.session ?? null;
const project = input.project;
const { config } = loadConfig(project);
// CLOUD-7: on the project's machine, the person sending a prompt is the session in use, in a repository
// with no config yet too.
notePrompt(project);
if (!session || !config || input.agent || input.managed) process.exit(0);
const shared = record(project) === LAYOUTS.new;
const continuing = /^(?:continue|resume|keep going|ok continue)[.!]?$/i.test(
  String(input.prompt).trim(),
);
if (shared) {
  const facts = {
    tool: input.tool,
    model: input.model,
    checkout: input.cwd,
    terminal: terminalHere(),
  };
  const me = seeSession(project, session, Date.now(), () => facts);
  if (me?.managed) process.exit(0);
  if (me?.cycle) rememberLead(project, session, { cycle: null }, null, me.cycle.token);
  if (continuing && !asked) resumeLead(project, session, facts);
}
const strain = strainWords(readHealth());
const strained = strain
  ? `code-kit: this computer is under strain (${strain}), so code-kit starts no new lane until it eases. Keep what you start small, and end what you started and no longer need; \`code-kit health\` shows what's using it.`
  : '';
let note = '';
let ready = false;
if (asked) {
  const cli = fileURLToPath(new URL('../bin/code-kit.mjs', import.meta.url));
  const run = spawnSync(
    process.execPath,
    [cli, 'sessions', 'lead', ...(asked[1] ? [asked[1]] : []), '--session', session],
    { cwd: project, encoding: 'utf8', timeout: Math.max(1000, left()), killSignal: 'SIGKILL' },
  );
  const said = (run.status === 0 ? run.stdout : run.stderr).trim();
  ready = run.status === 0;
  note =
    run.status === 0
      ? `code-kit: the person ran /code-kit:lead, so code-kit recorded it as they sent it. ${said}`
      : `code-kit: the person ran /code-kit:lead, and code-kit couldn't record it: ${said}`;
  // STRM-2: one lead holds the main checkout; another stream's lead works from a worktree of its own.
  const holder = run.status === 0 && hasStreams(config) ? mainCheckoutLead(project) : null;
  if (holder && holder.id !== session)
    note += ` The ${holder.stream ?? 'project'} lead (${memberOf(holder)}) holds the main checkout, so lead from a worktree of your own on lead/${readSession(project, session)?.stream ?? 'work'} (EnterWorktree), unless this session already works in one.`;
}
if (shared && (!asked || ready)) {
  const me = readSession(project, session);
  if (me?.role === 'lead' && (ready || me.handover?.pending)) {
    try {
      const built = briefInTime(project, session, asked?.[3], ready && asked[2]);
      const brief = built?.brief ?? { role: 'lead' };
      if (brief.role === 'lead') {
        const text = built
          ? leadText(brief)
          : 'code-kit: the handover brief takes longer to build here than a prompt may wait, so it is not included. Run code-kit lead --json and read it before continuing.' +
            (ready && asked[2] ? ' ' + startLater(asked[3]) : '');
        const delivered =
          !me.handover?.pending ||
          rememberLead(
            project,
            session,
            { handover: { ...me.handover, pending: false } },
            me.handover.at,
          );
        if (delivered) {
          note += (note ? '\n' : '') + text;
          if (built && ready && asked[2])
            note += '\n' + startCycle(project, session, asked[3], brief, built.action);
        }
      }
    } catch (e) {
      note +=
        ' The handover could not be read. Run code-kit lead --json before continuing. ' + e.message;
    }
  } else if (me?.role === 'working' && !me.managed && continuing) {
    note = leadText(leadBrief(project, session));
  }
}
if (strained || note) answer('context', [strained, note].filter(Boolean).join('\n'));

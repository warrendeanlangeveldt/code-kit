#!/usr/bin/env node
// UserPromptSubmit (docs/specs/23-the-team.md, SESS-2; docs/specs/31-streams-and-platform.md, STRM-2):
// the person typing `/code-kit:lead [stream]` is their own choice of lead, so it's recorded as the prompt
// arrives. The agent can't run `sessions lead` itself (guard-bash refuses it); the skill only confirms.
import { hookAct, answer } from './lib/hook.mjs';
import { spawnSync } from 'node:child_process';

import { fileURLToPath } from 'node:url';
import { notePrompt } from './lib/cloud.mjs';
import { loadConfig } from './lib/config.mjs';
import { startCycle } from './lib/lead-engine.mjs';
import { leadBrief, leadText } from './lib/lead.mjs';
import { LAYOUTS, record } from './lib/record.mjs';
import {
  mainCheckoutLead,
  memberOf,
  readSession,
  rememberLead,
  resumeLead,
  seeSession,
} from './lib/sessions.mjs';
import { hasStreams } from './lib/streams.mjs';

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
  const facts = { tool: input.tool, model: input.model, checkout: input.cwd };
  const me = seeSession(project, session, Date.now(), () => facts);
  if (me?.managed) process.exit(0);
  if (me?.cycle) rememberLead(project, session, { cycle: null }, null, me.cycle.token);
  if (continuing && !asked) resumeLead(project, session, facts);
}
let note = '';
let ready = false;
if (asked) {
  const cli = fileURLToPath(new URL('../bin/code-kit.mjs', import.meta.url));
  const run = spawnSync(
    process.execPath,
    [cli, 'sessions', 'lead', ...(asked[1] ? [asked[1]] : []), '--session', session],
    { cwd: project, encoding: 'utf8' },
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
      const brief = leadBrief(project, session);
      if (brief.role === 'lead') {
        const text = leadText(brief);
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
          if (ready && asked[2]) note += '\n' + startCycle(project, session, asked[3], brief);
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
if (note) answer('context', note);

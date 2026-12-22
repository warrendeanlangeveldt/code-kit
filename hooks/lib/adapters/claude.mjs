// Claude Code's wire format ends here (spec 38). The mod uses the separate, pure input reader.
import { closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
export const projectOf = () => process.env.CLAUDE_PROJECT_DIR || process.cwd();
export const caller = () => process.env.CLAUDE_CODE_SESSION_ID ?? null;
const events = {
  SessionStart: 'session-start',
  SessionEnd: 'session-end',
  UserPromptSubmit: 'prompt',
  PreToolUse: 'before',
  PostToolUse: 'after',
  PostToolUseFailure: 'failed',
  Stop: 'stop',
  SubagentStop: 'agent-stop',
  WorktreeCreate: 'worktree',
};
export const capabilities = {
  name: 'claude',
  process: true,
  versions: ['2.1.336'],
  events: Object.values(events),
  refuses: ['write', 'shell', 'agent'],
};
const writes = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'];

export function actOf(data, expected, hint) {
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw Error('Expected an event object.');
  const event =
    events[data.hook_event_name] ??
    (expected === 'stop' && data.agent_id ? 'agent-stop' : expected);
  if (
    !event ||
    (data.hook_event_name && !events[data.hook_event_name]) ||
    (expected && event !== expected && !(expected === 'stop' && event === 'agent-stop'))
  )
    throw Error('Unexpected hook event.');
  const cwd = resolve(data.cwd || projectOf());
  const project = resolve(process.env.CLAUDE_PROJECT_DIR || cwd);
  const name = data.tool_name ?? (data.hook_event_name ? null : hint);
  const raw = data.tool_input;
  let call = null;
  if (['before', 'after', 'failed'].includes(event)) {
    if (
      event === 'before' &&
      (typeof name !== 'string' || !name || !raw || typeof raw !== 'object' || Array.isArray(raw))
    )
      throw Error('Missing tool name or input.');
    const i = raw ?? {};
    const kind = writes.includes(name)
      ? 'write'
      : name === 'Bash'
        ? 'shell'
        : ['Agent', 'Task'].includes(name)
          ? 'agent'
          : ['Read', 'Grep', 'Glob'].includes(name)
            ? 'read'
            : 'other';
    const file = i.file_path || i.notebook_path || (kind === 'other' ? i.path : null);
    const paths = [...(file ? [file] : []), ...(Array.isArray(i.paths) ? i.paths : [])].map((p) =>
      resolve(cwd, p),
    );
    if (event === 'before') {
      if (hint && kind !== (writes.includes(hint) ? 'write' : hint === 'Bash' ? 'shell' : 'agent'))
        throw Error('Unexpected tool for this hook.');
      if (kind === 'write' && !file) throw Error('Missing file path.');
      if (kind === 'shell' && (typeof i.command !== 'string' || !i.command.trim()))
        throw Error('Missing command.');
      if (
        kind === 'other' &&
        !name.startsWith('mcp__') &&
        (paths.length || /write|edit|patch|delete|removefile/i.test(name))
      )
        throw Error('Unknown file tool ' + name + '.');
    }
    const edits = name === 'Edit' ? [i] : name === 'MultiEdit' ? (i.edits ?? []) : [];
    call = {
      kind,
      name,
      paths,
      command: i.command,
      agent:
        kind === 'agent'
          ? {
              type: i.subagent_type,
              prompt: i.prompt,
              description: i.description,
              model: i.model,
              isolation: i.isolation,
            }
          : null,
      content: name === 'Write' ? i.content : undefined,
      edits: edits.map((e) => ({ from: e.old_string, to: e.new_string, all: e.replace_all })),
      raw: i,
    };
  }
  const stopping = event === 'stop' || event === 'agent-stop';
  const error = stopping && apiStopOf(data);
  return {
    tool: capabilities.name,
    event,
    project,
    cwd,
    session: data.session_id,
    agent: data.agent_id || data.agent_type ? { id: data.agent_id, type: data.agent_type } : null,
    call,
    prompt: data.prompt,
    source: data.source,
    get model() {
      return modelOf(data);
    },
    transcript: data.agent_id ? data.agent_transcript_path : data.transcript_path,
    stoppedOn: error ? { error, resetsAt: limitOf(data)?.until ?? null } : null,
    id: data.tool_use_id,
    response: data.tool_response,
    error: data.error,
    message: data.last_assistant_message,
    stopRetry: data.stop_hook_active === true,
    name: data.name,
  };
}

export function receive(expected, hint) {
  let input;
  try {
    input = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    throw Error('Expected a JSON event.');
  }
  return actOf(input, expected, hint);
}

export function render({ kind, text }) {
  if (kind === 'refuse' || kind === 'continue') {
    process.stderr.write(text + '\n');
    process.exit(2);
  }
  if (kind === 'failure') {
    process.stderr.write(text + '\n');
    process.exit(1);
  }
  if (kind === 'context')
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: text },
      }),
    );
  if (kind === 'worktree' || kind === 'notice') process.stdout.write(text + '\n');
  if (kind === 'warning') process.stdout.write(JSON.stringify({ systemMessage: text }));
}
/** An agent's id in a tool's response (a background agent's launch names it), or null. */
export function agentIdOf(response, depth = 0) {
  if (!response || typeof response !== 'object' || depth > 4) return null;
  for (const [k, v] of Object.entries(response)) {
    if ((k === 'agentId' || k === 'agent_id') && typeof v === 'string' && v) return v;
    const found = agentIdOf(v, depth + 1);
    if (found) return found;
  }
  return null;
}

/** The most of a transcript's end read for its last entry. */
const TAIL_BYTES = 64 * 1024;

/**
 * The API error a stopping turn ended on ('rate_limit', 'overloaded', …), from the last entry of its
 * transcript (a lane agent's own, or the session's), or null when it ended as it meant to. A turn cut
 * off by Claude's usage limit stops too, but nothing it was doing is finished.
 */
export function apiStopOf(input) {
  // A lane agent's own transcript: the session's ends where the lead is, not where the agent stopped.
  const path = input?.agent_id ? input.agent_transcript_path : input?.transcript_path;
  const entry = lastAssistant(path);
  return entry?.isApiErrorMessage ? (entry.error ?? 'unknown') : null;
}

/** No limit of Claude's runs longer than its weekly one: a reset further off than this isn't one. */
const LIMIT_DAYS = 8;

/**
 * CLOUD-8: when the usage limit a stopping turn ended on resets, as Claude Code writes it on the turn's
 * last entry (`quotaLimits.resetsAt`, in seconds): { until } as an ISO time, or null when the turn
 * ended on anything else, or Claude Code gave no time still to come.
 */
export function limitOf(input, now = Date.now()) {
  const path = input?.agent_id ? input.agent_transcript_path : input?.transcript_path;
  const entry = lastAssistant(path);
  if (!entry?.isApiErrorMessage || entry.error !== 'rate_limit') return null;
  const resets = entry.quotaLimits?.resetsAt ?? entry.apiErrorParams?.rate_limit_info?.resetsAt;
  if (typeof resets !== 'number' || !Number.isFinite(resets)) return null;
  const until = resets * 1000;
  if (until <= now || until - now > LIMIT_DAYS * 86_400_000) return null;
  return { until: new Date(until).toISOString() };
}

/**
 * The model the session runs on: the one SessionStart names, or the one its transcript's last reply
 * came from (Claude Code writes it on each), or null. Never a lane agent's: that's the session's lead.
 */
export function modelOf(input) {
  if (typeof input?.model === 'string' && input.model) return input.model.slice(0, 120);
  // A reply Claude Code made up itself (an error, a cut-off turn) names `<synthetic>`: not a model.
  const named = (e) =>
    !e.isApiErrorMessage && typeof e.message?.model === 'string' && /^[^<\s]/.test(e.message.model);
  return lastAssistant(input?.transcript_path, named)?.message.model.slice(0, 120) ?? null;
}

/** The last of the model's entries in a transcript's end that `keep` accepts, or null. */
function lastAssistant(path, keep = () => true) {
  if (!path) return null;
  let fd;
  try {
    fd = openSync(path, 'r');
    const size = fstatSync(fd).size;
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    // The last of the model's entries: what Claude Code adds after it (a hook's note) says nothing.
    return (
      buffer
        .toString('utf8')
        .split('\n')
        .reverse()
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return null;
          }
        })
        .find((e) => e?.type === 'assistant' && keep(e)) ?? null
    );
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// Process events are bound to the native CLI's own session. Install exactly
// one route per event for this child. Leave the user's global config alone.
export const processEvents = Object.fromEntries(
  Object.entries(events).filter(([, event]) => !['agent-stop', 'worktree'].includes(event)),
);
export const wiring = ['CLAUDE.md'];
export const supportsLaneModel = true;
export const processFacts = {
  'tool.edit': 'Use Edit or Write for file changes and Bash for commands.',
};
export function readProcess(expected) {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  if (
    input?.hook_event_name !== expected ||
    !input.session_id ||
    !input.cwd ||
    !process.env.CODE_KIT_RUN
  )
    throw Error('Expected a managed process event with its session and checkout.');
  return actOf(input, events[expected]);
}
export function writeProcess(event, kind, text) {
  return render({
    kind: kind === 'notice' && event === 'UserPromptSubmit' ? 'context' : kind,
    text,
  });
}
export function preflight(cwd) {
  const version = spawnSync('claude', ['--version'], { cwd, encoding: 'utf8', timeout: 10000 });
  const found = version.stdout?.match(/(\d+)\.(\d+)\.(\d+)/);
  if (
    version.status !== 0 ||
    !found ||
    Number(found[1]) < 2 ||
    (Number(found[1]) === 2 &&
      (Number(found[2]) < 1 || (Number(found[2]) === 1 && Number(found[3]) < 336)))
  )
    throw Error('Install Claude Code 2.1.336 or later on PATH before running a Claude lane.');
  if (process.env.CLAUDE_CODE_SAFE_MODE === '1' || process.env.CLAUDE_CODE_SIMPLE === '1')
    throw Error('This Claude session cannot run the managed hooks. Choose a hook-enabled session.');
}
export function launch(cwd, { model } = {}) {
  const env = { ...process.env };
  for (const key of [
    'CLAUDE_PROJECT_DIR',
    'CLAUDE_CODE_SESSION_ID',
    'CLAUDE_PLUGIN_ROOT',
    'CODEX_THREAD_ID',
    'CLAUDECODE',
    'CODE_KIT_TERMINAL',
  ])
    delete env[key];
  const hooks = Object.fromEntries(
    Object.keys(processEvents).map((event) => [
      event,
      [
        {
          hooks: [
            {
              type: 'command',
              command: 'code-kit hook claude ' + event + ' || exit 2',
              timeout: event === 'Stop' ? 600 : event === 'SessionEnd' ? 3 : 120,
            },
          ],
        },
      ],
    ]),
  );
  const settings = { hooks, enabledPlugins: { 'code-kit@code-kit': false } };
  return {
    command: 'claude',
    env,
    args: [
      '-p',
      '--no-session-persistence',
      '--strict-mcp-config',
      '--settings',
      JSON.stringify(settings),
      '--tools',
      'Read,Edit,Write,Glob,Grep,Bash',
      '--permission-mode',
      'acceptEdits',
      '--allowedTools',
      'Bash(code-kit save-report *)',
      'Bash(printf *)',
      ...(model && model !== 'inherit' ? ['--model', model] : []),
    ],
  };
}

// Codex CLI's wire format, including its native freeform patches (spec 39).
import { readFileSync } from 'node:fs';
import { checkHooks } from './codex-hooks.mjs';
import { isAbsolute, resolve } from 'node:path';
import { patchFiles } from './codex-patch.mjs';
export { preview } from './codex-patch.mjs';

export const events = {
  SessionStart: 'session-start',
  UserPromptSubmit: 'prompt',
  PreToolUse: 'before',
  PostToolUse: 'after',
  Stop: 'stop',
  SessionEnd: 'session-end',
};
export const capabilities = {
  name: 'codex',
  versions: ['0.174.0'],
  events: Object.values(events),
  refuses: ['write', 'shell'],
  process: true,
  stopContinuation: true,
};
export const caller = () => process.env.CODEX_THREAD_ID || null;
export const hooksFile = '.codex/hooks.json';
export const instructionsFile = 'AGENTS.md';
export const wiringPaths = ['.codex/**', '.agents/skills/**', instructionsFile];
export const command = (event) => 'code-kit hook codex ' + event + ' || exit 2';

export function receive(expected) {
  const data = JSON.parse(readFileSync(0, 'utf8'));
  return actOf(data, expected);
}
export function actOf(data, expected) {
  if (!Object.hasOwn(events, expected) || data?.hook_event_name !== expected)
    throw Error('Unexpected event.');
  const event = events[expected];
  const { cwd, session_id: session, tool_name: name, tool_input: raw } = data;
  if (
    typeof cwd !== 'string' ||
    !isAbsolute(cwd) ||
    typeof session !== 'string' ||
    !/^[\w.-]+$/.test(session)
  )
    throw Error('Missing working directory or session.');
  let call = null;
  if (event === 'before' || event === 'after') {
    if (typeof name !== 'string' || !name || !raw || typeof raw !== 'object' || Array.isArray(raw))
      throw Error('Missing tool name or arguments.');
    call = { kind: 'other', name, paths: [], edits: [], raw };
    if (name === 'apply_patch') {
      const changes = patchFiles(raw.command, cwd);
      Object.assign(call, { kind: 'write', paths: changes.map((c) => c.path), changes });
    } else if (name === 'Bash') {
      if (typeof raw.command !== 'string' || !raw.command.trim()) throw Error('Missing command.');
      Object.assign(call, { kind: 'shell', command: raw.command });
    } else if (name === 'view_image') {
      call.kind = 'read';
      if (raw.path) call.paths = [resolve(cwd, raw.path)];
    } else if (name === 'list_agent_models') {
      call.kind = 'read';
    } else if (name.startsWith('mcp__')) {
      call.paths = [raw.path, raw.file_path, ...(raw.paths ?? [])]
        .filter(Boolean)
        .map((path) => resolve(cwd, path));
    } else if (
      ![
        'update_plan',
        'get_goal',
        'update_goal',
        'create_goal',
        // User contact stays 'other' so managed lanes cannot initiate it.
        'request_user_input',
        'request_user_input_async',
        'send_message_to_user_async',
        'tool_search',
        'search_tool_bm25',
        'list_mcp_resources',
        'list_mcp_resource_templates',
        'read_mcp_resource',
        'write_stdin',
      ].includes(name)
    ) {
      throw Error(
        'Unsupported tool ' + name + '. Use apply_patch for edits and Bash for commands.',
      );
    }
    if (name === 'write_stdin' && raw.chars)
      throw Error('Run a separate guarded shell command. Interactive input is unavailable.');
  }
  return {
    tool: capabilities.name,
    event,
    session,
    cwd,
    project: cwd,
    agent: data.agent_id ? { id: data.agent_id, type: 'nested-read-only' } : null,
    call,
    id: data.tool_use_id,
    prompt: data.prompt,
    source: data.source,
    model: data.model ?? null,
    transcript: data.transcript_path,
    response: data.tool_response,
    message: data.last_assistant_message,
    stopRetry: data.stop_hook_active === true,
    stoppedOn: null,
  };
}

export function render(expected, kind, text) {
  if (kind === 'refuse') {
    if (expected === 'Stop')
      return process.stdout.write(JSON.stringify({ decision: 'block', reason: text }));
    process.stderr.write(text + '\n');
    process.exitCode = 2;
    return;
  }
  if (text)
    process.stdout.write(
      JSON.stringify({ hookSpecificOutput: { hookEventName: expected, additionalContext: text } }),
    );
}
export const processEvents = events;
export const readProcess = receive;
export const writeProcess = render;
export const wiring = [instructionsFile, hooksFile];
export const processFacts = {
  'tool.edit': 'Use apply_patch for file changes and Bash for commands.',
};
// The hook trust and the model, both from the Codex CLI and account the lane will run with
// (codex-hooks.mjs). Returns the model checked, which the launch passes with --model.
export const preflight = (cwd, main, route) => checkHooks(cwd, main, route);
export function launch(cwd, { model } = {}) {
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR;
  delete env.CLAUDE_CODE_SESSION_ID;
  delete env.CODEX_THREAD_ID;
  delete env.CODE_KIT_TERMINAL;
  return {
    env,
    command: 'codex',
    args: [
      'exec',
      '--sandbox',
      'workspace-write',
      ...(model ? ['--model', model] : []),
      '--cd',
      cwd,
      '-',
    ],
  };
}

// Native project skills (spec 43). Use the executable on PATH. Keep the
// Markdown containing the acceptance, review and approval policy verbatim.
export const skillFile = (name) => '.agents/skills/code-kit-' + name + '/SKILL.md';
export function portable(text) {
  return text
    .replaceAll('node "' + '$' + '{CLAUDE_PLUGIN_ROOT}/bin/code-kit.mjs"', 'code-kit')
    .replaceAll(
      '$' + '{CLAUDE_PLUGIN_ROOT}/skills/init/SKILL.md',
      'code-kit skill init --tool codex',
    )
    .replace(/\$\{CLAUDE_PLUGIN_ROOT\}\/([a-z.A-Z0-9_/-]+)/g, 'code-kit skill resource $1')
    .replace(/\/?code-kit:lead(?!-engineer)\b/g, 'code-kit lead')
    .replace(/\/?code-kit:([a-z][a-z-]+)/g, (_, name) => '$code-kit-' + name)
    .replaceAll('the lead engineer builds them from your brief', 'build them on lead branches')
    .replaceAll('`lead --json`', '`code-kit lead --json`')
    .replaceAll('`next --json`', '`code-kit next --json`')
    .replaceAll('`replay ST-n --brief`', '`code-kit replay ST-n --brief`')
    .replaceAll('`lead checkpoint ', '`code-kit lead checkpoint ')
    .replaceAll('the Read tool', 'a read-only command')
    .replaceAll('their own Claude Code sessions', 'their own sessions')
    .replaceAll("the pane's Needs you", 'the Needs you panel in code-kit board');
}
export function stepPrompt(step, raw, lane) {
  const ids = step.args?.split(/\s+/) ?? [];
  if (step.step === 'lead')
    return (
      'Build the lead-owned stories ' +
      ids.join(', ') +
      ' on their own branches ' +
      ids.map((id) => 'lead/' + id.toLowerCase()).join(', ') +
      '. Use separate worktrees, preserve existing work, run the project checks and review through the normal queue.'
    );
  const prompt = portable(raw).replaceAll('node "code-kit"', 'code-kit');
  if (step.step === 'dispatch')
    return (
      prompt +
      ' Follow code-kit skill dispatch --tool codex. Use the checked runner for eligible lanes, one per story, with the selected tool. ' +
      ids.map((id) => 'code-kit run ' + id + ' --tool ' + lane).join('\n')
    );
  return prompt;
}
export function renderSkill(name, description, body) {
  // A lead transfer is a literal user message. Running this skill or reading
  // the handover never elects an agent.
  const lead =
    'Read the current role with code-kit lead --json and code-kit sessions. A person transfers the role by sending code-kit lead or code-kit lead <stream> as a message. Never call sessions lead yourself. Keep the other streams, their worktrees and private tasks separate.';
  const leadWork =
    'Build lead-owned work on lead/st-<n> in your own checkout. Read the spec, preserve the existing branch and edits, run the checks and review it through the normal queue. Never delegate lead authority to a worker.';
  if (name === 'lead') {
    description =
      'Inspect or resume a Code-Kit lead handover, including the current stream, lane claims, holds and decisions.';
    body =
      '# Lead from this session\n\n' +
      lead +
      '\n\n' +
      body.slice(body.indexOf('**When taking over'), body.indexOf('**A project built')).trim();
  }
  if (name === 'dispatch') {
    body = body
      .replace(
        /^One agent per story:.*$/m,
        'Use one process per story. Inspect code-kit worktrees and code-kit replay ST-n --brief before continuing a stopped story. Preserve dirty checkouts and never duplicate a live claim.',
      )
      .replace(
        /^For a Claude lane,.*$/m,
        'The process runner handles both tools. Check the hand-back before choosing another story.',
      )
      .replace(
        /the lead engineer .+? builds them from its brief/,
        'builds them on a separate branch',
      )
      .replace(/^Branch: .*$/m, 'Branch: <lane>/st-<n>. The runner prepares this branch.')
      .replace(/^5\. Commit on your branch.*$/m, '5. Leave staging and committing to the runner.')
      .replace(/\*\*A person running a lane\*\*[\s\S]+?(?=## 4\.)/, '');
  }
  body = body
    .replace(
      /^Run the named skill with the Skill tool:.*$/m,
      'Load the named project skill using code-kit skill <step> --tool codex and follow it with the supplied arguments. Use code-kit lead step --json for the current lead action.',
    )
    .replace(/^- \*\*.\blead.:\*\*.*$/m, '- Lead work. ' + leadWork)
    .replace(
      /^- When Claude Code itself refuses.*$/m,
      '- Respect tool permission refusals. Report what the blocked command was for.',
    )
    .replace(/Taking and recording the screenshots is mechanical:.*?yourself\. /, '')
    .replace(
      /To design several stories at once,.*$/m,
      'Work through each design in its own branch.',
    )
    .replace(
      /^- Run the .security-reviewer. agent \(Agent tool,.*? with the branch,/m,
      '- Perform a read-only review using the project security reviewer instructions with the branch,',
    )
    .replace(
      /audit the code layer by layer with read-only agents,.*?giving it the standards/,
      'audit each layer read-only, using the standards',
    )
    .replace(
      'since the hooks only see Claude Code sessions',
      'to check changes made outside the tool hooks',
    )
    .replace('With the code-kit mod (Claude Code 2.1.287 or later)', 'With a trusted lead session');
  return [
    '---',
    'name: code-kit-' + name,
    'description: ' + JSON.stringify(portable(description)),
    '---',
    '',
    portable(body),
    '',
  ].join('\n');
}

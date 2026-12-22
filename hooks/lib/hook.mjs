// All hooks enter through one adapter and check the record before any side effect.
import { codeKitCalls, commandsOf } from './shell.mjs';
import { loadConfig } from './config.mjs';
import { seeSession, terminalHere } from './sessions.mjs';
import { appendEvent } from './events.mjs';
import { maintain, recordStatus } from './record.mjs';
import { capabilities, projectOf } from './adapters/claude.mjs';
import { receive, render, toolOf } from './adapters/agents.mjs';
export { limitOf, modelOf } from './adapters/claude.mjs';

export function capabilityNotes(tool, role) {
  const notes = [];
  if (role === 'lead' && !tool.events.includes('worktree'))
    notes.push(
      'This tool has no worktree event. Start lanes as separate processes. It cannot start them as isolated sub-agents.',
    );
  if (!tool.events.includes('before')) notes.push('This tool cannot refuse calls before they run.');
  else
    for (const kind of ['write', 'shell', 'agent'])
      if (!tool.refuses.includes(kind))
        notes.push('This tool cannot refuse ' + kind + ' calls before they run.');
  return notes;
}
export const answer = (kind, text) => render({ kind, text });
export const block = (message) => answer('refuse', message);

export function hookAct(event, hint) {
  let input;
  try {
    input = receive(event, hint);
  } catch (e) {
    const why =
      capabilities.name +
      ' adapter (' +
      capabilities.versions.join(', ') +
      ") couldn't read the call. " +
      e.message +
      ' This tool version may not be supported yet.';
    if (event === 'before') block(why);
    try {
      const state = recordStatus(projectOf());
      if (!state.blocked && state.layout !== 'none') {
        if (state.layout === 'new') maintain(state.root);
        appendEvent(state.root, {
          at: new Date().toISOString(),
          phase: 'note',
          kind: 'unreadable',
          target: event,
          tool: capabilities.name,
          result: { error: why },
        });
      }
    } catch {
      /* The event cannot be stopped. */
    }
    process.exit(0);
  }
  try {
    const state = recordStatus(input.project);
    if (state.blocked) {
      // A locked project can still finish the migration. Do not even record the calling session.
      const cmd = input.call?.command ?? '';
      const calls = codeKitCalls(cmd);
      if (
        input.call?.kind === 'shell' &&
        !input.agent &&
        /^(?:code-kit|node\s+(?:"[^"\n]+\/bin\/code-kit\.mjs"|[^\s]+\/bin\/code-kit\.mjs))\s+migrate(?:\s+--(?:apply|json|dry-run|paused))*\s*$/.test(
          cmd.trim(),
        ) &&
        calls.length === 1 &&
        !calls[0].builds &&
        commandsOf(cmd).length === 1 &&
        !/[<>;&|\n]/.test(cmd) &&
        calls[0].args[0] === 'migrate' &&
        calls[0].args
          .slice(1)
          .every((a) => ['--apply', '--json', '--dry-run', '--paused'].includes(a))
      )
        process.exit(0);
      if (
        event === 'session-start' &&
        input.source !== 'compact' &&
        process.argv[1].endsWith('/session.mjs')
      )
        answer('notice', state.message);
      block(state.message);
    }
    if (state.layout === 'new') maintain(state.root);
    input.project = state.root;
    input.migration = state.message;
    input.capabilities = toolOf(input.tool).capabilities;
  } catch (e) {
    block('Cannot prepare the project record. ' + e.message);
  }
  return input;
}

export function start({ first = null, event = 'before', hint } = {}) {
  const input = hookAct(event, hint);
  const project = input.project;
  first?.(input, project);
  const { config, error } = loadConfig(project);
  if (!config && !error) process.exit(0);
  try {
    seeSession(project, input.session, Date.now(), () => ({
      model: input.model,
      tool: input.tool,
      working: !!input.managed,
      leadStream: input.leadStream,
      checkout: input.cwd,
      terminal: terminalHere(),
    }));
  } catch {
    /* read-only checkout */
  }
  return { input, project, config, error };
}

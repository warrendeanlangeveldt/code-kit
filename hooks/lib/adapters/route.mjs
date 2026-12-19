import { advanceCycle } from '../lead-engine.mjs';
import { toolOf } from './agents.mjs';
import { enforce } from './enforce.mjs';
import { join } from 'node:path';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { GIT, runs } from '../shell.mjs';
import { realPath } from '../rules.mjs';
import { appendEvent } from '../events.mjs';
import { recordStatus, specCheckFile } from '../record.mjs';
import { bind, collect, prepareFinish, refusedFinish, markRun } from '../run.mjs';

export function routeHook(name, expected) {
  const tool = toolOf(name);
  if (!tool?.processEvents || !Object.hasOwn(tool.processEvents, expected))
    throw Error('Unknown hook or event.');
  let act;
  try {
    act = tool.readProcess(expected);
  } catch (e) {
    const why =
      name +
      ' ' +
      tool.capabilities.versions.join(', ') +
      " adapter couldn't read the call. " +
      e.message +
      ' Check whether the CLI version is supported.';
    if (['before', 'stop'].includes(tool.processEvents[expected]))
      return tool.writeProcess(expected, 'refuse', why);
    const state = recordStatus('.');
    if (!state.blocked && state.layout === 'new')
      appendEvent(state.root, {
        at: new Date().toISOString(),
        phase: 'note',
        kind: 'unreadable',
        target: expected,
        tool: name,
        result: { error: why },
      });
    return;
  }
  try {
    const state = recordStatus(act.project);
    if (state.blocked || state.layout !== 'new')
      throw Error(state.message || 'Run code-kit init in the main checkout before working.');
    act.project = state.root;
    const job = bind(act, state.root);
    const notes = [];
    const run = (script, ...args) => notes.push(...enforce(act, script, ...args));
    if (act.event === 'session-start') run('session', 'start');
    if (act.event === 'prompt') {
      run('turn-prompt');
      // A lane brief or child prompt is never the person's choice of lead.
      if (!job && !act.agent) {
        run('lead-prompt');
        run('point-prompt');
        run('answer-prompt');
      }
    }
    if (act.event === 'before') {
      if (job && !['write', 'read', 'shell'].includes(act.call.kind))
        throw Error(
          'Use the assigned lane tools. Nested agents and other tools cannot change a managed lane.',
        );
      if (job && act.call.kind === 'write') {
        const spec = join(job.cwd, specCheckFile(job.root, job.branch));
        if (
          !existsSync(spec) ||
          realpathSync(spec) !== spec ||
          lstatSync(spec).mtimeMs < job.started - 1
        )
          throw Error('Run code-kit save-report spec-check for this assignment before editing.');
      }
      if (
        job &&
        act.call.kind !== 'read' &&
        act.call.paths.some((path) => !realPath(path).startsWith(job.cwd + '/'))
      )
        throw Error('Keep all file changes inside the assigned lane checkout.');
      if (
        job &&
        act.call.kind === 'shell' &&
        runs(
          act.call.command,
          new RegExp(
            '^' + GIT + String.raw`(?:commit|add|switch|checkout|push|merge|reset|rebase)\b`,
          ),
        )
      )
        throw Error(
          'The runner owns the branch and commits the checked files. Keep working in this checkout.',
        );
      if (act.call.kind === 'shell') run('guard-bash');
      else if (act.call.kind === 'write') run('guard-paths');
      else if (act.call.kind === 'other') run('guard-paths', 'other');
      run('act', 'start');
    }
    if (act.event === 'failed') run('act', 'fail');
    if (act.event === 'after') {
      run('act', 'end');
      if (act.call.kind === 'shell') {
        if (job) collect(job);
        run('lane-audit');
      }
      if (act.call.kind === 'write') {
        const failures = [];
        for (const path of act.call.paths) {
          try {
            enforce({ ...act, call: { ...act.call, paths: [path] } }, 'post-edit-check');
          } catch (e) {
            failures.push(e.message);
          }
        }
        if (failures.length) throw Error(failures.join('\n'));
      }
    }
    if (act.event === 'stop') {
      if (job) {
        try {
          if (act.stoppedOn)
            throw Error('The lane stopped before finishing. ' + act.stoppedOn.error);
          prepareFinish(job, act);
        } catch (e) {
          if (refusedFinish(job, e.message)) return;
          throw e;
        }
      } else {
        run('stop-check');
        if (tool.capabilities.stopContinuation) {
          const prompt = advanceCycle(state.root, act);
          if (prompt) return tool.writeProcess(expected, 'refuse', prompt);
        }
      }
    }
    if (act.event === 'session-end') run('session', 'end');
    if (job) markRun(job, act.event);
    if (notes.length) tool.writeProcess(expected, 'notice', notes.join('\n'));
  } catch (e) {
    tool.writeProcess(expected, 'refuse', e.message);
  }
}

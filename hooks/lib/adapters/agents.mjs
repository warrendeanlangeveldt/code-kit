import * as claude from './claude.mjs';
import * as codex from './codex.mjs';
import { readFileSync } from 'node:fs';
export const tools = [claude, codex];
export const caller = () => claude.caller() ?? codex.caller();
export const toolOf = (name) => tools.find((t) => t.capabilities.name === name);
export const wiringPaths = codex.wiringPaths;
export const processTool = codex;
export { hookState, checkHooks } from './codex-hooks.mjs';

// When a single event needs several rules, the adapter dispatches one decoded act to
// each existing hook. The child returns the rule's answer, never tool-specific JSON.
const delegated = process.argv.at(-1) === '--code-kit-act';
export function receive(event, hint) {
  if (!delegated) return claude.receive(event, hint);
  const input = JSON.parse(readFileSync(0, 'utf8'));
  if (input.event !== event && !(event === 'stop' && input.event === 'agent-stop'))
    throw Error('Unexpected act.');
  return input;
}
export function render(answer) {
  if (!delegated) return claude.render(answer);
  process.stdout.write(JSON.stringify(answer) + '\n');
  if (['refuse', 'continue', 'failure'].includes(answer.kind)) process.exit(2);
}

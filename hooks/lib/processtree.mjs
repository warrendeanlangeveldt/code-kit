// A project's command (a check, an install, a build) run so that nothing it starts outlives it: see
// reap.mjs. The same result as spawnSync with `shell: true`, which ends only the shell on a timeout
// and leaves what the shell started (pnpm, a test runner, its browsers) running.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REAP = fileURLToPath(new URL('./reap.mjs', import.meta.url));

/**
 * spawnSync(command, { shell: true, ...options }), with the command's whole process tree ended. Given
 * a fourth stdio entry (a pipe), reap.mjs writes there the length of the command's output file when
 * the command finished, before what it left behind logs its shutdown.
 */
export function runTree(command, options = {}) {
  const { shell, ...rest } = options;
  const size = Array.isArray(rest.stdio) && rest.stdio.length > 3 ? ['--size'] : [];
  return spawnSync(process.execPath, [REAP, command, ...size], rest);
}

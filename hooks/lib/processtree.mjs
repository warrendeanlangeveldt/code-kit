// A project's command (a check, an install, a build) run so that nothing it starts outlives it: see
// reap.mjs. The same result as spawnSync with `shell: true`, which ends only the shell on a timeout
// and leaves what the shell started (pnpm, a test runner, its browsers) running.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REAP = fileURLToPath(new URL('./reap.mjs', import.meta.url));

/** spawnSync(command, { shell: true, ...options }), with the command's whole process tree ended. */
export function runTree(command, options = {}) {
  const { shell, ...rest } = options;
  return spawnSync(process.execPath, [REAP, command], rest);
}

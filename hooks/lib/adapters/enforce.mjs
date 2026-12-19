import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// One synchronous set of guards per event. The original hook entries still own every rule.
export function enforce(act, script, ...args) {
  const path = fileURLToPath(new URL('../../' + script + '.mjs', import.meta.url));
  const res = spawnSync(process.execPath, [path, ...args, '--code-kit-act'], {
    cwd: act.cwd,
    encoding: 'utf8',
    input: JSON.stringify(act),
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, CLAUDE_PROJECT_DIR: act.project },
  });
  const answers = (res.stdout ?? '')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  if (res.status !== 0)
    throw Error(
      answers.at(-1)?.text ||
        res.error?.message ||
        res.stderr ||
        'The ' + script + ' hook did not finish.',
    );
  return answers.map((a) => a.text).filter(Boolean);
}

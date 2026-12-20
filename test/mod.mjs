// Runs the mod's own tests (hooks/mod/*.test.ts) with `claude plugin test`. The mod runs on Claude Code
// 2.1.287 or later, but its tests stand in for events 2.1.301 added (ui.notify, ui.view), so they need that. Where that isn't installed, it says so and skips them; the mod's drawing is also
// tested with node in units.test.mjs, and the CLI it reads in hooks.test.mjs.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const NEEDS = [2, 1, 301];
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const v = spawnSync('claude', ['--version'], { encoding: 'utf8' });
const found = v.status === 0 ? v.stdout.match(/(\d+)\.(\d+)\.(\d+)/) : null;
const parts = found ? found.slice(1).map(Number) : null;
const newEnough = parts && parts.reduce((cmp, n, i) => cmp || Math.sign(n - NEEDS[i]), 0) >= 0;
if (!newEnough) {
  process.stdout.write(
    `skip the mod's tests: they need Claude Code ${NEEDS.join('.')} or later (${found ? `found ${found[0]}` : 'claude not found'})\n`,
  );
  process.exit(0);
}
// HLTH-6: the mod's tests read a calm computer, whatever this one's load.
const calm = join(mkdtempSync(join(tmpdir(), 'code-kit-calm-')), 'health.json');
writeFileSync(calm, '{}');
const run = spawnSync('claude', ['plugin', 'test', root], {
  stdio: 'inherit',
  env: { ...process.env, CODE_KIT_HEALTH: calm },
});
process.exit(run.status ?? 1);

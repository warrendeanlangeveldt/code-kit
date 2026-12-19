// Run the repository's own proof commands once, as part of the ordinary hook suite.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
// This checkout's own config: from a worktree, the CLI would otherwise read the main checkout's.
const configFile = fileURLToPath(new URL('../.code-kit/config.json', import.meta.url));
const config = JSON.parse(readFileSync(configFile));
const run = (...args) =>
  JSON.parse(execFileSync(process.execPath, args, { cwd, encoding: 'utf8' }));
const impact = (...args) =>
  run('bin/code-kit.mjs', 'impact', '--json', '--config', configFile, '--for', ...args);
const all = impact('--all');
assert.ok(all.features.length);
assert.deepEqual(
  all.obligations.filter((o) => !o.check),
  [],
);
const scoped = impact('hooks/lib/product.mjs');
assert.deepEqual(scoped.unmapped, []);
for (const id of ['change-impact', 'integrated-delivery', 'validation-decision'])
  assert.ok(
    scoped.features.some((f) => f.id === id),
    id,
  );
assert.ok(
  scoped.obligations.some(
    (o) => o.id === 'integrated-delivery/land' && o.stories.includes('ST-60'),
  ),
);
assert.ok(!scoped.features.some((f) => f.id === 'branch-cleanup'));
assert.deepEqual(
  impact('hooks/lib/record.mjs').features.map((f) => f.id),
  all.features.map((f) => f.id),
);
console.log('ok   MODEL-2 shared changes reach the right Code-Kit features and stories');

export function prove(id, file) {
  const check = config.checks.find((c) => c.id === id);
  assert.deepEqual(check.run, ['node test/' + file + '.mjs --proof']);
  const bound = all.obligations.filter((o) => o.check === id).map((o) => o.proof);
  assert.deepEqual(new Set(check.proofs), new Set(bound));
  const { passed } = run('test/' + file + '.mjs', '--proof');
  assert.deepEqual(passed.toSorted(), check.proofs.toSorted());
  console.log('ok   ' + check.name + ' — ' + passed.join(', '));
}

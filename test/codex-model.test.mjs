// Run with node --test test/codex-model.test.mjs and Codex on PATH. A disposable
// home keeps the local CLI's catalog independent of the person's account and config.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { launch, preflight } from '../hooks/lib/adapters/codex.mjs';
import { availableModel } from '../hooks/lib/adapters/codex-hooks.mjs';

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'code-kit-model-'));
  const previous = process.env.CODEX_HOME;
  const path = process.env.PATH;
  t.after(() => {
    process.env.PATH = path;
    if (previous === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previous;
    rmSync(root, { recursive: true, force: true });
  });
  symlinkSync(new URL('../bin/code-kit.mjs', import.meta.url), join(root, 'code-kit'));
  process.env.PATH = root + delimiter + path;
  return root;
}

test('Codex preflight rejects an unavailable model before dispatch and preserves the trust check', async (t) => {
  const root = project(t);
  const home = join(root, 'codex');
  mkdirSync(home);
  process.env.CODEX_HOME = home;
  const config = join(home, 'config.toml');
  const absent = 'absent-' + randomUUID();
  writeFileSync(config, 'model = ' + JSON.stringify(absent));
  let offered;
  await assert.rejects(preflight(root, root), (error) => {
    assert.ok(error.message.includes(absent));
    assert.match(error.message, /not available/);
    offered = error.message.match(/Available models: ([^,\n]+?)(?:,|\.$)/)?.[1];
    assert.ok(offered);
    return true;
  });

  // Both explicit and default selections still have to pass the real hook check.
  // This project has no hooks. Never write a trust decision for it.
  for (const settings of ['model = ' + JSON.stringify(offered), '']) {
    writeFileSync(config, settings);
    await assert.rejects(preflight(root, root), /Missing, disabled, duplicated or untrusted/);
  }
  const { command, args } = launch(root, { model: offered });
  assert.equal(command, 'codex');
  assert.deepEqual(args, [
    'exec',
    '--sandbox',
    'workspace-write',
    '--model',
    offered,
    '--cd',
    root,
    '-',
  ]);
});

test('An empty Codex catalog cannot authorize a launch', () => {
  assert.throws(() => availableModel({}, []), /no available models/);
});

test('A model chosen with --model must be one this Codex can run', async (t) => {
  const root = project(t);
  process.env.CODEX_HOME = root;
  const absent = 'absent-' + randomUUID();
  await assert.rejects(preflight(root, root, { model: absent }), /not available.*with --model/);
});

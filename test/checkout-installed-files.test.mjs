import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freshCheckout, keptCheckoutOf } from '../hooks/lib/checkout.mjs';

test('MQ-9 counts real installed files once, ignores cache and notices lost files', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mq9-install-'));
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
  git('init', '-q');
  writeFileSync(join(root, '.gitignore'), 'node_modules/\n');
  git('add', '.gitignore');
  git('-c', 'user.name=test', '-c', 'user.email=test@localhost', 'commit', '-qm', 'base');
  const prefix = 'code-kit-test-links-';
  const slot = keptCheckoutOf(root, prefix);
  t.after(() => {
    for (const dir of [slot, root]) rmSync(dir, { recursive: true, force: true });
    for (const ext of ['.installs.count', '.installs.json', '.lock'])
      rmSync(slot + ext, { force: true });
  });
  const pkg = join(root, 'node_modules');
  mkdirSync(join(pkg, 'real', '.cache'), { recursive: true });
  writeFileSync(join(pkg, 'real', 'entry'), 'installed');
  writeFileSync(join(pkg, 'real', '.cache', 'temp'), 'cached');
  symlinkSync('real', join(pkg, 'linked'), 'dir');
  const first = freshCheckout(root, 'HEAD', { prefix });
  try {
    assert.equal(Number(readFileSync(slot + '.installs.count', 'utf8')), 1);
    rmSync(join(first.dir, 'node_modules', 'real', 'entry'));
  } finally {
    first.remove();
  }
  const second = freshCheckout(root, 'HEAD', { prefix });
  try {
    assert.equal(
      readFileSync(join(second.dir, 'node_modules', 'linked', 'entry'), 'utf8'),
      'installed',
    );
  } finally {
    second.remove();
  }
});

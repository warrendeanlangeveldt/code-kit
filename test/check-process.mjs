// Exercise the same supervisor as verify, including the result it returns to runChecks.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runCommand } from '../hooks/lib/checks.mjs';

if (process.platform !== 'win32') {
  const cwd = mkdtempSync(join(tmpdir(), 'code-kit-check-exit-'));
  // This job belongs to the caller. EOF also stops it if the test itself exits.
  const unrelated = spawn('cat', { stdio: ['pipe', 'ignore', 'ignore'], timeout: 20000 });
  const closed = once(unrelated, 'close');
  try {
    // Closing stdout releases the shell's command substitution only once the
    // handler is installed. Every worker expires even on the broken runner.
    writeFileSync(
      join(cwd, 'worker.cjs'),
      `const { appendFileSync, closeSync, writeSync } = require('node:fs');
       const name = process.argv[2];
       process.on('SIGTERM', () => {
         writeSync(2, 'shutdown');
         appendFileSync('term', name + '\\n');
         if (name !== 'fail') process.exit(0);
       });
       setTimeout(() => appendFileSync('late', name + '\\n'), 2000);
       writeSync(1, 'ready');
       closeSync(1);`,
    );
    const cases = [
      ['pass', 'exit 0', 0, null],
      ['fail', 'exit 37', 37, null],
      ['signal', 'kill -TERM $$', null, 'SIGTERM'],
    ];
    const results = cases.map(([name, end]) =>
      runCommand(
        `ready=$(node worker.cjs ${name} &)
         [ "$ready" = ready ] || exit 98
         echo ${name} >&2; ${end}`,
        cwd,
        // The failing check finishes before its TERM-ignoring worker's grace runs out.
        name === 'fail' ? 1000 : 5000,
      ),
    );
    const next = runCommand('echo next >> late', cwd, 5000);
    await delay(2300);
    assert.equal(next.status, 0, next.output);
    for (const [i, [name, , status, signal]] of cases.entries()) {
      assert.deepEqual(results[i], { status, signal, error: undefined, output: name + '\n' });
    }
    assert.equal(readFileSync(join(cwd, 'late'), 'utf8'), 'next\n');
    assert.equal(readFileSync(join(cwd, 'term'), 'utf8'), 'pass\nfail\nsignal\n');
  } finally {
    unrelated.stdin.end();
    rmSync(cwd, { recursive: true, force: true });
  }
  assert.deepEqual(await closed, [0, null], 'a job outside the check group was interrupted');
}

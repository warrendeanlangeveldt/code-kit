// Session hooks may run concurrently with a lead switch. Keep the election and
// read-modify-write in one short, synchronous section in the main checkout.
import { randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const held = new Set();
export function withSessionLock(dir, fn) {
  if (held.has(dir)) return fn();
  mkdirSync(dir, { recursive: true });
  const path = join(dir, '.election');
  const candidate = path + '-' + randomUUID();
  const owner = process.pid + ' ' + randomUUID();
  const deadline = Date.now() + 5000;
  const delay = new Int32Array(new SharedArrayBuffer(4));
  writeFileSync(candidate, owner, { flag: 'wx' });
  try {
    for (;;) {
      try {
        linkSync(candidate, path);
        break;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        try {
          const current = readFileSync(path, 'utf8');
          const pid = Number(current.split(' ')[0]);
          if (Number.isSafeInteger(pid) && pid > 0) {
            try {
              process.kill(pid, 0);
            } catch (problem) {
              if (problem.code === 'ESRCH' && readFileSync(path, 'utf8') === current) rmSync(path);
            }
          }
        } catch (problem) {
          if (problem.code !== 'ENOENT') throw problem;
        }
        if (Date.now() >= deadline)
          throw Error('Another session is changing the lead. Retry after it finishes.');
        Atomics.wait(delay, 0, 0, 12);
      }
    }
    held.add(dir);
    try {
      return fn();
    } finally {
      held.delete(dir);
      if (readFileSync(path, 'utf8') === owner) rmSync(path);
    }
  } finally {
    rmSync(candidate, { force: true });
  }
}

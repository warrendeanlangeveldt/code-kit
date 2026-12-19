// Private POSIX child of runCommand. Stay in the caller's foreground group
// for interrupts. Only the check and its descendants get a new group.
import { spawn } from 'node:child_process';
import { fstatSync, writeSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const [, , owner, command] = process.argv;
if (process.ppid !== Number(owner) || command === undefined) process.exit(1);
const check = spawn(command, { shell: true, detached: true, stdio: 'inherit' });
let stopping = false;

function send(id, signal = 0) {
  try {
    return process.kill(id, signal);
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code === 'EPERM') return null;
    throw error;
  }
}

function ownsGroup() {
  const { pid, exitCode, signalCode } = check;
  if (!Number.isInteger(pid) || pid <= 1 || !send(-pid)) return false;
  // The detached shell starts a new session. Its group can outlive it, but
  // its PID cannot be reused while that group exists. After waitpid, a live
  // leader with that number would belong to another job.
  return (exitCode === null && signalCode === null) || send(pid) === false;
}

async function stopGroup() {
  if (!ownsGroup() || !send(-check.pid, 'SIGTERM')) return;
  const deadline = performance.now() + 1000;
  while (ownsGroup()) {
    if (performance.now() >= deadline) {
      send(-check.pid, 'SIGKILL');
      return;
    }
    await delay(25);
  }
}

async function finish(code, signal) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code ?? 1;
  // The shell can finish before its workers, even on success. Complete
  // teardown before reporting its result, including a terminating signal.
  if (ownsGroup()) {
    try {
      if (code !== undefined) writeSync(3, String(fstatSync(1).size));
    } catch (error) {
      // The owner may have gone away or timed out while the shell exited.
      if (error.code !== 'EPIPE' && error.code !== 'ECONNRESET') throw error;
    } finally {
      await stopGroup();
    }
  }
  if (signal) {
    process.off(signal, stop);
    process.kill(process.pid, signal);
  }
}

const stop = () => finish();
for (const signal of ['SIGINT', 'SIGHUP', 'SIGTERM']) process.on(signal, stop);
// A killed caller cannot forward cancellation.
setInterval(() => {
  if (process.ppid !== Number(owner)) stop();
}, 500).unref();

check.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
check.once('exit', finish);

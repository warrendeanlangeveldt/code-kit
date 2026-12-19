// Private POSIX child of runCommand. Stay in the caller's foreground group
// for interrupts. Only the check and its descendants get a new group.
import { spawn } from 'node:child_process';

const [, , owner, command] = process.argv;
if (process.ppid !== Number(owner) || command === undefined) process.exit(1);
const check = spawn(command, { shell: true, detached: true, stdio: 'inherit' });
let stopping = false;

function signalGroup(signal) {
  if (!(check.pid > 1)) return false;
  try {
    process.kill(-check.pid, signal);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

function stop() {
  if (stopping) return;
  stopping = true;
  process.exitCode = 1;
  if (!signalGroup('SIGTERM')) return;
  // A shell can exit before its children. Give the entire group one
  // second for teardown, then stop remaining workers before returning.
  const deadline = performance.now() + 1000;
  const timer = setInterval(() => {
    if (performance.now() >= deadline) {
      signalGroup('SIGKILL');
      clearInterval(timer);
    } else if (!signalGroup(0)) clearInterval(timer);
  }, 25);
}

for (const signal of ['SIGINT', 'SIGHUP', 'SIGTERM']) process.on(signal, stop);
// A killed caller cannot forward cancellation.
setInterval(() => {
  if (process.ppid !== Number(owner)) stop();
}, 500).unref();

check.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
check.on('exit', (code, signal) => {
  if (stopping) return;
  if (signal) {
    process.off(signal, stop);
    process.kill(process.pid, signal);
  } else process.exitCode = code;
});

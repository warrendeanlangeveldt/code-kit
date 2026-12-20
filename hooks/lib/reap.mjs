// Runs one of the project's commands (argv[2], through the shell) with everything it starts in a
// process group of its own, and ends that group when the command finishes, when whoever ran it stops
// it or gives up on it (a timeout), and when whoever ran it goes away (a hook its tool timed out). A
// check that starts a browser, a server or a watcher leaves none of them running. Started by
// `runTree` in processtree.mjs; it exits as the command did, so its caller reads the command's
// status and signal. With `--size` (argv[3]) the caller gave it a pipe on fd 3, and it writes there
// how long the command's output file (fd 1) was when the command finished, before what the command
// left behind logs its own shutdown.
import { spawn, spawnSync } from 'node:child_process';
import { fstatSync, writeSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

/** How long what the command left behind has, after a SIGTERM, before it is killed. */
const GRACE_MS = 1000;
const windows = process.platform === 'win32';
const tellsSize = process.argv[3] === '--size';
// The detached shell starts a session, and a group, of its own. The caller stays in its foreground
// group, so an interrupt at the terminal still reaches it.
const child = spawn(process.argv[2], { shell: true, stdio: 'inherit', detached: !windows });

/** process.kill: true when sent, false when nothing has that id, null when it isn't ours to signal. */
function send(id, signal = 0) {
  try {
    return process.kill(id, signal);
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code === 'EPERM') return null;
    throw error;
  }
}

/**
 * Whether the command's group is still there and still the command's. The group can outlive the
 * shell, but the shell's id can't be reused while the group exists, so after the shell is reaped a
 * live process with that id would be another job's.
 */
function ownsGroup() {
  const { pid, exitCode, signalCode } = child;
  if (!Number.isInteger(pid) || pid <= 1 || !send(-pid)) return false;
  return (exitCode === null && signalCode === null) || send(pid) === false;
}

/** Ends the group, politely first. On Windows, where there are no groups, the tree under the command. */
async function endGroup() {
  if (windows) {
    if (child.pid)
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  if (!ownsGroup() || !send(-child.pid, 'SIGTERM')) return;
  const deadline = performance.now() + GRACE_MS;
  while (ownsGroup()) {
    if (performance.now() >= deadline) {
      send(-child.pid, 'SIGKILL');
      return;
    }
    await delay(25);
  }
}

/** Ends this process the way `signal` would, once its handler is gone. */
function raise(signal) {
  process.removeAllListeners(signal);
  process.kill(process.pid, signal);
}

let ending = false;
/** Whoever ran the command stopped it or gave up on it: the group goes, then this process as asked. */
async function stop(signal) {
  if (ending) return;
  ending = true;
  await endGroup();
  raise(signal);
}
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => stop(signal));

// Whoever ran the command went away without stopping it: nobody waits for what it makes.
const parent = process.ppid;
setInterval(() => {
  if (process.ppid !== parent) stop('SIGTERM');
}, 500).unref();

child.on('error', (error) => {
  console.error(error.message);
  process.exit(127);
});
child.once('exit', async (code, signal) => {
  if (ending) return;
  ending = true;
  if (tellsSize)
    try {
      writeSync(3, String(fstatSync(1).size));
    } catch (error) {
      // The caller timed out or went away as the command finished.
      if (error.code !== 'EPIPE' && error.code !== 'ECONNRESET') throw error;
    }
  // The command is done; whatever it left in its group (a background server, a browser) goes too,
  // before its result is given, even when it succeeded.
  await endGroup();
  if (signal) raise(signal);
  else process.exit(code ?? 1);
});

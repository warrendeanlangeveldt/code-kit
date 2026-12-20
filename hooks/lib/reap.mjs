// Runs one of the project's commands (argv[2], through the shell) with everything it starts in a
// process group of its own, and ends that group when the command finishes, when whoever ran it stops
// it or gives up on it (a timeout), and when whoever ran it goes away (a hook its tool timed out). A
// check that starts a browser, a server or a watcher leaves none of them running. Started by
// `runTree` in processtree.mjs; it exits as the command did, so its caller reads the command's
// status and signal.
import { spawn, spawnSync } from 'node:child_process';

const GRACE_MS = 2000;
const windows = process.platform === 'win32';
const child = spawn(process.argv[2], { shell: true, stdio: 'inherit', detached: !windows });

/** Signals the whole group. On Windows, where there are no groups, the tree under the command. */
function signalGroup(signal) {
  if (!child.pid) return;
  try {
    if (windows)
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-child.pid, signal);
  } catch {
    // Nothing left in the group.
  }
}

let stopping = null;
/** Ends the group, politely first, then the way the caller asked to end this process. */
function stop(signal) {
  if (stopping) return;
  stopping = signal;
  signalGroup('SIGTERM');
  setTimeout(() => {
    signalGroup('SIGKILL');
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
  }, GRACE_MS);
}
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => stop(signal));

// Whoever ran the command went away without stopping it: nobody waits for what it makes.
const parent = process.ppid;
setInterval(() => {
  if (process.ppid !== parent) stop('SIGTERM');
}, 1000).unref();

child.on('error', () => process.exit(127));
child.on('exit', (code, signal) => {
  // The command is done; whatever it left in its group (a background server, a browser) goes too.
  signalGroup('SIGKILL');
  if (stopping) return;
  if (signal) {
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
  } else process.exit(code ?? 1);
});

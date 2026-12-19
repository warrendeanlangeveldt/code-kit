// The computer's health (docs/specs/39-the-computers-health.md, HLTH-1 to HLTH-6): its load, memory
// pressure and swap, whether it's under strain, where the load comes from, and code-kit's own leftovers.
// Every lane brings its own browsers, dev servers and test runs, so code-kit starts no new lane while the
// computer is under strain, and says why. Reading is cheap enough for every prompt: the load is free, and
// swap and memory pressure are sampled at most once a minute, into one file every project shares.
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { cpus, freemem, loadavg, platform, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';

const MIB = 1024 * 1024;
/** HLTH-2: what counts as strain. */
export const STRAIN = {
  // load a core, over the last minute and the last five alike: a moment's spike isn't strain
  loadPerCore: 1.5,
  // swap that grew this much within `swapWindowMs`: the computer is short of memory now, not before
  swapGrowth: 512 * MIB,
  swapWindowMs: 10 * 60_000,
};
const SAMPLE_MS = 60_000;
const HISTORY_MS = 15 * 60_000;
/** HLTH-5: code-kit's own temporary folders, removed by --clean once a day old. */
export const TEMP_PREFIXES = [
  'code-kit-check-',
  'code-kit-moves-',
  'code-kit-carry-',
  'code-kit-seed-',
  'code-kit-merge-',
  'code-kit-story-',
  'code-kit-rules-',
];
const TEMP_AGE_MS = 24 * 60 * 60_000;
const LEFTOVER_AGE_S = 24 * 60 * 60;

const uid = () => (typeof process.getuid === 'function' ? process.getuid() : 'user');
/** Where the samples are kept: one file for every project on the computer. */
export const healthFile = () => join(tmpdir(), `code-kit-health-${uid()}.json`);

function run(cmd, args, timeout = 2000) {
  // ps -ww prints more than spawnSync's 1 MB by default on a busy computer
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout, maxBuffer: 64 * MIB });
  return r.status === 0 ? r.stdout : null;
}

const PRESSURE = { 1: 'normal', 2: 'warn', 4: 'critical' };
/** Swap { total, used } in bytes, and memory pressure, from the operating system; null where it can't say. */
export function sampleSystem() {
  if (platform() === 'darwin') {
    const swap = (run('sysctl', ['-n', 'vm.swapusage']) ?? '').match(
      /total = ([\d.]+)M\s+used = ([\d.]+)M/,
    );
    const level = Number(run('sysctl', ['-n', 'kern.memorystatus_vm_pressure_level']));
    return {
      swap: swap ? { total: Number(swap[1]) * MIB, used: Number(swap[2]) * MIB } : null,
      pressure: PRESSURE[level] ?? null,
    };
  }
  if (platform() === 'linux') {
    const read = (f) => {
      try {
        return readFileSync(f, 'utf8');
      } catch {
        return '';
      }
    };
    const info = read('/proc/meminfo');
    const kb = (key) =>
      Number(info.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'))?.[1] ?? NaN) * 1024;
    const total = kb('SwapTotal');
    const pressure = read('/proc/pressure/memory');
    const avg = (kind) =>
      Number(pressure.match(new RegExp(`^${kind} avg10=[\\d.]+ avg60=([\\d.]+)`, 'm'))?.[1] ?? NaN);
    return {
      swap: Number.isFinite(total) ? { total, used: total - kb('SwapFree') } : null,
      pressure: !pressure
        ? null
        : avg('full') >= 10
          ? 'critical'
          : avg('some') >= 20
            ? 'warn'
            : 'normal',
    };
  }
  return { swap: null, pressure: null };
}

/**
 * HLTH-2, pure: whether the computer is under strain, and each reason in words. `samples` are the
 * swap readings, oldest first, { at, swapUsed }.
 */
export function strainOf({ cores, load, pressure, samples = [], now = Date.now() }) {
  const reasons = [];
  const limit = STRAIN.loadPerCore * cores;
  if (load[0] >= limit && load[1] >= limit)
    reasons.push({
      kind: 'load',
      text: `load ${load[0].toFixed(1)} on ${cores} cores (${(load[0] / cores).toFixed(1)} a core)`,
    });
  if (pressure === 'warn' || pressure === 'critical')
    reasons.push({ kind: 'pressure', text: `memory pressure ${pressure}` });
  const recent = samples.filter((s) => now - s.at <= STRAIN.swapWindowMs && s.swapUsed != null);
  const growth = recent.length > 1 ? recent.at(-1).swapUsed - recent[0].swapUsed : 0;
  if (growth >= STRAIN.swapGrowth)
    reasons.push({
      kind: 'swap',
      text: `swap up ${gb(growth)} in ${Math.round((recent.at(-1).at - recent[0].at) / 60_000)} minutes`,
    });
  return { strained: reasons.length > 0, reasons, swapGrowth: growth };
}

/** Bytes in GB, to one place. */
export const gb = (bytes) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * HLTH-1: the computer's health now. `CODE_KIT_HEALTH` names a file of readings to use instead of this
 * computer's, as they are, never sampled or written: the tests' calm or strained computer.
 */
export function readHealth({ now = Date.now(), file = healthFile(), sample = sampleSystem } = {}) {
  const fixed = process.env.CODE_KIT_HEALTH;
  if (fixed) {
    const r = readJson(fixed) ?? {};
    const reading = {
      cores: r.cores ?? 8,
      load: r.load ?? [0, 0, 0],
      memory: r.memory ?? { total: 16 * 1024 ** 3, free: 8 * 1024 ** 3 },
      swap: r.swap ?? null,
      pressure: r.pressure ?? 'normal',
    };
    const samples = (r.samples ?? []).map((s) => ({ ...s, at: now - (s.ago ?? 0) }));
    return { at: now, ...reading, ...strainOf({ ...reading, samples, now }) };
  }
  const kept = readJson(file);
  let samples = Array.isArray(kept?.samples)
    ? kept.samples.filter((s) => now - s.at <= HISTORY_MS)
    : [];
  let last = samples.at(-1);
  if (!last || now - last.at >= SAMPLE_MS || now < last.at) {
    const s = sample();
    last = {
      at: now,
      swapUsed: s.swap?.used ?? null,
      swapTotal: s.swap?.total ?? null,
      pressure: s.pressure,
    };
    samples = [...samples.filter((x) => x.at < now), last];
    try {
      const temp = `${file}.${process.pid}`;
      writeFileSync(temp, JSON.stringify({ samples }));
      renameSync(temp, file);
    } catch {
      // a read-only temporary folder: the next read samples again
    }
  }
  const reading = {
    cores: cpus().length,
    load: loadavg(),
    memory: { total: totalmem(), free: freemem() },
    swap: last.swapTotal != null ? { total: last.swapTotal, used: last.swapUsed } : null,
    pressure: last.pressure ?? null,
  };
  return { at: now, ...reading, ...strainOf({ ...reading, samples, now }) };
}

/** HLTH-2: the strain in a line, or null when there's none. */
export function strainWords(health) {
  return health?.strained ? health.reasons.map((r) => r.text).join(', ') : null;
}

// --- where the load comes from (HLTH-3) and what's left over (HLTH-4) -----------------------------

/** "[[dd-]hh:]mm:ss" from ps, in seconds. */
export function etimeSeconds(etime) {
  const m = String(etime)
    .trim()
    .match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/);
  if (!m) return 0;
  return ((Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0)) * 60 + Number(m[3])) * 60 + Number(m[4]);
}

/** Every process: { pid, ppid, cpu, memory (bytes), age (seconds), command }; [] where ps can't say. */
export function listProcesses() {
  if (platform() === 'win32') return [];
  const out = run('ps', ['-axww', '-o', 'pid=,ppid=,pcpu=,rss=,etime=,command='], 10_000);
  if (!out) return [];
  return out
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(.*)$/))
    .filter(Boolean)
    .map((m) => ({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      cpu: Number(m[3]),
      memory: Number(m[4]) * 1024,
      age: etimeSeconds(m[5]),
      command: m[6],
    }));
}

const SESSION = /(?:^|\/)(?:claude|codex)(?:\s|$)/;
const CODE_KIT = /code-kit[^\s]*\/(?:hooks|bin)\/[^\s]+\.mjs/;
const BROWSER = /Chrom(?:e|ium)|chrome-headless|headless_shell|firefox|WebKit|playwright/i;
const HUB_DAEMON = /(\S+\/hooks\/lib\/adapters\/hub\/client\.mjs)\s.*\bdaemon\b/;
const INTERPRETER =
  /^(?:\S*\/)?(?:node|python[\d.]*|bun|deno|ruby|java|uv)(?:\s|$)|node_modules\/\.bin\//;
const SYSTEM = /^\/(?:System|Applications|Library|usr\/(?:s?bin|libexec))\//;

/** HLTH-3, pure: each process's group: a session, its helpers, code-kit, browsers or the rest. */
export function groupProcesses(processes, self = process.pid) {
  const byPid = new Map(processes.map((p) => [p.pid, p]));
  const underSession = (p) => {
    for (let q = byPid.get(p.ppid), hops = 0; q && hops < 50; q = byPid.get(q.ppid), hops++)
      if (SESSION.test(q.command)) return true;
    return false;
  };
  const groupOf = (p) =>
    SESSION.test(p.command)
      ? 'sessions'
      : CODE_KIT.test(p.command)
        ? 'code-kit'
        : BROWSER.test(p.command)
          ? 'browsers'
          : underSession(p)
            ? 'helpers'
            : 'other';
  const groups = {};
  for (const p of processes) {
    if (p.pid === self) continue;
    const g = (groups[groupOf(p)] ??= { count: 0, cpu: 0, memory: 0 });
    g.count++;
    g.cpu += p.cpu;
    g.memory += p.memory;
  }
  return groups;
}

const argOf = (command, flag) => command.match(new RegExp(`${flag}\\s+(\\S+)`))?.[1] ?? null;
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/**
 * HLTH-4, pure but for the files and processes it asks after: code-kit's own leftovers, which --clean
 * ends: a hub link whose project, code or watched session is gone. And what something else left: an
 * interpreter whose starter is gone, running a day or more, for the person to judge.
 */
export function leftovers(processes, { exists = existsSync, isAlive = alive } = {}) {
  const ours = [];
  const theirs = [];
  for (const p of processes) {
    const hub = p.command.match(HUB_DAEMON);
    if (hub) {
      const root = argOf(p.command, '--root');
      const watch = Number(argOf(p.command, '--watch')) || null;
      const why = !exists(hub[1])
        ? 'its code is gone'
        : root && !exists(root)
          ? 'its project is gone'
          : watch && !isAlive(watch)
            ? 'the session it served ended'
            : null;
      if (why) ours.push({ ...p, kind: 'hub link', why });
      continue;
    }
    if (p.ppid !== 1 || p.age < LEFTOVER_AGE_S || CODE_KIT.test(p.command)) continue;
    if (INTERPRETER.test(p.command) && !SYSTEM.test(p.command)) theirs.push(p);
  }
  return { ours, theirs };
}

/** HLTH-5: code-kit's own temporary folders a day old or more. */
export function oldTempFolders({ dir = tmpdir(), now = Date.now() } = {}) {
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((n) => TEMP_PREFIXES.some((p) => n.startsWith(p)))
    .map((n) => join(dir, n))
    .filter((path) => {
      try {
        return now - statSync(path).mtimeMs >= TEMP_AGE_MS;
      } catch {
        return false;
      }
    });
}

/** HLTH-5: end code-kit's own leftovers and remove its old temporary folders; what was done. */
export function clean({ processes = listProcesses(), dir = tmpdir(), now = Date.now() } = {}) {
  const ended = [];
  for (const p of leftovers(processes).ours) {
    try {
      process.kill(p.pid, 'SIGTERM');
      ended.push(p);
    } catch {
      // already gone
    }
  }
  const removed = [];
  for (const path of oldTempFolders({ dir, now })) {
    try {
      rmSync(path, { recursive: true, force: true });
      removed.push(path);
    } catch {
      // still in use: the next clean tries again
    }
  }
  return { ended, removed };
}

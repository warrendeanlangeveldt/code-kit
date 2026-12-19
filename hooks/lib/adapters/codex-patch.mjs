// Parse the patch as a batch. No paths are read until the ownership guard has accepted them.
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';

export function patchFiles(command, cwd) {
  if (typeof command !== 'string' || command.includes('\0')) throw Error('Expected patch text.');
  const lines = command.trim().split(/\r?\n/);
  if (lines.shift() !== '*** Begin Patch' || lines.pop() !== '*** End Patch')
    throw Error('Expected a complete patch.');
  const changes = [];
  const seen = new Set();
  function file(name) {
    if (!name || name !== name.trim() || /[\r\n\\]/.test(name) || name.split('/').includes('..'))
      throw Error('Use a direct file path in the worktree.');
    const path = resolve(cwd, name);
    if (seen.has(path)) throw Error('Combine repeated edits to ' + name + ' in one file section.');
    seen.add(path);
    return path;
  }
  let pos = 0;
  while (pos < lines.length) {
    const header = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(lines[pos++]);
    if (!header) throw Error('Expected an Add, Update or Delete file section.');
    const path = file(header[2]);
    if (header[1] === 'Delete') {
      changes.push({ path, remove: true });
      continue;
    }
    if (header[1] === 'Add') {
      const text = [];
      while (lines[pos]?.startsWith('+')) text.push(lines[pos++].slice(1));
      changes.push({ path, content: text.length ? text.join('\n') + '\n' : '' });
      continue;
    }
    let to = path;
    if (lines[pos]?.startsWith('*** Move to: ')) {
      to = file(lines[pos++].slice('*** Move to: '.length));
      changes.push({ path, remove: true });
    }
    const hunks = [];
    while (pos < lines.length && !lines[pos].startsWith('*** ')) {
      let anchor = null;
      if (/^@@(?: |$)/.test(lines[pos])) anchor = lines[pos++].slice(3) || null;
      else if (hunks.length) throw Error('Expected a patch hunk.');
      const old = [],
        next = [];
      let end = false;
      while (pos < lines.length) {
        const line = lines[pos];
        if (line === '*** End of File') {
          end = true;
          pos++;
          break;
        }
        if (line.startsWith('*** ') || line.startsWith('@@')) break;
        if (line && ![' ', '+', '-'].includes(line[0])) throw Error('Cannot read a patch line.');
        if (line[0] !== '+') old.push(line.slice(1));
        if (line[0] !== '-') next.push(line.slice(1));
        pos++;
      }
      if (!old.length && !next.length) throw Error('Expected patch lines.');
      hunks.push({ anchor, old, next, end });
    }
    if (!hunks.length) throw Error('Expected a change for ' + path + '.');
    changes.push({ path: to, source: path, hunks });
  }
  if (!changes.length) throw Error('Expected at least one file.');
  return changes;
}

const normal = (s) =>
  s
    .trim()
    .replace(/[‐‑‒–—―−]/g, '-')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, ' ');
function locate(lines, from, pattern, end) {
  const last = lines.length - pattern.length;
  for (const key of [(s) => s, (s) => s.trimEnd(), (s) => s.trim(), normal]) {
    for (let i = end ? Math.max(last, from) : from; i <= last; i++)
      if (pattern.every((s, j) => key(s) === key(lines[i + j]))) return i;
  }
  return -1;
}

// Keep unchanged lines verbatim. An edit we cannot project must be retried with fresh context.
export function preview(change, before) {
  if (change.remove) return null;
  if (change.content !== undefined) return change.content;
  const source = change.source === change.path ? before : readFileSync(change.source, 'utf8');
  if (source === null) throw Error('Read the source file before updating it.');
  const lines = source.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  let cursor = 0,
    search = 0;
  const out = [];
  for (const hunk of change.hunks) {
    if (hunk.anchor) {
      const where = locate(lines, search, [hunk.anchor], false);
      if (where < 0) throw Error('Cannot find the patch anchor. Read the file again.');
      search = where + 1;
    }
    let { old, next } = hunk;
    let index = old.length ? locate(lines, search, old, hunk.end) : lines.length;
    if (index < 0 && old.at(-1) === '') {
      old = old.slice(0, -1);
      if (next.at(-1) === '') next = next.slice(0, -1);
      index = locate(lines, search, old, hunk.end);
    }
    if (index < cursor)
      throw Error('Cannot match the patch. Read the file and retry with current context.');
    out.push(...lines.slice(cursor, index), ...next);
    cursor = search = index + old.length;
  }
  return out.concat(lines.slice(cursor)).join('\n') + '\n';
}

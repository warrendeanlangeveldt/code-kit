// One catalogue: the plugin's own skills. The other adapters translate the
// mechanics of invoking a tool, while the project policies stay in the source.
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { toolOf, processTool } from './adapters/agents.mjs';
const base = fileURLToPath(new URL('../../', import.meta.url));
const folder = join(base, 'skills');
export function skillNames() {
  return readdirSync(folder, { withFileTypes: true })
    .filter(
      (d) =>
        d.isDirectory() &&
        /^[a-z][a-z-]+$/.test(d.name) &&
        lstatSync(join(folder, d.name, 'SKILL.md'), { throwIfNoEntry: false })?.isFile(),
    )
    .map((d) => d.name)
    .sort();
}
export function skillResource(name) {
  const allowed = [
    'README.md',
    '.claude-plugin/plugin.json',
    ...readdirSync(join(base, 'templates'), { withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => 'templates/' + d.name),
  ];
  if (!allowed.includes(name))
    throw Error('Choose a packaged template, the README or the plugin manifest.');
  return readFileSync(join(base, name), 'utf8');
}
export function skillText(name, tool = processTool.capabilities.name) {
  const adapter = toolOf(tool);
  if (!adapter || !skillNames().includes(name))
    throw Error('Unknown skill or tool. Use code-kit skill and code-kit adapters agents.');
  const original = readFileSync(join(folder, name, 'SKILL.md'), 'utf8').replaceAll('\r\n', '\n');
  if (!adapter.renderSkill) return original;
  const match = original.match(/^---\nname: ([\w-]+)\ndescription: ([^\n]+)\n---\n([\s\S]+)$/);
  if (!match || match[1] !== name)
    throw Error('Check the skill header in skills/' + name + '/SKILL.md.');
  return adapter.renderSkill(name, match[2], match[3].trim());
}
const checksum = (text) =>
  createHash('sha256').update(text.replaceAll('\r\n', '\n').trimEnd()).digest('hex');
export function skillStates(root, version) {
  return skillNames().map((name) => {
    const file = processTool.skillFile(name);
    let path = root;
    for (const part of file.split('/')) {
      path = join(path, part);
      if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink())
        throw Error('Remove the link at ' + path + ' before refreshing skills.');
    }
    const body = skillText(name);
    const next =
      body.trimEnd() + '\n\n<!-- code-kit:skill v' + version + ' ' + checksum(body) + ' -->\n';
    const info = { file, kind: 'skill', version: null, block: body };
    if (!lstatSync(path, { throwIfNoEntry: false })) return { ...info, state: 'missing', next };
    const text = readFileSync(path, 'utf8');
    const stamp = text.match(/\n<!-- code-kit:skill v(\d+) ([a-f0-9]{64}) -->\s*$/);
    if (!stamp || checksum(text.slice(0, stamp.index)) !== stamp[2])
      throw Error(
        'Project content in ' +
          file +
          ' would be overwritten. Preserve it under a separate skill name before refreshing.',
      );
    const seen = Number(stamp[1]);
    const state =
      seen > version
        ? 'ahead'
        : seen === version && stamp[2] === checksum(body)
          ? 'current'
          : 'stale';
    return { ...info, version: seen, state, next: state === 'stale' ? next : null };
  });
}

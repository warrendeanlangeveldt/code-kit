#!/usr/bin/env node
// PreToolUse (Edit|MultiEdit|Write|NotebookEdit): who may write where, secret files, approvals,
// spec-check before lane work, approved designs before screens (lib/rules.mjs), and the layer rules for
// the file as it would be after the edit, so a layer is never broken on disk even for a moment.
import { record } from './lib/record.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadBaseline, newProblems } from './lib/baseline.mjs';
import { CONFIG_FILE } from './lib/config.mjs';
import { brokenLayerRule, layerProblems, targetOf } from './lib/layers.mjs';
import { recordRefusedImport } from './lib/promote.mjs';
import { noteFor } from './lib/standards.mjs';
import { toolOf } from './lib/adapters/agents.mjs';
import { block, start } from './lib/hook.mjs';
import { teamOf, teamProvider, teamRefusal, whoami } from './lib/team.mjs';
import { sessionWriteProblem, streamWriteProblem } from './lib/sessions.mjs';
import { spawnSync } from 'node:child_process';
import {
  actorFor,
  projectWorktrees,
  relativeTo,
  worktreeRoot,
  sharedListProblem,
  subagentOf,
  writeProblem,
} from './lib/rules.mjs';

const { input, project, config, error } = start({
  hint: process.argv[2] === 'other' ? undefined : 'Edit',
});
if (process.argv[2] === 'other' && input.call.kind !== 'other') process.exit(0);
for (const target of input.call.paths) {
  const found = worktreeRoot(target);
  const root = found && projectWorktrees(project).includes(found) ? found : project;
  const rel = relativeTo(root, target);

  if (error) {
    // The rules can't be read, so nothing is allowed except the lead repairing them.
    if (rel === CONFIG_FILE && !subagentOf(input) && input.call.paths.length === 1) process.exit(0);
    block(
      `Blocked: ${error}\nThe lead fixes ${CONFIG_FILE} first; nothing else can be written until it is valid.`,
    );
  }

  const problem = writeProblem(actorFor(input, root, config), rel, root, config);
  if (problem) block(`Blocked: ${problem}`);

  // STRM-4: a stream's lead writes its own stream's plan and specs, not another stream's.
  const streamed = streamWriteProblem(
    project,
    config,
    actorFor(input, root, config),
    rel,
    input.session,
  );
  if (streamed) block(`Blocked: ${streamed}`);

  // SESS-4, SESS-5: another session's task leases the path, or a working session writes where it shouldn't.
  const shared = sessionWriteProblem({
    project,
    root,
    rel,
    actor: actorFor(input, root, config),
    session: input.session ?? null,
  });
  if (shared) block(`Blocked: ${shared}`);

  // TEAM-1, TEAM-4: in a team, the tech lead's paths, other people's lanes, claims and leases.
  const team = teamOf(config);
  if (team) {
    const branch = spawnSync('git', ['-C', root, 'symbolic-ref', '--short', '-q', 'HEAD'], {
      encoding: 'utf8',
    }).stdout?.trim();
    const refusal = teamRefusal({
      actor: actorFor(input, root, config),
      rel,
      branch,
      config,
      me: whoami(project),
      state: teamProvider(project, team).state(),
    });
    if (refusal) block(`Blocked: ${refusal}`);
  }

  /** The file's text after this call, when the call carries enough to know it. */
  function textAfter(before) {
    const ti = input.call;
    if (ti.changes) {
      const change = ti.changes.find((c) => c.path === target);
      try {
        return toolOf(input.tool).preview(change, before);
      } catch (e) {
        block('Blocked: ' + e.message);
      }
    }
    const apply = (text, edits) =>
      edits.reduce((t, e) => {
        if (!e.from) return t;
        return e.all ? t.split(e.from).join(e.to ?? '') : t.replace(e.from, () => e.to ?? '');
      }, text);
    if (typeof ti.content === 'string') return ti.content;
    if (before === null || !ti.edits.length) return null;
    return apply(before, ti.edits);
  }

  // Only what this edit introduces is refused: a file that already breaks a rule (the baseline, or older
  // code) can still be edited, as long as the edit adds no new violation.
  const file = join(root, rel);
  const before = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const after = textAfter(before);
  // STRM-6: a shared list takes additions from any lane; what's already there is its owner's.
  const listed = sharedListProblem(actorFor(input, root, config), rel, before, after, config);
  if (listed) block(`Blocked: ${listed}`);
  if (after !== null) {
    const existing = new Set(before === null ? [] : layerProblems(rel, before, config, { root }));
    const added = newProblems(
      rel,
      layerProblems(rel, after, config, { root }),
      loadBaseline(project),
    ).filter((p) => !existing.has(p));
    // PROM-1, signal 2: an import of another stream's module asks for a capability core could own.
    for (const p of added) {
      const m = p.match(
        /^(\S+) \([^()]+\) imports (\S+) \([^()]+\); \S+ is the \S+ stream's module/,
      );
      if (m) {
        const target = targetOf(m[2], rel, config.importAliases);
        if (target) recordRefusedImport(project, config, { file: rel, target, spec: m[2] });
      }
    }
    if (added.length)
      block(
        `Blocked: this edit would break the layer rules (${record(root).config} › layers):\n  ${added.join('\n  ')}\nDepend only on the layers listed, or ask the lead to change the rule.${noteFor(root, config, added.map(brokenLayerRule))}`,
      );
  }
}

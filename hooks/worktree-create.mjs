#!/usr/bin/env node
// WorktreeCreate (LEAN-10): the worktree Claude Code makes for an agent started with isolation, or for a
// worktree session. A lane agent gets its lane's worktree, reused with its installs (lib/lanetrees.mjs);
// everything else gets the worktree Claude Code would have made. The path goes on stdout, nothing else.
import { hookAct, answer } from './lib/hook.mjs';

import { loadConfig } from './lib/config.mjs';
import { laneTree, mainCheckout, plainTree, takeNextLane } from './lib/lanetrees.mjs';

const input = hookAct('worktree');
const main = mainCheckout(input.cwd || process.cwd());
if (!main) {
  answer('failure', 'code-kit: not in a git repository, so no worktree was made.');
}
const name = String(input.name || `worktree-${Date.now()}`).replace(/[^\w./-]+/g, '-');
let dir = null;
try {
  const { config } = loadConfig(main);
  const next = config ? takeNextLane(main) : null;
  if (next?.lane && config.lanes[next.lane]) dir = laneTree(main, next.lane, config);
} catch {
  // the lane's worktree couldn't be readied: a plain one
}
dir ??= plainTree(main, name);
if (!dir) {
  answer('failure', `code-kit: git couldn't make the worktree ${name}.`);
}
answer('worktree', dir);

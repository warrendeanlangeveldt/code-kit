#!/usr/bin/env node
// SubagentStop (LEAN-10): with code-kit making the worktrees (worktree-create.mjs), Claude Code no longer
// takes away an agent's worktree when it changed nothing, nor its branch. This does, as Claude Code would:
// the plain worktree made for the agent that's stopping, where it holds no change and no commit of its
// own. A lane's worktree is never taken: its next story reuses it.
import { hookAct, answer } from './lib/hook.mjs';
import { agentTrees } from './lib/record.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from './lib/config.mjs';
import { laneTreePath, mainCheckout } from './lib/lanetrees.mjs';

const input = hookAct('agent-stop');
if (!input.agent?.id) process.exit(0);
const main = mainCheckout(input.cwd || process.cwd());
if (!main) process.exit(0);
const name = `agent-${input.agent?.id}`;
const dir = join(main, agentTrees, name);
if (!existsSync(dir)) process.exit(0);
const { config } = loadConfig(main);
const lanes = Object.keys(config?.lanes ?? {});
if (lanes.some((l) => laneTreePath(main, l) === dir)) process.exit(0);
const git = (...args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
const branch = `worktree-${name}`;
if (git('branch', '--show-current').stdout.trim() !== branch) process.exit(0);
const status = git('status', '--porcelain');
if (status.status !== 0 || status.stdout.trim()) process.exit(0);
// Commits only this branch has: none, or it's work that stays.
const own = git(
  'rev-list',
  '--count',
  branch,
  '--not',
  `--exclude=${branch}`,
  '--branches',
  '--remotes',
);
if (own.status !== 0 || Number(own.stdout.trim()) !== 0) process.exit(0);
spawnSync('git', ['-C', main, 'worktree', 'remove', dir], { encoding: 'utf8' });
spawnSync('git', ['-C', main, 'branch', '-D', branch], { encoding: 'utf8' });

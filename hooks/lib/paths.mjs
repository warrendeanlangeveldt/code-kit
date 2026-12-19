// The record's paths (spec 36, DIR-2): every file and folder code-kit keeps in a project is named
// here, and nothing else in hooks/ or bin/ spells one. Each is relative to the project's checkout,
// in posix form; state, approvals and lanes' worktrees are always the main checkout's.
//
// No imports: the mod loads this file, and a hooks module may import nothing but its own files.

const OLD = Object.freeze({
  /** The folder the record is in. */
  dir: '.claude',
  /** The config (committed). */
  config: '.claude/code-kit.json',
  /** Init's draft of the config (not committed). */
  draft: '.claude/code-kit.draft.json',
  /** The breaches existing code had when adopted (committed). */
  baseline: '.claude/code-kit.baseline.json',
  /** The approval log (committed, merged as a union). */
  approvalLog: '.claude/approval-log.jsonl',
  /** The approvals in force (not committed). */
  approvals: '.claude/approvals',
  /** Everything code-kit keeps about what's happening now (not committed). */
  state: '.claude/state',
  /** Lanes' worktrees, as `lane-<lane>` (not committed). */
  worktrees: '.claude/worktrees',
});

const NEW = Object.freeze({
  dir: '.code-kit',
  config: '.code-kit/config.json',
  draft: '.code-kit/config.draft.json',
  baseline: '.code-kit/baseline.json',
  approvalLog: '.code-kit/approval-log.jsonl',
  approvals: '.code-kit/approvals',
  state: '.code-kit/state',
  worktrees: '.code-kit/worktrees',
  ignore: '.code-kit/.gitignore',
  attributes: '.code-kit/.gitattributes',
});

export const LAYOUTS = Object.freeze({ old: OLD, new: NEW });
export const agentTrees = OLD.worktrees;
// A person working as a lane marks their checkout with this file.
export const LANE_FILE = '.lane';
export const journalFile = NEW.state + '/migration.json';
export const managed = Object.freeze({
  [NEW.ignore]: 'state/\napprovals/\nworktrees/\nconfig.draft.json\n',
  [NEW.attributes]: 'approval-log.jsonl merge=union\n',
});
export const legacyLines = {
  '.gitignore': [OLD.state + '/', OLD.approvals + '/', OLD.draft],
  '.gitattributes': [OLD.approvalLog + ' merge=union'],
};

/** A path as a regular expression's source, to match it inside a shell command or a message. */
export const pathPattern = (path) => path.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** A branch's name as a file's: what a spec-check report or a lane's report is kept under. */
export const branchFileName = (branch) => `${branch.replace(/[^\w.-]+/g, '_')}.md`;

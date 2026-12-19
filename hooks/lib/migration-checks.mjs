// MIG-10. Inspect committed inputs, never run a project's scripts during preview.
import { parseYaml } from './ci.mjs';
import { matchesAny } from './glob.mjs';
import { instructionsState } from './instructions.mjs';
import { LAYOUTS, pathPattern } from './paths.mjs';

const { old, new: current } = LAYOUTS;
const moved = Object.keys(old).filter((key) => key !== 'dir');
const structure = /(?:^|\/)(?:structure|placement)\.(?:ya?ml|json)$/i;
const executable =
  /(?:^|\/)(?:makefile|dockerfile|jenkinsfile)$|\.(?:[cm]?[jt]sx?|py|rb|pl|go|rs|java|kt|swift|cs|php|sh|bash|zsh|ps1|ya?ml|toml|json)$/i;

// Strip comments without treating a slash or hash inside a quoted path as a comment.
// Recognise both literal paths and components passed to join() or Python's / operator.
function source(text) {
  return text
    .replace(
      /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`[^`\n]*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*|#[^\n]*/g,
      (token) => (/^[/#]/.test(token) ? token.replace(/[^\n]/g, ' ') : token),
    )
    .replace(/\\{1,2}/g, '/');
}

const reference = (path) => {
  const parts = path.split('/').map(pathPattern);
  const separator = '(?:/|["\'`]\\s*[,/+]\\s*["\'`])';
  return new RegExp('(?<![\\w.-])' + parts.join(separator) + '(?![\\w.-])', 'g');
};

function references(file, text, findings, check) {
  const code = source(text);
  for (const key of moved) {
    const matches = [...code.matchAll(reference(old[key]))];
    if (!matches.length || reference(current[key]).test(code)) continue;
    // Bare directory prefixes often describe historical exclusions. Prefer a
    // concrete read or write if the same file contains both forms.
    const directory = ['state', 'approvals', 'worktrees'].includes(key);
    const tail = (m) => code.slice(m.index + m[0].length);
    const literal = matches.find((m) => !directory || /^\/[\w.-]/.test(tail(m)));
    const first = literal ?? matches[0];
    const line = code.slice(0, first.index).split('\n').length;
    const evidence = key === 'state' && /^\/(?:reports\/)?evidence\//.test(tail(first));
    const action =
      evidence && !check
        ? 'For a tracked evidence test, use code-kit migrate --paused --with ' + file + '.'
        : 'Support ' + current[key] + ' before moving the record.';
    const location = check ? ' (check "' + check + '")' : ' (line ' + line + ')';
    findings.push({
      kind: 'legacy-path',
      blocking: Boolean(literal),
      file,
      ...(check ? { check } : { line }),
      from: old[key],
      to: current[key],
      message: file + location + ' refers to ' + old[key] + '. ' + action,
    });
  }
}

function placement(file, text, paths, findings) {
  let rules;
  try {
    rules = file.toLowerCase().endsWith('.json') ? JSON.parse(text) : parseYaml(text);
  } catch {
    findings.push({
      kind: 'placement',
      blocking: false,
      file,
      message: 'Could not read ' + file + '. Check its placement rules before migrating.',
    });
    return;
  }
  const globs = rules?.support;
  if (!Array.isArray(globs) || !globs.every((g) => typeof g === 'string')) return;
  const missing = paths.filter((p) => !matchesAny(p, globs));
  if (missing.length)
    findings.push({
      kind: 'placement',
      blocking: true,
      file,
      paths: missing,
      message:
        'Declare the new paths in the support list of ' +
        file +
        ' before migrating. ' +
        describe(missing),
    });
}

function describe(paths) {
  if (paths.length <= 4) return paths.join(', ') + '.';
  const groups = new Map();
  for (const path of paths) {
    const dir = path.split('/')[0];
    groups.set(dir, (groups.get(dir) ?? 0) + 1);
  }
  return (
    [...groups].map(([dir, n]) => dir + ' (' + n + ')').join(', ') +
    '. See code-kit migrate --json for all paths.'
  );
}

function ignoredFiles(git, paths, findings) {
  if (!paths.length) return;
  // Git handles nested ignores, negations and machine-specific excludes. Tracked
  // files remain tracked even if an ignore rule now matches them.
  const fields = git(['check-ignore', '--verbose', '--stdin', '-z'], {
    input: paths.join('\0') + '\0',
    noMatch: true,
  }).split('\0');
  const groups = new Map();
  for (let i = 0; i + 3 < fields.length; i += 4) {
    const [file, number, pattern, path] = fields.slice(i, i + 4);
    if (pattern.startsWith('!')) continue;
    const id = file + '\0' + number;
    if (!groups.has(id)) groups.set(id, { file, line: Number(number), pattern, paths: [] });
    groups.get(id).paths.push(path);
  }
  for (const group of groups.values())
    findings.push({
      kind: 'ignored',
      blocking: true,
      ...group,
      message:
        group.file +
        ' (line ' +
        group.line +
        ') ignores ' +
        describe(group.paths) +
        ' Review local content and allow these shared files in Git before migrating.',
    });
}

export function migrationChecks(root, job, config, rewritten, readGit) {
  const git = (args, options) => readGit(root, args, options);
  const findings = [];
  const tracked = new Set(
    git(['ls-tree', '-r', '-z', '--name-only', job.head]).split('\0').filter(Boolean),
  );
  // Regular migration installs the second tool on the following init. Include
  // those destinations now without changing what the migration commit owns.
  const targets = new Set(job.files.filter((p) => p.startsWith(current.dir + '/')));
  for (const { file } of instructionsState(root, config, { restore: true, tools: true }))
    targets.add(file);
  const added = [...targets].filter((p) => !tracked.has(p)).sort();
  ignoredFiles(git, added, findings);
  const blob = (file) => git(['show', '--no-textconv', job.head + ':' + file]);
  for (const file of tracked) {
    if (structure.test(file) && !file.startsWith(old.state + '/'))
      placement(file, blob(file), added, findings);
  }

  // One search over the tree keeps large projects cheap. Reading HEAD also
  // prevents a paused checkout's uncommitted fix from masking a broken commit.
  const hits = git(['grep', '--no-textconv', '-IlzF', '-e', old.dir, job.head, '--'], {
    noMatch: true,
  });
  for (const hit of hits.split('\0').filter(Boolean)) {
    const file = hit.slice(job.head.length + 1);
    if (!executable.test(file) || file.startsWith(old.state + '/') || structure.test(file))
      continue;
    const text = rewritten.get(file) ?? blob(file);
    if (file === old.config) {
      // The same config holds ownership and exclusions. Only operational checks
      // read the record, and each trigger must cover the move independently.
      for (const check of JSON.parse(text).checks ?? []) {
        references(file, check.run.join('\n'), findings, check.name);
        const triggers = (path) =>
          matchesAny(path, check.files) && !matchesAny(path, check.exclude);
        if (triggers(old.config) && !triggers(current.config)) {
          findings.push({
            kind: 'legacy-path',
            blocking: true,
            file,
            from: old.config,
            to: current.config,
            check: check.name,
            message:
              'Update the file triggers for "' +
              check.name +
              '" in ' +
              file +
              ' to include ' +
              current.config +
              '.',
          });
        }
      }
    } else references(file, text, findings);
  }
  return findings;
}

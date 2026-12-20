// How code-kit's command line reads its arguments: one reader for the CLI and the hooks alike, so a
// hook that decides whether a call acts as the person (`--via`, `--person`) reads it exactly as the CLI
// will, whatever order or spelling the words come in.

/**
 * The options that take a value, in the order the CLI takes them out. Order matters: an option takes
 * the word after it, whatever that word is, so `--reason --via pane` gives the reason "--via" (taken
 * first) and no --via, while `--why --via pane` gives --via "pane" (taken before --why).
 */
export const OPTIONS = [
  '--tool',
  '--config',
  '--depth',
  '--base',
  '--branch',
  '--reason',
  '--lane',
  '--into',
  '--via',
  '--session',
  '--minutes',
  '--days',
  '--answer',
  '--act',
  '--found',
  '--how',
  '--lease',
  '--intent',
  '--touches',
  '--tech-lead',
  '--stale-days',
  '--intents',
  '--owner',
  '--story',
  '--why',
  '--needs',
  '--what',
  '--with',
  '--until',
  '--expected',
  '--command',
  '--refusal',
  '--rule',
  '--breach',
  '--split',
  '--move',
  '--measured',
  '--lines',
  '--platform',
  '--stage',
  '--provider',
  '--model',
  '--stream',
  '--option',
];

/** The options that may be given more than once: `--with a --with b`. */
export const REPEATED = new Set(['--owner', '--with', '--option']);

/** The words that switch something on, taken out of the command's words. */
export const FLAGS = [
  '--watch',
  '--write',
  '--all',
  '--no-checks',
  '--json',
  '--brief',
  '--delegated',
  '--person',
  '--fresh',
  '--peek',
  '--off',
  '--blocks',
  '--take',
  '--dry-run',
  '--apply',
  '--paused',
  '--for',
  '--discard',
  '--once',
  '--unattended',
  '--detached',
  '--visit',
  '--clean',
];

/**
 * The CLI's arguments read: `{ options, flag, command, rest }`. `options` maps each option given to its
 * value (an array for a repeated one); `flag(name)` says whether a word is given before `--`; `command`
 * and `rest` are the words left. `--` ends the options: what follows it is text, however it's spelled.
 * A value can also be given as `--name=value`. `strays` are the words before `--` that look like an
 * option code-kit doesn't know, so a command can refuse them instead of reading them as text.
 */
export function readArgs(argv) {
  const endOfOptions = argv.indexOf('--');
  const args = endOfOptions < 0 ? [...argv] : argv.slice(0, endOfOptions);
  const afterOptions = endOfOptions < 0 ? [] : argv.slice(endOfOptions + 1);
  const take = (name) => {
    const joined = args.findIndex((a) => a.startsWith(`${name}=`));
    if (joined >= 0) return args.splice(joined, 1)[0].slice(name.length + 1);
    const at = args.indexOf(name);
    return at >= 0 ? args.splice(at, 2)[1] : undefined;
  };
  const options = {};
  for (const name of OPTIONS) {
    if (REPEATED.has(name)) {
      const all = [];
      for (let o = take(name); o !== undefined; o = take(name)) all.push(o);
      if (all.length) options[name] = all;
    } else {
      const value = take(name);
      if (value !== undefined) options[name] = value;
    }
  }
  const [command, ...rest] = [...args.filter((a) => !FLAGS.includes(a)), ...afterOptions];
  const strays = args.filter((a) => /^-./.test(a) && !FLAGS.includes(a));
  return { options, flag: (name) => args.includes(name), command, rest, strays };
}

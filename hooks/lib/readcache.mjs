// One read's memory (docs/specs/34-a-read-for-another-tool.md, READ-3): what a single read of the project
// asks git again and again (the project's worktrees, its main checkout) is asked once while the read
// runs, and forgotten when it ends. Outside a read nothing is kept, so a hook that adds a worktree and
// then lists them sees the new one.
let memory = null;

/** Runs `fn` with a fresh memory unless a nested helper asks to reuse the enclosing read. */
export function withReadMemory(fn, { reuse = false } = {}) {
  if (reuse && memory) return fn();
  const outer = memory;
  memory = new Map();
  try {
    return fn();
  } finally {
    memory = outer;
  }
}

/** `fn()`, asked once per key while a read runs; always asked afresh outside one. */
export function remembered(key, fn) {
  if (!memory) return fn();
  if (!memory.has(key)) memory.set(key, fn());
  return memory.get(key);
}

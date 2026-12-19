// The same assertions serve the normal suite and the project's JSON proof commands.
// Record an ID only at the point where that case has completed.
export function reporter(suite) {
  const json = process.argv.includes('--proof');
  const passed = [];
  return {
    pass(id, description) {
      passed.push(suite + '.' + id);
      if (!json) console.log('ok   ' + description);
    },
    finish() {
      if (json) console.log(JSON.stringify({ passed }));
    },
  };
}

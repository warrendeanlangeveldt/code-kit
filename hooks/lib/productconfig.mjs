// The portable parts of the manifest and proof vocabulary (specs 45 and 46).
export const enforcing = (config) => config?.product?.mode === 'enforce';
// The timing shown to a lane must match the timing used by the finish gate.
export const checkPhase = (config, check) =>
  enforcing(config) ? (check.phase ?? 'immediate') : 'immediate';
export const hasEpicChecks = (config) =>
  config.checks?.some((c) => checkPhase(config, c) === 'epic') ?? false;
export const word = (s) => typeof s === 'string' && s.trim().length > 0;
export const identifier = (s) => word(s) && /^[A-Za-z0-9][\w.:-]*(?:@[1-9]\d*)?$/.test(s);
export const many = (a, test = identifier) =>
  Array.isArray(a) && a.every(test) && new Set(a).size === a.length;
const object = (o) => o && typeof o === 'object' && !Array.isArray(o);
export function validateProduct(config, need) {
  const p = config.product;
  if (p === undefined) return;
  if (!object(p)) return need(false, 'product must be an object');
  need(['preview', 'enforce'].includes(p.mode), 'Choose product.mode preview or enforce.');
  need(
    word(config.docs?.specs) && word(config.docs?.plan),
    'Set docs.specs and docs.plan before adopting a product.',
  );
  need(
    p.map === undefined
      ? many(
          p.sources,
          (s) => word(s) && !s.startsWith('/') && !s.includes('\\') && !s.split('/').includes('..'),
        ) && p.sources.length > 0
      : word(p.map) && p.sources === undefined,
    'Choose product.sources (project-relative files) or one product.map command.',
  );
  const names = new Set();
  const proofs = new Set();
  const unique = (id, set, label) => {
    need(
      identifier(id) && !set.has(id),
      'Use a unique ' + label + ' ID. Check ' + String(id) + '.',
    );
    set.add(id);
  };
  if (p.manual !== undefined) {
    need(object(p.manual), 'product.manual maps proof IDs to the reviewer’s email.');
    for (const [proof, reviewer] of Object.entries(p.manual ?? {})) {
      unique(proof, proofs, 'proof');
      need(word(reviewer) && reviewer.includes('@'), 'Assign ' + proof + ' to a reviewer email.');
    }
  }
  if (p.reviewer !== undefined)
    need(word(p.reviewer) && p.reviewer.includes('@'), 'Set product.reviewer to a reviewer email.');
  for (const email of [...Object.values(p.manual ?? {}), ...(p.reviewer ? [p.reviewer] : [])])
    need(
      word(p.keys?.[email]) && p.keys[email].startsWith('-----BEGIN PUBLIC KEY-----'),
      'Set product.keys for ' + email + ' to an Ed25519 public key in PEM format.',
    );
  for (const check of Array.isArray(config.checks) ? config.checks : []) {
    if (!object(check)) continue;
    const { phase = 'immediate', id, proofs: ids, assertion, fingerprint, fresh } = check;
    need(
      ['immediate', 'epic', 'regression'].includes(phase),
      'Choose an immediate, epic or regression phase for ' + check.name + '.',
    );
    if (phase !== 'immediate' || id !== undefined) unique(id, names, 'check');
    if (phase === 'regression')
      need(
        identifier(assertion) && check.run?.length === 1 && !check.each,
        'Give a regression check one command and an exact assertion ID.',
      );
    if (ids !== undefined) {
      need(
        phase === 'epic' && many(ids) && ids.length && check.run?.length === 1,
        'Bind distinct proof IDs to one epic command in ' + check.name + '.',
      );
      if (Array.isArray(ids)) for (const proof of ids) unique(proof, proofs, 'proof');
    }
    for (const key of ['fingerprint', 'fresh'])
      if (check[key] !== undefined)
        need(
          phase === 'epic' && word(check[key]),
          'Use ' + key + ' on an epic check with a nonempty value.',
        );
    need(!(fresh && fingerprint), 'Choose fingerprint or a fresh reason on ' + check.name + '.');
  }
}

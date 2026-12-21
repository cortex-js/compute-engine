import { policies } from './policies.mjs';

const now = () => globalThis.performance.now();
export function check(ok, label) {
  if (!ok) throw Error(label);
}

export function sample(keys, action, warmups, rounds) {
  const times = Object.fromEntries(keys.map((k) => [k, []]));
  const order = keys.slice();
  for (let r = -warmups; r < rounds; r++) {
    order.push(order.shift());
    for (const k of order) {
      const t = now();
      action(k, r + warmups);
      if (r >= 0) times[k].push(now() - t);
    }
  }
  return Object.fromEntries(
    keys.map((k) => {
      const s = times[k].sort((a, b) => a - b);
      return [
        k,
        [
          s[rounds / 4],
          (s[rounds / 2 - 1] + s[rounds / 2]) / 2,
          s[(3 * rounds) / 4],
        ],
      ];
    })
  );
}

export function compileAll(make, timed) {
  const variants = {},
    stats = {};
  function build(k) {
    globalThis.policy = k;
    const result = make();
    check(result.success, k + ' ' + result.error);
    return result;
  }
  try {
    globalThis.studyChecks = true;
    for (const k of policies) {
      globalThis.motionStats = stats[k] = { moves: 0, roots: 0 };
      variants[k] = build(k);
    }
    globalThis.motionStats = undefined;
    globalThis.studyChecks = false;
    const compileMs = timed ? sample(policies, build, 6, 12) : {};
    return { variants, stats, compileMs };
  } finally {
    globalThis.policy = 'stock';
    globalThis.motionStats = undefined;
    globalThis.studyChecks = false;
  }
}

// Compare and time each distinct source once. Aliases inherit no
// independent samples. Count declared locals, excluding function names.
export function sources(variants) {
  const shape = {},
    unique = {};
  for (const [k, v] of Object.entries(variants)) {
    const text = (v.preamble ?? '') + v.code;
    const prior = Object.keys(unique).find((key) => {
      const u = unique[key];
      return u.code === v.code && u.preamble === v.preamble;
    });
    const bytes = encodeURI(text).replace(/%../g, 'x').length;
    const locals = text.match(/\b(?:let|const|var)\s+[\w$]+/g) ?? [];
    shape[k] = {
      bytes,
      locals: locals.filter((x) => !/^const u\d+_/.test(x)).length,
      alias: prior,
    };
    if (!prior) unique[k] = v;
  }
  return { shape, unique };
}

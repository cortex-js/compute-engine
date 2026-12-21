// A witness-specific cost probe. Pass lazy slots down the observed call
// chain. Each site retains its order and its original control dependence.
import { check } from './measure.mjs';
export function slots(code) {
  let count = 0;
  const s = code
    .replace(/_SYS\.ir\.gammaln\(v\d+\)/g, (call) => {
      const slot = count++;
      return '(memo ? (memo[' + slot + '] ??= ' + call + ') : ' + call + ')';
    })
    .replace(
      /(const u\d+_(?:cdfOf|betaI|gammaP|gammaQcf) = \(|\bu\d+_(?:cdfOf|betaI|gammaP|gammaQcf)\()/g,
      '$1memo, '
    )
    .replace(
      /(const u\d+_quantileOf = \((v\d+), v\d+\) => \{)/,
      '$1\nconst memo = ($2._tag === "tdist" || $2._tag === "fdist" || $2._tag === "chi2") ? [] : null;'
    );
  check(
    count === 5 && s.includes('const memo ='),
    'unexpected quantile source'
  );
  return s;
}

export function quantile(ComputeEngine, executeEpsil, compile, s) {
  const source =
    s.slice(s.indexOf('const eps ='), s.indexOf('// scipy.special.gammainc')) +
    s.slice(s.indexOf('type dist ='), s.indexOf('/// Two-sided'));
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const res = executeEpsil(ce, source);
  check(!res.diagnostics.some((d) => d.severity === 'error'), 'statistics');
  const expr = ce.box([
    'Function',
    ['quantileOf', 'd', 'q'],
    ['Typed', 'd', "'dist'"],
    ['Typed', 'q', "'real'"],
  ]);
  return () => compile(expr, { fallback: false });
}

import { ComputeEngine } from '../../../../src/compute-engine';
import { loadIdentities } from '../../../../src/identities';
import extensions from '../../../../src/compute-engine/fungrim/extensions.json';
import { compileExtensions } from '../../../../scripts/fungrim/compile-extensions';

test('the selected Fungrim entries reproduce the bundled extensions', () => {
  expect(compileExtensions()).toEqual(extensions);
});

test('selection is explicit, topic-scoped and idempotent', () => {
  const ce = new ComputeEngine();
  const options = { topics: ['fibonacci'] };
  loadIdentities(ce, options);
  const select = () =>
    loadIdentities(ce, { ...options, classes: ['representation'] });
  expect(select().loaded).toBe(6);
  expect(select().loaded).toBe(0);
});

test('each extension fires with a renamed index and proven assumptions', () => {
  const ce = new ComputeEngine();
  for (const v of ['n', 'k', 'x', 'a', 'b', 'z']) {
    ce.declare(v, v === 'n' || v === 'k' ? 'integer' : 'real');
    ce.assume(['Greater', v, 0]);
  }
  const report = loadIdentities(ce, { classes: ['representation', 'inequality'] });
  expect(report.loaded).toBe(extensions.length);
  const instantiate = (expr: unknown) =>
    ce.expr(JSON.parse(JSON.stringify(expr, (_, value) => {
      if (value === '_index') return 'j';
      return typeof value === 'string' && value.startsWith('_')
        ? value.slice(1)
        : value;
    })));
  for (const rule of extensions) {
    const lhs = instantiate(rule.match);
    const rhs = instantiate(rule.replace);
    expect([rule.id, lhs.simplify().json]).toEqual([rule.id, rhs.simplify().json]);
  }
});

test('a free parameter cannot capture the summation index', () => {
  const ce = new ComputeEngine();
  loadIdentities(ce, { classes: ['representation'] });
  ce.declare('n', 'integer');
  ce.assume(['Greater', 'n', 0]);
  const sum = ce.expr(['Sum', ['Stirling', 'n', 'n'], ['Limits', 'n', 0, 'n']]);
  expect(sum.simplify().operator).not.toBe('BellNumber');
});

test('undecided bounds and non-radian trig do not establish inequalities', () => {
  const ce = new ComputeEngine();
  loadIdentities(ce, { classes: ['inequality'] });
  ce.declare('x', 'real');
  const bound = ce.expr(['LessEqual', ['Ln', 'x'], ['Subtract', 'x', 1]]);
  expect(bound.simplify().isSame(ce.True)).toBe(false);
  ce.angularUnit = 'deg';
  const sine = ce.expr(['LessEqual', ['Abs', ['Sin', 'x']], ['Abs', 'x']]);
  expect(sine.simplify().isSame(ce.True)).toBe(false);
});

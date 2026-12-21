import { ComputeEngine } from '../../../../src/compute-engine.js';

// CE-3657. A bound is a value computation (`docs/SCOPING-MODEL.md`): a
// function that a bound calls reads its free names in its own scope, also
// when such a name is the name of an integration variable. With `x := 5` and
// `g := t ↦ x`, `g(0)` is `5` in every bound.

const numbers = (e: { N(): { json: unknown } }) =>
  JSON.parse(
    JSON.stringify(e.N().json, (_, v) =>
      Array.isArray(v) && v[0] === 'Measurement'
        ? Number(typeof v[1] === 'object' ? v[1].num : v[1])
        : v
    )
  );

function engine() {
  const ce = new ComputeEngine();
  ce.assign('x', 5);
  ce.assign('g', ce.box(['Function', 'x', 't']));
  return ce;
}

describe('A bound that calls a function which reads a global variable', () => {
  test('the first witness of CE-3657, as written', () => {
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'x', 0, ['List', 1, 2]],
      ['Limits', 'y', 0, ['g', 0]],
    ]);
    expect(e.evaluate().toString()).toBe('[5,10]');
    const [a, b] = numbers(e).slice(1);
    expect(a).toBeCloseTo(5, 12);
    expect(b).toBeCloseTo(10, 12);
  });

  test('the second witness of CE-3657, as written', () => {
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'x', 0, ['List', 1, 2]],
      ['Limits', 'y', 0, ['Add', 'x', ['g', 0]]],
    ]);
    expect(e.evaluate().toString()).toBe('[11/2,12]');
    const [a, b] = numbers(e).slice(1);
    expect(a).toBeCloseTo(5.5, 12);
    expect(b).toBeCloseTo(12, 12);
  });

  test('an outer limit that names no variable', () => {
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'Nothing', 0, ['List', 1, 2]],
      ['Limits', 'y', 0, ['Add', 'x', ['g', 0]]],
    ]);
    expect(e.evaluate().toString()).toBe('[11/2,12]');
    const [a, b] = numbers(e).slice(1);
    expect(a).toBeCloseTo(5.5, 12);
    expect(b).toBeCloseTo(12, 12);
  });

  test('a scalar bound, in a new engine', () => {
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'x', 0, 1],
      ['Limits', 'y', 0, ['g', 0]],
    ]);
    expect(e.evaluate().toString()).toBe('5');
    expect(numbers(e)).toBeCloseTo(5, 12);
  });

  test('a bound that reads the outer variable', () => {
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'x', 0, 1],
      ['Limits', 'y', 0, ['Add', 'x', ['g', 0]]],
    ]);
    expect(e.evaluate().toString()).toBe('11/2');
    expect(numbers(e)).toBeCloseTo(5.5, 12);
  });

  // The integrand reads the body of a called function by name
  // (`docs/SCOPING-MODEL.md`): the `x` of the body of `g` is the variable.
  test('a call in the integrand still reads the variable', () => {
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['Function', ['g', 0], 'x'],
      ['Limits', 'x', 0, 1],
    ]);
    expect(e.evaluate().toString()).toBe('1/2');
  });

  // The index of a `Sum` in a bound is bound there: the call `g(k)` is
  // evaluated with the sum, not alone.
  test('a call under a binder of the bound', () => {
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'x', 0, 1],
      [
        'Limits',
        'y',
        0,
        ['Sum', ['Add', 'k', ['g', 'k']], ['Limits', 'k', 1, 2]],
      ],
    ]);
    expect(e.evaluate().toString()).toBe('13');
  });

  // A branch of an `If` is evaluated only when the condition selects it.
  test('a call in a branch that the condition does not select', () => {
    const ce = engine();
    let calls = 0;
    ce.declare('c', {
      signature: '() -> number',
      evaluate: () => {
        calls += 1;
        return ce.One;
      },
    });
    ce.assign('f', ce.box(['Function', ['Add', 'x', ['c']], 't']));
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'x', 0, 1],
      ['Limits', 'y', 0, ['If', ['GreaterEqual', 'x', 0], 1, ['f', 0]]],
    ]);
    expect(e.evaluate().toString()).toBe('1');
    expect(calls).toBe(0);
  });
});

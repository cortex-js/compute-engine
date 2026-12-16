import { ComputeEngine } from '../../../../src/compute-engine';
import { _BoxedValueDefinition } from '../../../../src/compute-engine/boxed-expression/boxed-value-definition';
import { signatureWorkCounts } from '../../../../src/compute-engine/boxed-expression/declared-parameter-result';

/**
 * CE-3200: the definition of a recursive function `P` did not finish when the
 * functions that it calls have a parameter named `P`.
 *
 * The result of a function declared `-> unknown` is derived by boxing a copy
 * of its body, which declares its parameters. A declaration asks whether the
 * name that it hides is a function (`defIsCallableShaped()`), and the answer
 * was read from the type of the hidden `P`, whose own derivation was running.
 * A derivation that reads such a provisional type is not kept, so each call
 * in the body of `P` derived its callees again, at every level.
 *
 * The amount of work must not depend on the name of the parameter. Each
 * program is run with the parameter named `p` and named `P`.
 */

const POINT = 'broadcastable<tuple<real, real>>';

/** Without the fix the derivations do not end: past this number each one
 * throws, so that the test fails at once. With the fix there are fewer than
 * 3,000. */
const LIMIT = 20_000;

function withLimit<T>(f: () => T): T {
  const proto = _BoxedValueDefinition.prototype as any;
  const original = proto._deriveSignature;
  let count = 0;
  proto._deriveSignature = function (...args: unknown[]) {
    count += 1;
    if (count > LIMIT) throw new Error('too many signature derivations');
    return original.apply(this, args);
  };
  try {
    return f();
  } finally {
    proto._deriveSignature = original;
  }
}

/** Define `d`, `G`, `N` with a parameter named `param`, then the recursive
 * `P`, and report the derivations, the types and a value. The functions are
 * those of the gradient path of the Desmos graph dnz1jlbvnn, reduced. */
function define(
  param: string,
  order: string[],
  slots: 'declared' | 'unknown'
): { derivations: number; types: string[]; value: string } {
  const ce = new ComputeEngine();
  ce.declare('h', 'real');
  const typed = (body: unknown, ...params: [string, string][]) =>
    ce.box([
      'Function',
      body,
      ...params.map(([name, type]) => ['Typed', name, `'${type}'`]),
    ] as never);
  const previous = ['P', ['Add', 'k', -1], 'Q'];
  const definitions: Record<string, { slots: string[]; literal: () => any }> = {
    d: {
      slots: [POINT],
      literal: () => typed(['Abs', ['PointX', param]], [param, POINT]),
    },
    G: {
      slots: ['broadcastable<unknown>'],
      literal: () =>
        typed(
          ['PointList', ['d', param], ['d', param]],
          [param, 'broadcastable<unknown>']
        ),
    },
    N: {
      slots: [POINT],
      literal: () =>
        typed(['Divide', ['G', param], ['Abs', ['G', param]]], [param, POINT]),
    },
    P: {
      slots: ['broadcastable<number>', POINT],
      literal: () =>
        typed(
          [
            'Which',
            ['Equal', 'k', 0],
            'Q',
            'True',
            [
              'Add',
              ['Negate', ['Multiply', 'h', ['d', previous], ['N', previous]]],
              previous,
            ],
          ],
          ['k', 'broadcastable<number>'],
          ['Q', POINT]
        ),
    },
  };
  for (const name of order) {
    const types = definitions[name].slots.map((type) =>
      slots === 'declared' ? type : 'unknown'
    );
    ce.declare(name, `(${types.join(', ')}) -> unknown`);
  }
  const before = signatureWorkCounts.derivations;
  withLimit(() => {
    for (const name of order) ce.assign(name, definitions[name].literal());
  });
  const derivations = signatureWorkCounts.derivations - before;
  const types = withLimit(() =>
    // The name of the parameter is part of the signature of a callee.
    order.map((name) =>
      ce
        .box(name)
        .type.toString()
        .replace(/\b[pP]: /, '')
    )
  );
  ce.assign('h', 0.5);
  const value = ce
    .box(['P', 2, ['Tuple', 3, 4]])
    .evaluate()
    .N()
    .toString();
  return { derivations, types, value };
}

describe('CE-3200: a callee parameter with the name of a recursive function', () => {
  test.each([
    ['the callees first', ['d', 'G', 'N', 'P'], 'declared'],
    ['the recursive function first', ['P', 'd', 'N', 'G'], 'declared'],
    [
      'the callees first, `unknown` parameters',
      ['d', 'G', 'N', 'P'],
      'unknown',
    ],
  ] as [string, string[], 'declared' | 'unknown'][])(
    'the same types and value, for the same work: %s',
    (_label, order, slots) => {
      const same = define('P', order, slots);
      const other = define('p', order, slots);
      expect(same.types).toEqual(other.types);
      expect(same.value).toBe(other.value);
      // The two counts can differ by a few derivations.
      expect(same.derivations).toBeLessThan(2 * other.derivations);
    }
  );

  test('the recursive function has the type of its base case', () => {
    expect(define('P', ['d', 'G', 'N', 'P'], 'declared').types[3]).toBe(
      `(broadcastable<number>, ${POINT}) -> tuple<number, number>`
    );
  });

  test('a declaration that hides a function being assigned still counts as one', () => {
    // The answer of `defIsCallableShaped()` is the same as before: a local
    // `f` hides the function, and the function is read again after it.
    const ce = new ComputeEngine();
    ce.declare('f', '(real) -> unknown');
    ce.assign('f', ce.box(['Function', ['Add', 't', 1], 't']));
    expect(ce.box(['f', 2]).evaluate().re).toBe(3);
    ce.pushScope();
    ce.declare('f', 'real');
    ce.assign('f', 7);
    expect(ce.box('f').evaluate().re).toBe(7);
    ce.popScope();
    expect(ce.box(['f', 2]).evaluate().re).toBe(3);
  });
});

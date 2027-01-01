import { ComputeEngine } from '../../../src/compute-engine.js';
import type { Expression } from '../../../src/compute-engine/global-types.js';
import { subsIfCaptureFree } from '../../../src/compute-engine/boxed-expression/subs-capture-mode.js';

// `subs()` avoids variable capture: when a replacement holds a free name that
// a binder binds, and the substitution replaces an occurrence in the scope of
// that name, the binder renames the name to a fresh name first (`k` becomes
// `k_1`, or `k_2` when `k_1` is used). Before, the replacement was inserted
// as it was, and the binder captured the name: `Sum(j + k, Limits(k, 1, 3))`
// with `j` replaced by `k` gave `Sum(k + k, …)`, whose value is `12`.

const ce = new ComputeEngine();

type Json = Parameters<typeof ce.box>[0];

function subs(json: Json, map: Record<string, Json>, form?: 'raw'): Expression {
  const expr = ce.box(json, form ? { form } : undefined);
  const boxed: Record<string, Expression> = {};
  for (const [k, v] of Object.entries(map)) boxed[k] = ce.box(v);
  return expr.subs(boxed);
}

describe('SUBS RENAMES A BINDER THAT WOULD CAPTURE A REPLACEMENT', () => {
  test('Sum', () => {
    const result = subs(['Sum', ['Add', 'j', 'k'], ['Limits', 'k', 1, 3]], {
      j: 'k',
    });
    expect(result.json).toEqual([
      'Sum',
      ['Add', 'k', 'k_1'],
      ['Limits', 'k_1', 1, 3],
    ]);
    expect(result.evaluate().toString()).toBe('3k + 6');
  });

  test('Product', () => {
    const result = subs(['Product', ['Add', 'j', 'k'], ['Limits', 'k', 1, 3]], {
      j: 'k',
    });
    expect(result.json).toEqual([
      'Product',
      ['Add', 'k', 'k_1'],
      ['Limits', 'k_1', 1, 3],
    ]);
    expect(result.evaluate().json).toEqual([
      'Multiply',
      ['Add', 'k', 1],
      ['Add', 'k', 2],
      ['Add', 'k', 3],
    ]);
  });

  test('a definite Integrate, whose integrand is a Function literal', () => {
    // The parameter of the integrand and the variable of the limits get the
    // same fresh name.
    const result = subs(
      ['Integrate', ['Multiply', 'j', 'x'], ['Limits', 'x', 0, 1]],
      { j: 'x' }
    );
    expect(result.json).toEqual([
      'Integrate',
      [
        'Function',
        [
          'Block',
          ['Apply', ['Function', ['Block', ['Multiply', 'x', 'x_1']], 'x_1'], 'x_1'],
        ],
        'x_1',
      ],
      ['Limits', 'x_1', 0, 1],
    ]);
    expect(result.evaluate().json).toEqual([
      'Multiply',
      ['Rational', 1, 2],
      'x',
    ]);
  });

  test('Comprehension', () => {
    const result = subs(
      ['Comprehension', ['Add', 'j', 'k'], ['Element', 'k', ['Range', 1, 3]]],
      { j: 'k' }
    );
    expect(result.json).toEqual([
      'Comprehension',
      ['Add', 'k', 'k_1'],
      ['Element', 'k_1', ['Range', 1, 3]],
    ]);
  });

  test('a Function literal', () => {
    const result = subs(['Function', ['Power', 'y', 'x'], 'x'], { y: 'x' });
    expect(result.json).toEqual([
      'Function',
      ['Block', ['Power', 'x', 'x_1']],
      'x_1',
    ]);
    expect(ce.box(['Apply', result, 2]).evaluate().json).toEqual([
      'Power',
      'x',
      2,
    ]);
  });

  test('a destructuring parameter', () => {
    const result = subs(
      ['Function', ['Add', 'y', 'a', 'b'], ['Tuple', 'a', 'b']],
      { y: 'a' }
    );
    expect(result.json).toEqual([
      'Function',
      ['Block', ['Add', 'a', 'a_1', 'b']],
      ['Tuple', 'a_1', 'b'],
    ]);
  });

  test('a local of a Block', () => {
    const result = subs(
      ['Block', ['Declare', 't', "'unknown'", 1], ['Add', 'y', 't']],
      { y: 't' }
    );
    expect(result.json).toEqual([
      'Block',
      ['Declare', 't_1', "'unknown'", 1],
      ['Add', 't', 't_1'],
    ]);
    expect(result.evaluate().toString()).toBe('t + 1');
  });

  test('nested binders are each renamed', () => {
    const result = subs(
      [
        'Sum',
        ['Sum', ['Add', 'j', 'k', 'm'], ['Limits', 'm', 1, 2]],
        ['Limits', 'k', 1, 2],
      ],
      { j: ['Add', 'k', 'm'] }
    );
    expect(result.json).toEqual([
      'Sum',
      ['Sum', ['Add', 'k', 'k_1', 'm', 'm_1'], ['Limits', 'm_1', 1, 2]],
      ['Limits', 'k_1', 1, 2],
    ]);
    expect(result.evaluate().toString()).toBe('4k + 4m + 12');
  });

  test('the fresh name is not a name used in the expression', () => {
    const result = subs(
      ['Sum', ['Add', 'j', 'k', 'k_1'], ['Limits', 'k', 1, 3]],
      { j: 'k' }
    );
    expect(result.json).toEqual([
      'Sum',
      ['Add', 'k', 'k_1', 'k_2'],
      ['Limits', 'k_2', 1, 3],
    ]);
  });

  test('a free name of an integrand is replaced, with no capture', () => {
    const result = subs(
      [
        'Integrate',
        ['Function', ['Multiply', 'a', 'x'], 'x'],
        ['Limits', 'x', 0, 1],
      ],
      { a: 'x' }
    );
    expect(result.evaluate().json).toEqual([
      'Multiply',
      ['Rational', 1, 2],
      'x',
    ]);
  });

  test('a closure value below a renamed binder keeps its captured locals', () => {
    const engine = new ComputeEngine();
    // A closure that captured `a = 2`.
    const closure = engine
      .box([
        'Block',
        ['Declare', 'a', "'unknown'", 2],
        ['Function', ['Multiply', 'a', 'x'], 'x'],
      ])
      .evaluate();
    const sum = engine.function('Sum', [
      engine.function('Add', [
        engine.function('Apply', [closure, engine.symbol('j')]),
        engine.symbol('k'),
      ]),
      engine.box(['Limits', 'k', 1, 3]),
    ]);
    expect(
      sum
        .subs({ j: engine.symbol('k') })
        .evaluate()
        .toString()
    ).toBe('6k + 6');
  });

  test('a substitution object changed between two calls', () => {
    const sum = ce.box(['Sum', ['Add', 'j', 'k'], ['Limits', 'k', 1, 3]]);
    const sub: Record<string, Expression> = { j: ce.symbol('z') };
    sum.subs(sub);
    sub.j = ce.symbol('k');
    expect(sum.subs(sub).json).toEqual([
      'Sum',
      ['Add', 'k', 'k_1'],
      ['Limits', 'k_1', 1, 3],
    ]);
  });

  test('a raw expression stays raw', () => {
    const result = subs(
      ['Sum', ['Add', 'j', 'k'], ['Limits', 'k', 1, 3]],
      { j: 'k' },
      'raw'
    );
    expect(result.isCanonical).toBe(false);
    expect(result.json).toEqual([
      'Sum',
      ['Add', 'k', 'k_1'],
      ['Limits', 'k_1', 1, 3],
    ]);
    expect(result.evaluate().toString()).toBe('3k + 6');
  });
});

describe('SUBS DOES NOT RENAME A BINDER WITH NO CAPTURE', () => {
  test('a replacement of the index itself leaves the binder unchanged', () => {
    const json: Json = ['Sum', 'j', ['Limits', 'j', 1, 3]];
    expect(subs(json, { j: 5 }).json).toEqual(json);
  });

  test('the variable of D is replaced at a point', () => {
    expect(
      subs(['D', ['Power', 'x', 2], 'x'], { x: 3 }).evaluate().json
    ).toEqual(6);
  });

  test('a binder with no collision keeps its identity', () => {
    const expr = ce.box(['Multiply', 'j', ['Sum', 'k', ['Limits', 'k', 1, 3]]]);
    const sum = expr.ops!.find((x) => x.operator === 'Sum')!;
    const result = expr.subs({ j: ce.symbol('k') });
    expect(result.ops!.find((x) => x.operator === 'Sum')).toBe(sum);
  });

  test('the name of a call is not replaced, so it causes no rename', () => {
    const json: Json = ['Function', ['g', 'x'], 'x'];
    const expr = ce.box(json);
    expect(expr.subs({ g: ce.symbol('x') })).toBe(expr);
  });

  test('a bound of the own Limits clause is outside the scope of the index', () => {
    const result = subs(['Sum', 'k', ['Limits', 'k', 1, 'j']], { j: 'k' });
    expect(result.json).toEqual(['Sum', 'k', ['Limits', 'k', 1, 'k']]);
  });

  test('a rule replacement binds the names of its wildcards', () => {
    // A rule rewrites structure: the `k` of the matched `_f` is bound by the
    // `Sum` that the replacement writes.
    const result = ce
      .box(['Sum', ['Add', 'j', 'k'], ['Limits', 'k', 1, 3]])
      .replace({
        match: ['Sum', '_f', ['Limits', 'k', 1, 3]],
        replace: ['Sum', ['Add', '_f', 'k'], ['Limits', 'k', 1, 3]],
      });
    expect(result?.json).toEqual([
      'Sum',
      ['Add', 'j', 'k', 'k'],
      ['Limits', 'k', 1, 3],
    ]);
  });
});

describe('A BINDER THAT CANNOT BE RENAMED BEFORE IT RUNS', () => {
  // The target of an `Assign` of a held `Block` is a local of the block only
  // when the name is not declared where the block is released. With `s`
  // declared, `s := 3` writes the declared `s`, so the target is not renamed
  // and the replacement is inserted as it is.
  test('the target of an Assign of a held Block', () => {
    const engine = new ComputeEngine();
    engine.declare('s', 'integer');
    const held = engine.box([
      'Hold',
      ['Block', ['Assign', 's', 3], ['Add', 'y', 's']],
    ]);
    const result = held.subs({ y: engine.symbol('s') });
    expect(result.json).toEqual([
      'Hold',
      ['Block', ['Assign', 's', 3], ['Add', 's', 's']],
    ]);
    expect(engine.box(['ReleaseHold', result]).evaluate().json).toEqual(6);
    expect(subsIfCaptureFree(held, { y: engine.symbol('s') })).toBeUndefined();
  });

  // A `Declare` in a branch of an `If` makes a local only when the branch
  // runs, so the read of `w` after the `If` denotes the local or not.
  test('a Declare in a branch of an If of a held Block', () => {
    const held = ce.box([
      'Hold',
      [
        'Block',
        ['If', 'True', ['Declare', 'w', 'integer'], 0],
        ['Add', 'y', 'w'],
      ],
    ]);
    const result = held.subs({ y: ce.symbol('w') });
    expect(result.json).toEqual([
      'Hold',
      [
        'Block',
        ['If', 'True', ['Declare', 'w', 'integer'], 0],
        ['Add', 'w', 'w'],
      ],
    ]);
    expect(subsIfCaptureFree(held, { y: ce.symbol('w') })).toBeUndefined();
  });

  test('subsIfCaptureFree gives the renamed result when a rename is possible', () => {
    const sum = ce.box(['Sum', ['Add', 'j', 'k'], ['Limits', 'k', 1, 3]]);
    expect(subsIfCaptureFree(sum, { j: ce.symbol('k') })?.json).toEqual([
      'Sum',
      ['Add', 'k', 'k_1'],
      ['Limits', 'k_1', 1, 3],
    ]);
  });
});

// CE-2505: the variable of a `D`, `Series` or indefinite `Integrate` is free
// for `subs()`: the value of the node is a function of it, and `subs()`
// replaces it at a point. A binder above the node that binds the name of a
// free name of the replacement captures that name, so `subs()` renames the
// binder. The rename also renames the variable of a nested node that is the
// renamed name, because that node's value is a function of the renamed
// parameter.

describe('SUBS RENAMES A BINDER THAT CAPTURES THE POINT OF A DERIVATIVE', () => {
  test('the variable of D is replaced by the name of the parameter', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const f = ce
      .box(['Function', ['D', ['Multiply', 'x', ['Power', 'y', 2]], 'y'], 'x'])
      .subs({ y: 'x' });
    expect(f.json).toEqual([
      'Function',
      [
        'Block',
        [
          'EvaluateAt',
          [
            'Function',
            ['Block', ['D', ['Multiply', 'x_1', ['Power', 'y', 2]], 'y']],
            'y',
          ],
          'x',
        ],
      ],
      'x_1',
    ]);
    // 2·x·y at x = 2, y = 5
    expect(ce.box(['Apply', f, 2]).evaluate().toString()).toBe('20');
  });

  test('a variable of D is the parameter that is renamed', () => {
    const ce = new ComputeEngine();
    const d = ce.box([
      'D',
      ['Multiply', ['Power', 'x', 2], ['Power', 'y', 3]],
      'x',
      'y',
    ]);
    // ∂²(x²y³)/∂x∂y = 6xy², at x = 2: 12y², at y = x: 12x²
    expect(d.subs({ x: 2 }).subs({ y: 'x' }).evaluate().toString()).toBe(
      '12x^2'
    );
    expect(d.subs({ x: 2, y: 'x' }).evaluate().toString()).toBe('12x^2');
  });

  test('a function literal with both variables of D', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const f = ce
      .box([
        'Function',
        ['D', ['Multiply', ['Power', 'x', 2], ['Power', 'y', 3]], 'x', 'y'],
        'x',
      ])
      .subs({ y: 'x' });
    // 6xy² at x = 2, y = 5
    expect(ce.box(['Apply', f, 2]).evaluate().toString()).toBe('300');
  });

  test('the variable of an indefinite Integrate', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const f = ce
      .box(['Function', ['Integrate', ['Multiply', 'x', 'y'], 'y'], 'x'])
      .subs({ y: 'x' });
    // x·y²/2 at x = 2, y = 5
    expect(ce.box(['Apply', f, 2]).evaluate().toString()).toBe('25');
  });

  test('an indefinite limit that takes a parameter of the integrand', () => {
    const ce = new ComputeEngine();
    const f = ce
      .box([
        'Function',
        [
          'Add',
          'z',
          [
            'Integrate',
            ['Function', ['Multiply', ['Power', 'x', 2], 'y'], 'x', 'y'],
            ['Limits', 'y', 0, 1],
            ['Limits', 'Nothing', 'Nothing', 'Nothing'],
          ],
        ],
        'x',
      ])
      .subs({ z: 'x' });
    // The indefinite variable and its parameter follow the outer binder.
    expect(f.json).toEqual([
      'Function',
      [
        'Block',
        [
          'Add',
          'x',
          [
            'Integrate',
            ['Function', ['Block', ['Apply', expect.any(Array), 'y', 'x_1']], 'y', 'x_1'],
            ['Limits', 'y', 0, 1],
            ['Limits', 'x_1', 'Nothing', 'Nothing'],
          ],
        ],
      ],
      'x_1',
    ]);
    // The function receives (y, x_1), so integrating y²·x_1 gives x_1²/6.
    expect(ce.box(['Apply', f, 2]).evaluate().toString()).toBe('x + 2/3');
  });

  test('the expansion variable of Series', () => {
    const ce = new ComputeEngine();
    const f = ce
      .box([
        'Function',
        ['Series', ['Multiply', 'x', ['Exp', 'y']], 'y', 0, 2],
        'x',
      ])
      .subs({ y: 'x' });
    expect(f.json).toEqual([
      'Function',
      [
        'Block',
        [
          'EvaluateAt',
          [
            'Function',
            [
              'Block',
              [
                'Series',
                ['Multiply', 'x_1', ['Power', 'ExponentialE', 'y']],
                'y',
                0,
                2,
              ],
            ],
            'y',
          ],
          'x',
        ],
      ],
      'x_1',
    ]);
  });

  test('a Sum whose index is the replacement', () => {
    const ce = new ComputeEngine();
    ce.assign('k', 5);
    const s = ce
      .box([
        'Sum',
        ['D', ['Multiply', 'k', ['Power', 'y', 2]], 'y'],
        ['Limits', 'k', 1, 3],
      ])
      .subs({ y: 'k' });
    // Σ 2·k·y for k = 1..3, at y = 5
    expect(s.evaluate().toString()).toBe('60');
  });

  test('a raw function literal', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const f = ce
      .box(
        ['Function', ['D', ['Multiply', 'x', ['Power', 'y', 2]], 'y'], 'x'],
        { form: 'raw' }
      )
      .subs({ y: 'x' });
    expect(ce.box(['Apply', f.canonical, 2]).evaluate().toString()).toBe('20');
  });

  test('a nested binder of the same name keeps the variable', () => {
    const ce = new ComputeEngine();
    const f = ce
      .box([
        'Function',
        ['Function', ['D', ['Multiply', 'x', ['Power', 'y', 2]], 'y'], 'y'],
        'x',
      ])
      .subs({ y: 'x' });
    expect(f.json).toEqual([
      'Function',
      [
        'Block',
        [
          'Function',
          ['Block', ['D', ['Multiply', 'x', ['Power', 'y', 2]], 'y']],
          'y',
        ],
      ],
      'x',
    ]);
  });
});

describe('substitution and reads respect the scope of declarations and cases', () => {
  test.each([true, false])('a match capture binds the guard and body, canonical=%s', (canonical) => {
    const ce = new ComputeEngine();
    const m = ce.box(['Match', 3, ['MatchCase', '_x', ['Greater', 'x', 0], ['Add', 'x', 'y']]], { canonical });
    expect(m.subs({ x: 5, y: 2 }).evaluate().json).toBe(5);
    expect(m.freeVariables).toEqual(['y']);
  });

  test('a pin reads the enclosing binding', () => {
    const ce = new ComputeEngine();
    const m = ce.expr(['Match', ['Tuple', 3, 4],
      ['MatchCase', ['Tuple', '_x', ['Pin', 'x']], ['Add', 'x', 'y']]]);
    expect(m.freeVariables).toEqual(['x', 'y']);
    expect(m.subs({ x: 4, y: 2 }).evaluate().json).toBe(5);
  });

  test('a free replacement stays free under a match capture', () => {
    const ce = new ComputeEngine();
    const m = ce.expr(['Match', ['Tuple', 3, 4],
      ['MatchCase', ['Tuple', '_x', ['Pin', 'p']], ['Greater', 'x', 0], ['Add', 'x', 'y']]]);
    const substituted = m.subs({ y: 'x', p: 4 });
    expect(substituted.freeVariables).toEqual(['x']);
    expect(substituted.subs({ x: 7 }).evaluate().json).toBe(10);
  });

  test('freshening keeps wildcard heads, sequence kinds and pins distinct', () => {
    const ce = new ComputeEngine();
    const clause = ce.box(['MatchCase', ['_x', ['WildcardSequence', 'x'], '___x', ['Pin', 'x']],
      ['Tuple', 'x', 'y', 'x_1']], { form: 'raw' });
    expect(clause.subs({ y: 'x' }).json).toEqual([
      'MatchCase', ['_x_2', ['WildcardSequence', 'x_2'], '___x_2', ['Pin', 'x']],
      ['Tuple', 'x_2', 'x', 'x_1'],
    ]);
  });

  test('substitution in a local initializer keeps its statement source range', () => {
    const ce = new ComputeEngine();
    const b = ce.box(['Block', {
      fn: ['Declare', 'x', 'number', ['Add', 'x', 1]], sourceOffsets: [3, 17],
    }, 'x'], { form: 'raw' });
    const offsets = b.getSubexpressions('Declare')[0].sourceOffsets;
    expect(offsets).toEqual([3, 17]);
    expect(b.subs({ x: 5 }).getSubexpressions('Declare')[0].sourceOffsets).toBe(offsets);
  });

  test.each([true, false])('an eager initializer reads its own name from outside, canonical=%s', (canonical) => {
    const ce = new ComputeEngine();
    const b = ce.box(['Block', ['Declare', 'x', 'number', ['Add', 'x', 1]], ['Square', 'x']], { canonical });
    expect(b.freeVariables).toEqual(['x']);
    expect(b.subs({ x: 5 }).evaluate().json).toBe(36);
    const local = ce.box(['Block', ['Declare', 'x', 'number', 4], ['Square', 'x']], { canonical });
    expect(local.freeVariables).toEqual([]);
    expect(local.subs({ x: 5 }).evaluate().json).toBe(16);
  });

  test('a replacement that reads a different local keeps its outer meaning', () => {
    const ce = new ComputeEngine();
    const b = ce.expr(['Block', ['Declare', 'y', 'number', 7],
      ['Declare', 'x', 'number', ['Add', 'x', 1]], ['Add', 'x', 'y']]);
    const substituted = b.subs({ x: 'y' });
    expect(substituted.freeVariables).toEqual(['y']);
    ce.assign('y', 3);
    expect(substituted.evaluate().json).toBe(11);
  });

  test('a recursive function initializer reads the function it declares', () => {
    const ce = new ComputeEngine();
    const b = ce.expr(['Block', ['Declare', 'f', 'function',
      ['Function', ['If', ['Greater', 'n', 0], ['f', ['Subtract', 'n', 1]], 'n'], 'n']], ['f', 2]]);
    expect(b.freeVariables).toEqual([]);
    expect(b.subs({ f: 5 }).evaluate().json).toBe(0);
  });

  test('an outer parameter cannot capture a replacement in a local initializer', () => {
    const ce = new ComputeEngine();
    const f = ce.expr(['Function', ['Block', ['Declare', 'x', 'number', ['Add', 'x', 1]],
      ['Square', 'x']], 'y']).subs({ x: 'y' });
    expect(f.freeVariables).toEqual(['y']);
    ce.assign('y', 5);
    expect(ce.function('Apply', [f, 2]).evaluate().json).toBe(36);
  });

  test('a function stored in a declaration reads the new local when called', () => {
    const ce = new ComputeEngine();
    const b = ce.expr(['Block', ['Declare', 't', "'unknown'", ['List', 1,
      ['Function', ['At', 't', 1], 'n']]], ['Apply', ['At', 't', 2], 0]]);
    expect(b.freeVariables).toEqual([]);
    expect(b.subs({ t: ['List', 9] }).evaluate().json).toBe(1);
  });
});

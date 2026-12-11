import { operand } from '../../../src/math-json/utils';
import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/free-functions';
import { parseEpsil } from '../../../src/epsil/parse-epsil';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import { serializeEpsil } from '../../../src/epsil/serialize-epsil';
import type { MathJsonExpression } from '../../../src/math-json/types';
import { describe as describeOperand } from '../../../src/compute-engine/boxed-expression/operand-descriptor';

/**
 * REST PARAMETERS of a function literal.
 *
 * A `Function` literal may end with one rest parameter, spelled
 * `["Spread", symbol]` in MathJSON and `...rest` in Epsil. It has no
 * positional slot: applying the literal binds its name to a `Tuple` of every
 * argument from that position onwards, empty when the call supplies none.
 */

/** The MathJSON of an Epsil source line, with the parser's source offsets
 * removed so two parses compare by shape alone. */
function epsilJson(source: string): unknown {
  const [ast, diagnostics] = parseEpsil(source);
  expect(diagnostics).toEqual([]);
  return stripOffsets(operand(ast, 1)!);
}

function stripOffsets(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(stripOffsets);
  if (x !== null && typeof x === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x as Record<string, unknown>))
      if (k !== 'sourceOffsets') out[k] = stripOffsets(v);
    return out;
  }
  return x;
}

/** Evaluate an Epsil program and return the result as a string, asserting
 * that it parsed without a diagnostic. */
function epsilValue(source: string): string {
  const [ast, diagnostics] = parseEpsil(source);
  expect(diagnostics).toEqual([]);
  return new ComputeEngine()
    .box(ast as MathJsonExpression)
    .evaluate()
    .toString();
}

/** The value of the Epsil program `source` run statement by statement: its
 * function statements define functions of the engine. A program boxed as one
 * block (`epsilValue()`) makes each function statement a local variable, which
 * has one clause. */
function programValue(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

/** Apply `fn` to `args` (numbers), evaluated. */
function applyNumbers(
  ce: ComputeEngine,
  fn: ReturnType<ComputeEngine['box']>,
  ...args: number[]
): string {
  return ce
    .function('Apply', [fn, ...args.map((a) => ce.number(a))])
    .evaluate()
    .toString();
}

describe('Rest parameter — construction routes', () => {
  test('box route: the literal keeps its Spread parameter operand', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Tuple', 'a', 'rest'],
      'a',
      ['Spread', 'rest'],
    ]);
    expect(f.json).toEqual([
      'Function',
      ['Block', ['Tuple', 'a', 'rest']],
      'a',
      ['Spread', 'rest'],
    ]);
  });

  test('ce.function route: the literal keeps its Spread parameter operand', () => {
    const ce = new ComputeEngine();
    const f = ce.function('Function', [
      ce.function('Tuple', [ce.symbol('a'), ce.symbol('rest')]),
      ce.symbol('a'),
      ce.function('Spread', [ce.symbol('rest')]),
    ]);
    expect(f.json).toEqual([
      'Function',
      ['Block', ['Tuple', 'a', 'rest']],
      'a',
      ['Spread', 'rest'],
    ]);
  });

  test('Epsil parse route: `(a, ...rest) => …` lowers to a Spread parameter', () => {
    expect(epsilJson('(a, ...rest) => a')).toEqual({
      fn: [
        'Function',
        { sym: 'a' },
        { sym: 'a' },
        { fn: ['Spread', { sym: 'rest' }] },
      ],
    });
  });

  test('Epsil parse route: `(...args) => …` is a rest-only literal', () => {
    expect(epsilJson('(...args) => args')).toEqual({
      fn: ['Function', { sym: 'args' }, { fn: ['Spread', { sym: 'args' }] }],
    });
  });

  test('the rest name is bound in the literal scope on all three routes', () => {
    // `zz` is the control: it is genuinely free, so a route that reports only
    // `zz` has bound the rest name.
    const ce = new ComputeEngine();
    const body = ['Tuple', 'a', 'rest', 'zz'];
    expect(
      ce.box(['Function', body, 'a', ['Spread', 'rest']]).unknowns
    ).toEqual(['zz']);
    expect(
      ce.function('Function', [
        ce.function('Tuple', [
          ce.symbol('a'),
          ce.symbol('rest'),
          ce.symbol('zz'),
        ]),
        ce.symbol('a'),
        ce.function('Spread', [ce.symbol('rest')]),
      ]).unknowns
    ).toEqual(['zz']);
    const [ast] = parseEpsil('(a, ...rest) => (a, rest, zz)');
    expect(ce.box(ast as MathJsonExpression).unknowns).toEqual(['zz']);
  });
});

describe('Rest parameter — binding', () => {
  // A rest parameter binds a `List` (`docs/plans/2026-11-29-tuple-as-value.md`,
  // D7).
  test('binds the empty list, one argument, and many', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Tuple', 'a', 'rest'],
      'a',
      ['Spread', 'rest'],
    ]);
    expect(applyNumbers(ce, f, 1)).toBe('(1, [])');
    expect(applyNumbers(ce, f, 1, 2)).toBe('(1, [2])');
    expect(applyNumbers(ce, f, 1, 2, 3)).toBe('(1, [2,3])');
  });

  test('a rest-only literal binds every argument', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Function', 'args', ['Spread', 'args']]);
    expect(applyNumbers(ce, f)).toBe('[]');
    expect(applyNumbers(ce, f, 1, 2, 3)).toBe('[1,2,3]');
  });

  test('the rest tuple is a value the body can compute with', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Function', ['Length', 'rest'], ['Spread', 'rest']]);
    expect(applyNumbers(ce, f, 7, 8, 9)).toBe('3');
  });
});

describe('Rest parameter — splicing it back into a call', () => {
  test('Apply(g, Spread(rest)) forwards the collected arguments', () => {
    // The motivating use: a wrapper that takes any argument list and passes it
    // on unchanged. `g` has no definition, so the result stays symbolic and
    // shows the argument list the callee received.
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Conjugate', ['Apply', 'g', ['Spread', 'args']]],
      ['Spread', 'args'],
    ]);
    expect(applyNumbers(ce, f, 1, 2)).toBe('Conjugate(g(1, 2))');
  });

  test('Epsil: `(...args) => Conjugate(g(...args))` computes through', () => {
    const ce = new ComputeEngine();
    const [ast, diagnostics] = parseEpsil(
      'g(x, y) = x + y; let f = (...args) => Conjugate(g(...args)); f(1, 2)'
    );
    expect(diagnostics).toEqual([]);
    expect(
      ce
        .box(ast as MathJsonExpression)
        .evaluate()
        .toString()
    ).toBe('3');
  });
});

describe('Rest parameter — shadowing', () => {
  // A nested literal's rest parameter binds its own name. The name is only
  // reachable through the literal that declares it, so an inner one hides an
  // outer one exactly as an ordinary parameter does.

  test('an inner rest parameter shadows an outer one of the same name', () => {
    const ce = new ComputeEngine();
    ce.declare('chi', 'function');
    const f = ce.box([
      'Function',
      [
        'Apply',
        ['Function', ['Apply', 'chi', ['Spread', 'r']], ['Spread', 'r']],
        ['Spread', 'r'],
      ],
      ['Spread', 'r'],
    ]);
    expect(
      ce
        .function('Apply', [f, ce.number(5)])
        .evaluate()
        .toString()
    ).toBe('chi(5)');
  });

  test('nested rest parameters with different names compose', () => {
    const ce = new ComputeEngine();
    ce.declare('chi', 'function');
    const f = ce.box([
      'Function',
      [
        'Apply',
        ['Function', ['Apply', 'chi', ['Spread', 'r']], ['Spread', 'r']],
        ['Spread', 't'],
      ],
      ['Spread', 't'],
    ]);
    expect(
      ce
        .function('Apply', [f, ce.number(5)])
        .evaluate()
        .toString()
    ).toBe('chi(5)');
  });

  test('the control: ordinary nested parameters of the same name shadow', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Apply', ['Function', ['Add', 't', 1], 't'], 't'],
      't',
    ]);
    expect(
      ce
        .function('Apply', [f, ce.number(5)])
        .evaluate()
        .toString()
    ).toBe('6');
  });

  test('a literal with a rest parameter is inert when evaluated on its own', () => {
    // Evaluating the literal must not read an ambient symbol of the
    // parameter's name: the parameter list is a binder, never an argument
    // list, so nothing in it is spliced.
    const ce = new ComputeEngine();
    ce.declare('chi', 'function');
    const f = ce.box([
      'Function',
      ['Apply', 'chi', ['Spread', 'r']],
      ['Spread', 'r'],
    ]);
    ce.assign('r', ce.function('Tuple', [ce.number(5)]));
    expect(f.evaluate().json).toEqual(f.json);
  });
});

describe('Rest parameter — arity', () => {
  test('a rest parameter removes the upper arity limit', () => {
    // Without a rest parameter, a surplus argument is an error value.
    const ce = new ComputeEngine();
    const fixed = ce.box(['Function', ['Add', 'a', 'b'], 'a', 'b']);
    expect(applyNumbers(ce, fixed, 1, 2, 3)).toBe(
      'Error("unexpected-argument", "3")'
    );
    const rest = ce.box([
      'Function',
      ['Tuple', 'a', 'b', 'more'],
      'a',
      'b',
      ['Spread', 'more'],
    ]);
    expect(applyNumbers(ce, rest, 1, 2, 3, 4)).toBe('(1, 2, [3,4])');
  });

  test('too few arguments curry, and the residual keeps the rest parameter', () => {
    // Currying — not an error — is what a short call does to a literal with or
    // without a rest parameter. The residual is applied again below to show
    // that its own rest parameter still collects.
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Tuple', 'a', 'b', 'more'],
      'a',
      'b',
      ['Spread', 'more'],
    ]);
    const curried = ce.function('Apply', [f, ce.number(1)]).evaluate();
    expect(curried.json).toEqual([
      'Function',
      [
        'Block',
        [
          'Apply',
          [
            'Function',
            ['Block', ['Tuple', 'a', 'b', 'more']],
            'a',
            'b',
            ['Spread', 'more'],
          ],
          1,
          '_1',
          ['Spread', '_2'],
        ],
      ],
      '_1',
      ['Spread', '_2'],
    ]);
    expect(applyNumbers(ce, curried, 5, 6, 7)).toBe('(1, 5, [6,7])');
  });
});

describe('Rest parameter — ill-formed literals', () => {
  test('a rest parameter that is not last is rejected', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Function', ['Add', 'a', 1], ['Spread', 'r'], 'a']);
    expect(f.toString()).toContain('Error("unexpected-argument"');
  });

  test('a Spread holding something other than a symbol is rejected', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Add', 'a', 1],
      'a',
      ['Spread', ['Tuple', 'x']],
    ]);
    expect(f.toString()).toContain('Error("expected-a-symbol"');
  });

  test('an annotated rest parameter is rejected', () => {
    // `Typed(Spread(r), …)` is not supported: a rest parameter states no type.
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Add', 'a', 1],
      'a',
      ['Typed', ['Spread', 'r'], "'list<integer>'"],
    ]);
    expect(f.toString()).toContain('Error("expected-a-symbol"');
  });

  test('Epsil rejects a rest parameter that is not last', () => {
    const [, diagnostics] = parseEpsil('(a, ...rest, b) => a');
    expect(diagnostics.map((d) => d.message)).toEqual([['symbol-expected']]);
  });

  test('Epsil rejects a spread in a parenthesized group that is not a parameter list', () => {
    const [, diagnostics] = parseEpsil('x = (a, ...b)');
    expect(diagnostics.map((d) => d.message)).toEqual([
      ['unexpected-symbol', '...'],
    ]);
  });
});

describe('Rest parameter — typing', () => {
  test('the literal signature gains a variadic argument', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Tuple', 'a', 'rest'],
      'a',
      ['Spread', 'rest'],
    ]);
    expect(f.type.toString()).toBe(
      '(a: unknown, any*) -> tuple<unknown, list>'
    );
  });

  test('a rest-only literal has an all-variadic signature', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Function', ['Length', 'args'], ['Spread', 'args']]);
    expect(f.type.toString()).toBe('(any*) -> integer');
  });
});

describe('Rest parameter — Epsil serialization', () => {
  test.each([
    '(a, ...rest) => a',
    '(...args) => args',
    '(a: integer, ...rest) => a',
  ])('round-trips %p', (source) => {
    const [ast, diagnostics] = parseEpsil(source);
    expect(diagnostics).toEqual([]);
    const text = serializeEpsil(ast as MathJsonExpression);
    expect(text).toBe(source);
    expect(stripOffsets(parseEpsil(text)[0])).toEqual(stripOffsets(ast));
  });
});

describe('Rest parameter — compilation', () => {
  test('the compiler declines cleanly instead of emitting a positional slot', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Function', ['Add', 'a', 1], 'a', ['Spread', 'rest']]);
    const result = compile(f);
    expect(result.success).toBe(false);
  });
});

describe('Rest parameter — argument errors', () => {
  it('propagates an argument that errors when evaluated, on the held pipe route', () => {
    const ce = new ComputeEngine();
    ce.declare('boom', {
      signature: '() -> number',
      evaluate: (_ops, { engine }) => engine.error('boom-failed'),
    });
    // The pipe hands its topic to the callee unevaluated; the trailing
    // arguments are collected only after evaluation, so the error bubbles
    // exactly as it does for an ordinary parameter.
    const viaRest = ce
      .box(['Pipe', ['boom'], ['Function', 42, ['Spread', 'r']]])
      .evaluate();
    const viaParam = ce
      .box(['Pipe', ['boom'], ['Function', 42, 'a']])
      .evaluate();
    expect(viaParam.operator).toBe('Error');
    expect(viaRest.json).toEqual(viaParam.json);
  });
});

describe('Rest parameter — named definitions', () => {
  // A rest parameter is part of a definition's parameter list, not only of an
  // anonymous lambda's: the arrow a NAMED definition installs must state the
  // same "N arguments or more" contract the literal's own arrow does.

  test('an assigned symbol carries the variadic tail in its signature', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'f',
      ce.box(['Function', ['Length', 'rest'], 'a', ['Spread', 'rest']])
    );
    expect(ce.symbol('f').type.toString()).toBe(
      '(a: unknown, any*) -> integer'
    );
  });

  test('the Assign box route agrees with ce.assign', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Assign',
      'g',
      ['Function', ['Length', 'rest'], 'a', ['Spread', 'rest']],
    ]).evaluate();
    expect(ce.symbol('g').type.toString()).toBe(
      '(a: unknown, any*) -> integer'
    );
  });

  test('a rest-only definition has an all-variadic signature', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'f',
      ce.box(['Function', ['Length', 'args'], ['Spread', 'args']])
    );
    expect(ce.symbol('f').type.toString()).toBe('(any*) -> integer');
  });

  test('call arities on the box route', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'f',
      ce.box(['Function', ['Length', 'rest'], 'a', ['Spread', 'rest']])
    );
    expect(ce.box(['f', 1]).evaluate().toString()).toBe('0');
    expect(ce.box(['f', 1, 2]).evaluate().toString()).toBe('1');
    expect(ce.box(['f', 1, 2, 3, 4]).evaluate().toString()).toBe('3');
  });

  test('a type-strict definition accepts the variadic tail and curries a short call', () => {
    // An annotated fixed parameter turns apply-time validation on. The tail
    // stays unchecked (a rest parameter is `any*`), so extra arguments are
    // accepted.
    const ce = new ComputeEngine();
    ce.assign(
      'g',
      ce.box([
        'Function',
        ['Length', 'rest'],
        ['Typed', 'a', "'integer'"],
        ['Spread', 'rest'],
      ])
    );
    expect(ce.symbol('g').type.toString()).toBe(
      '(a: integer, any*) -> integer'
    );
    expect(ce.box(['g', 1]).evaluate().toString()).toBe('0');
    expect(ce.box(['g', 1, 2, 3]).evaluate().toString()).toBe('2');
    // A call with fewer arguments than the fixed parameters is a partial
    // application, as for a literal that annotates nothing (CE-1264).
    expect(ce.box(['g']).type.toString()).toBe('function');
    expect(
      ce
        .box(['Apply', ['g'], 1, 2, 3])
        .evaluate()
        .toString()
    ).toBe('2');
  });

  test('a declared signature must be variadic where the literal is', () => {
    const literal = () =>
      ce.box(['Function', ['Length', 'rest'], 'a', ['Spread', 'rest']]);
    let ce = new ComputeEngine();
    ce.declare('f', '(integer, any*) -> integer');
    expect(() => ce.assign('f', literal())).not.toThrow();

    ce = new ComputeEngine();
    ce.declare('f', '(integer, integer) -> integer');
    expect(() => ce.assign('f', literal())).toThrow(/1 or more/);

    // `any+` requires a non-empty tail; a rest parameter admits an empty one.
    ce = new ComputeEngine();
    ce.declare('f', '(integer, any+) -> integer');
    expect(() => ce.assign('f', literal())).toThrow(/1 or more/);
  });

  test('the operand descriptor marks the rest parameter', () => {
    const ce = new ComputeEngine();
    const s = describeOperand(
      ce.box(['Function', ['Length', 'rest'], 'a', ['Spread', 'rest']])
    ).structureOf?.();
    expect(s?.kind).toBe('function-literal');
    if (s?.kind === 'function-literal') {
      expect(s.parameters).toEqual([
        { name: 'a' },
        { name: 'rest', rest: true },
      ]);
    }
  });

  test('Epsil: the equation form accepts a rest parameter', () => {
    expect(epsilValue('h(a, ...rest) = Length(rest)\nh(1, 2, 3)')).toBe('2');
    expect(epsilValue('h(a, ...rest) = Length(rest)\nh(1)')).toBe('0');
    expect(epsilValue('h(...all) = Length(all)\nh(1, 2, 3)')).toBe('3');
  });

  test('Epsil: the `function` form accepts a rest parameter', () => {
    expect(
      epsilValue('function h(a, ...rest) { Length(rest) }\nh(1, 2, 3, 4)')
    ).toBe('3');
  });

  test('Epsil: a named definition behaves like the equivalent lambda', () => {
    const named = epsilValue('h(a, ...rest) = Length(rest)\nh(1, 2, 3)');
    const lambda = epsilValue(
      'let h = (a, ...rest) => Length(rest)\nh(1, 2, 3)'
    );
    expect(named).toBe(lambda);
  });

  test('Epsil: a definition with a rest parameter and literal clauses dispatches', () => {
    expect(
      programValue(
        'h(0, ...rest) = 0\nh(n, ...rest) = Length(rest)\n(h(0, 9, 9), h(5, 9, 9), h(5))'
      )
    ).toBe('(0, 2, 0)');
  });

  test.each([
    'h(a, ...rest) = length(rest)',
    'h(...all) = length(all)',
    'function h(a, ...rest) {length(rest)}',
  ])('Epsil round-trips the named form %p', (source) => {
    const [ast, diagnostics] = parseEpsil(source);
    expect(diagnostics).toEqual([]);
    const text = serializeEpsil(ast as MathJsonExpression);
    expect(text).toBe(source);
    expect(stripOffsets(parseEpsil(text)[0])).toEqual(stripOffsets(ast));
  });

  test('Epsil rejects a misplaced or malformed spread in a definition head', () => {
    // The same diagnostic the mapsto parameter list reports, and the same
    // recovery: the spread is dropped, the other parameters survive.
    const [ast, diagnostics] = parseEpsil('h(a, ...rest, b) = a');
    expect(diagnostics.map((d) => d.message)).toEqual([['symbol-expected']]);
    expect(stripOffsets(operand(ast, 1)!)).toEqual({
      fn: [
        'DefineFunction',
        { sym: 'h' },
        { fn: ['Function', { sym: 'a' }, { sym: 'a' }, { sym: 'b' }] },
      ],
    });
    expect(parseEpsil('h(...1) = 2')[1].map((d) => d.message)).toEqual([
      ['symbol-expected'],
    ]);
    expect(
      parseEpsil('h(a, ...rest: integer) = a')[1].map((d) => d.message)
    ).toEqual([['symbol-expected']]);
  });
});

describe('Rest parameter — signature markers on named definitions', () => {
  /** The marker signature text an Epsil definition lowered, or `undefined`. */
  function markerOf(source: string): string | undefined {
    const [ast, diagnostics] = parseEpsil(source);
    expect(diagnostics).toEqual([]);
    const found = JSON.stringify(ast).match(/"str":"(\([^"]*)"/);
    return found?.[1];
  }

  // A definition that carries an effect specifier or a type-parameter clause
  // lowers a FULL SIGNATURE marker mirroring its parameter list. The rest
  // parameter has no positional slot there either: it is the variadic tail.

  test('a generic definition states the tail, not an extra fixed slot', () => {
    expect(markerOf('function h<T>(x: T, ...rest) -> T { x }')).toBe(
      '(x: T, any*) -> T where T'
    );
  });

  test('an effect-annotated definition states the tail', () => {
    expect(markerOf('function h(x, ...rest) scope -> integer { x }')).toBe(
      '(x: unknown, any*) scope -> integer'
    );
    expect(markerOf('h(x, ...rest) scope -> integer = x')).toBe(
      '(x: unknown, any*) scope -> integer'
    );
  });

  test('a generic definition with a rest parameter accepts any tail length', () => {
    expect(epsilValue('function h<T>(x: T, ...rest) -> T { x }\nh(1)')).toBe(
      '1'
    );
    expect(
      epsilValue('function h<T>(x: T, ...rest) -> T { x }\nh(1, 2, 3)')
    ).toBe('1');
  });

  test('an effect-annotated definition accepts any tail length, both forms', () => {
    expect(
      epsilValue(
        'function h(a, ...rest) pure -> integer { Length(rest) }\n(h(1), h(1, 2, 3))'
      )
    ).toBe('(0, 2)');
    expect(
      epsilValue(
        'h(a, ...rest) scope -> integer = Length(rest)\n(h(1), h(1, 2))'
      )
    ).toBe('(0, 1)');
  });
});

describe('Rest parameter — declared signatures', () => {
  const restLiteral = (ce: ComputeEngine) =>
    ce.box(['Function', ['Length', 'rest'], 'a', ['Spread', 'rest']]);

  /** Assign the one-fixed-parameter rest literal under `declared`; return the
   * thrown arity message, or `undefined` when the assignment was accepted. */
  function assignUnder(declared: string): string | undefined {
    const ce = new ComputeEngine();
    ce.declare('f', declared);
    try {
      ce.assign('f', restLiteral(ce));
      return undefined;
    } catch (e) {
      return (e as Error).message;
    }
  }

  test('a variadic declaration fits when the MINIMUM call arities agree', () => {
    // `(a, ...rest) => …` accepts one argument or more. So does `(unknown+)`:
    // no required argument, but a non-empty tail. Comparing `variadicMin` to
    // zero instead of comparing minimum arities refused this.
    expect(assignUnder('(unknown+) -> integer')).toBeUndefined();
    expect(assignUnder('(number+) -> integer')).toBeUndefined();
    expect(assignUnder('(integer, any*) -> integer')).toBeUndefined();
  });

  test('a variadic declaration with a different minimum does not fit', () => {
    // `(integer, any+)` and `(integer, integer, any*)` both need two arguments;
    // the literal promises only one.
    expect(assignUnder('(integer, any+) -> integer')).toMatch(
      /takes 1 or more parameter\(s\).*accepts 2 or more/s
    );
    expect(assignUnder('(integer, integer, any*) -> integer')).toMatch(
      /takes 1 or more parameter\(s\).*accepts 2 or more/s
    );
    // `(any*)` admits a zero-argument call, which the literal cannot serve.
    expect(assignUnder('(any*) -> integer')).toMatch(/accepts 0 or more/);
  });

  test('a fixed-arity declaration never fits a literal with a rest parameter', () => {
    expect(assignUnder('(integer, integer) -> integer')).toMatch(
      /accepts exactly 2/
    );
  });

  test('`(any+)` is refused by the ordinary any/unknown rule, not by arity', () => {
    // The arity check now passes; what remains is the pre-existing rule that
    // `any` is not assignable to an `unknown` parameter slot — a fixed literal
    // under `(any) -> integer` is refused in exactly the same way.
    const message = assignUnder('(any+) -> integer');
    expect(message).toBeDefined();
    expect(message).not.toMatch(/parameter\(s\)/);
    expect(message).toMatch(/not compatible with the type/);
  });

  test('a rest-only literal matches a declaration that admits an empty call', () => {
    const restOnly = ['Function', ['Length', 'rest'], ['Spread', 'rest']];
    let ce = new ComputeEngine();
    ce.declare('f', '(unknown*) -> integer');
    expect(() => ce.assign('f', ce.box(restOnly))).not.toThrow();
    ce = new ComputeEngine();
    ce.declare('f', '(unknown+) -> integer');
    expect(() => ce.assign('f', ce.box(restOnly))).toThrow(
      /takes 0 or more parameter\(s\)/
    );
  });

  test('the declared argument types are ascribed onto the FIXED parameters', () => {
    // A non-scalar declared type is stamped onto the parameter it governs, as
    // it is for a fixed-arity literal; the rest parameter is left alone.
    const ce = new ComputeEngine();
    ce.declare('g', '(list<integer>, any*) -> integer');
    ce.assign(
      'g',
      ce.box(['Function', ['Length', 'a'], 'a', ['Spread', 'rest']])
    );
    const stored = (
      ce.lookupDefinition('g') as { value?: { value?: { json: unknown } } }
    ).value?.value;
    // The body's `Length(a)` admits `+oo` (a list value can be an infinite
    // lazy list), so the declared `integer` result is ascribed onto it.
    expect(stored?.json).toEqual([
      'Function',
      ['Block', ['Typed', ['Length', 'a'], "'integer'"]],
      ['Typed', 'a', "'list<integer>'"],
      ['Spread', 'rest'],
    ]);
  });

  test('the Epsil clause route accepts a variadic declaration', () => {
    // `declare` then `define` is the prescribed form for a recursive
    // definition, and it stamps SCALAR declared types too, so the body reads
    // `a` as an integer here.
    expect(
      programValue(
        'let f: (integer, any*) -> integer\nf(a, ...rest) = a + Length(rest)\n(f(1), f(1, 2, 3))'
      )
    ).toBe('(1, 3)');
    expect(
      programValue(
        'let f: (any*) -> integer\nf(...rest) = Length(rest)\n(f(), f(1, 2))'
      )
    ).toBe('(0, 2)');
  });

  test('the clause route still refuses a fixed declaration', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'let f: (integer, integer) -> integer\nf(a, ...rest) = a\nf(1, 2)'
    );
    expect(JSON.stringify(r.diagnostics)).toContain(
      'invalid-clause-definition'
    );
  });
});

// A rest parameter always holds a finite tuple, so its length is a finite
// integer. `Length` and `Count` of a tuple are typed `integer`, with no
// infinite arm.
describe('Rest parameter — the length is finite', () => {
  /** Evaluate an Epsil program on the engine `ce`. */
  const run = (ce: ComputeEngine, source: string) =>
    ce.box(parseEpsil(source)[0] as MathJsonExpression).evaluate();

  test('the named definition `h(a, ...rest) = Length(rest)` is typed -> integer', () => {
    const ce = new ComputeEngine();
    run(ce, 'h(a, ...rest) = Length(rest)');
    expect(ce.symbol('h').type.toString()).toBe(
      '(a: unknown, any*) -> integer'
    );
    const call = ce.box(['h', 1, 2, 3]);
    const value = call.evaluate();
    expect(value.toString()).toBe('2');
    expect(value.type.matches(call.type)).toBe(true);
  });

  test('`Count(rest)` is typed -> integer', () => {
    const ce = new ComputeEngine();
    run(ce, 'h(...rest) = Count(rest)');
    expect(ce.symbol('h').type.toString()).toBe('(any*) -> integer');
  });

  // The rule holds only while the parameter keeps its arguments: a body that
  // assigns it can give it an unbounded collection.
  test.each([
    [
      'Block',
      ['Assign', 'xs', ['Range', 1, 'PositiveInfinity']],
      ['Length', 'xs'],
    ],
    ['Block', ['Assign', 'xs', ['Repeat', 1]], ['Count', 'xs']],
    // An assignment in a nested function.
    [
      'Block',
      ['Apply', ['Function', ['Assign', 'xs', ['Repeat', 1]]]],
      ['Length', 'xs'],
    ],
  ])('a rest parameter that the body assigns: %j', (...body) => {
    const ce = new ComputeEngine();
    const call = ce.box([
      'Apply',
      ['Function', body, ['Spread', 'xs']],
      1,
      2,
    ] as MathJsonExpression);
    expect(call.type.toString()).toBe('integer | signed_infinity');
    const value = call.evaluate();
    expect(value.toString()).toBe('+oo');
    expect(value.type.matches(call.type)).toBe(true);
  });

  test('the rest parameter is a list in the body', () => {
    const ce = new ComputeEngine();
    run(ce, 'k(...xs) = xs');
    expect(ce.symbol('k').type.toString()).toBe('(any*) -> list');
    const call = ce.box(['k', 1, 2]);
    const value = call.evaluate();
    expect(value.toString()).toBe('[1,2]');
    expect(value.type.matches(call.type)).toBe(true);
  });

  // `Count` is a collection operator and refuses a tuple; `Length` of a
  // tuple is its number of components
  // (`docs/plans/2026-11-29-tuple-as-value.md`, item 7 and D1).
  test.each([['Length', ['Tuple', 1, 2]]])(
    '%s of a tuple literal is an integer',
    (op, tuple) => {
      const ce = new ComputeEngine();
      const expr = ce.box([op, tuple] as MathJsonExpression);
      expect(expr.type.toString()).toBe('integer');
      expect(expr.evaluate().type.matches(expr.type)).toBe(true);
    }
  );

  test.each([
    ['Count', ['Tuple', 1, 2]],
    ['Count', ['Tuple']],
  ])('%s of a tuple literal is refused', (op, tuple) => {
    const ce = new ComputeEngine();
    const expr = ce.box([op, tuple] as MathJsonExpression);
    expect(expr.type.toString()).toBe('error');
  });

  test('Length of a symbol declared as a bare tuple is an integer, Count refuses it', () => {
    const ce = new ComputeEngine();
    ce.declare('t', 'tuple');
    expect(ce.box(['Length', 't']).type.toString()).toBe('integer');
    expect(ce.box(['Count', 't']).type.toString()).toBe('error');
  });
});

// A rest parameter collects its arguments into ONE tuple, so a call never
// maps over the arguments of the rest parameter: a list there is one element
// of the tuple. An untyped fixed parameter before the rest parameter binds
// a list whole. The static type of each call agrees with its value.
describe('Rest parameter — a call does not broadcast over the rest', () => {
  // `executeEpsil` declares the definitions of the program in the scope of
  // the engine, so a later `ce.box()` sees them.
  const run = (ce: ComputeEngine, source: string) => executeEpsil(ce, source);

  /** The value of `json` as a string, with the check that the value matches
   * the static type of the call. */
  const valueOf = (ce: ComputeEngine, json: unknown): string => {
    const call = ce.box(json as MathJsonExpression);
    const value = call.evaluate();
    expect(value.type.matches(call.type)).toBe(true);
    return value.toString();
  };

  test.each([
    [['h', ['List', 1, 2, 3]], '1', 'integer'],
    [['h', ['List', 1, 2], ['List', 3]], '2', 'integer'],
    [['h', 1, 2, 3], '3', 'integer'],
    [['k', ['List', 1, 2], 3], '([1,2], [3])', undefined],
    [['k', 1, ['List', 1, 2]], '(1, [[1,2]])', undefined],
    [['m', ['List', 1, 2]], '[[1,2]]', 'list'],
  ])('named definitions: %j is %s', (json, value, type) => {
    const ce = new ComputeEngine();
    run(ce, 'h(...xs) = Length(xs)\nk(a, ...xs) = (a, xs)\nm(...xs) = xs');
    expect(valueOf(ce, json)).toBe(value);
    if (type !== undefined)
      expect(ce.box(json as MathJsonExpression).type.toString()).toBe(type);
  });

  test('a list symbol with no value at the rest parameter is bound whole', () => {
    const ce = new ComputeEngine();
    run(ce, 'h(...xs) = Length(xs)\nk(a, ...xs) = (a, xs)');
    ce.declare('V', 'list<integer>');
    expect(valueOf(ce, ['h', 'V'])).toBe('1');
    expect(valueOf(ce, ['k', 1, 'V'])).toBe('(1, [V])');
    // At the untyped fixed parameter, `V` binds whole too.
    expect(valueOf(ce, ['k', 'V', 1])).toBe('(V, [1])');
  });

  test('the Epsil route', () => {
    expect(epsilValue('h(...xs) = Length(xs)\nh([1, 2, 3])')).toBe('1');
    expect(epsilValue('h(...xs) = Length(xs)\nh([1, 2], [3])')).toBe('2');
    expect(epsilValue('let h = (...xs) => Length(xs)\nh([1, 2, 3])')).toBe('1');
  });

  test('a declared variadic signature', () => {
    const ce = new ComputeEngine();
    ce.declare('e', '(any*) -> integer');
    ce.assign(
      'e',
      ce.box(['Function', ['Length', 'rest'], ['Spread', 'rest']])
    );
    ce.declare('d', '(integer, any*) -> integer');
    ce.assign(
      'd',
      ce.box([
        'Function',
        ['Add', 'a', ['Length', 'rest']],
        'a',
        ['Spread', 'rest'],
      ])
    );
    expect(valueOf(ce, ['e', ['List', 1, 2, 3]])).toBe('1');
    expect(valueOf(ce, ['e', ['List', 1, 2], ['List', 3]])).toBe('2');
    // A list at the parameter declared `integer` is an error.
    expect(valueOf(ce, ['d', ['List', 1, 2], ['List', 3]])).toBe(
      'Error(ErrorCode("incompatible-type", "integer", "vector<integer^2>"), [1,2])'
    );
  });

  test('Apply of a function literal with a rest parameter', () => {
    const ce = new ComputeEngine();
    expect(
      valueOf(ce, [
        'Apply',
        ['Function', ['Length', 'xs'], ['Spread', 'xs']],
        ['List', 1, 2, 3],
      ])
    ).toBe('1');
  });

  test('Apply of a function literal with a rest parameter, a list at the fixed parameter', () => {
    // The untyped fixed parameter binds the list whole.
    const ce = new ComputeEngine();
    expect(
      valueOf(ce, [
        'Apply',
        ['Function', ['Tuple', 'a', ['Length', 'xs']], 'a', ['Spread', 'xs']],
        ['List', 1, 2],
        ['List', 3, 4],
        5,
      ])
    ).toBe('([1,2], 2)');
  });

  test('a rest-parameter callback of Map takes each element whole', () => {
    const ce = new ComputeEngine();
    expect(
      valueOf(ce, [
        'Map',
        ['Function', ['Length', 'xs'], ['Spread', 'xs']],
        ['List', ['List', 1, 2], ['List', 3]],
      ])
    ).toBe('[1,1]');
    // A named function with a rest parameter, as the callback: each row is
    // one element of the tuple, and the type says so (it was typed as a
    // list of lists).
    run(ce, 'h(...xs) = Length(xs)');
    const named = ce.box([
      'Map',
      'h',
      ['List', ['List', 1, 2], ['List', 3]],
    ] as MathJsonExpression);
    expect(named.type.toString()).toBe('list<integer>');
    expect(
      valueOf(ce, ['Map', 'h', ['List', ['List', 1, 2], ['List', 3]]])
    ).toBe('[1,1]');
    // `(a, ...xs)` accepts the one argument `Map` supplies.
    expect(
      valueOf(ce, [
        'Map',
        ['Function', ['Tuple', 'a', 'xs'], 'a', ['Spread', 'xs']],
        ['List', 1, 2],
      ])
    ).toBe('[(1, []),(2, [])]');
  });

  test('compiled JavaScript gives the same value or refuses', () => {
    const ce = new ComputeEngine();
    run(ce, 'h(...xs) = Length(xs)\nk(a, ...xs) = a + Length(xs)');
    for (const json of [
      ['h', ['List', 'x', 2, 3]],
      ['h', ['List', 'x', 2], ['List', 3]],
      ['k', ['List', 'x', 2], 3],
      [
        'Apply',
        ['Function', ['Length', 'xs'], ['Spread', 'xs']],
        ['List', 'x', 2, 3],
      ],
    ]) {
      const expr = ce.box(json as MathJsonExpression);
      const compiled = compile(expr);
      const interpreted = expr.subs({ x: 5 }).evaluate();
      if (compiled.success)
        expect(compiled.run({ x: 5 })).toEqual(interpreted.json);
    }
  });
});

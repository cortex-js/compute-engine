import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

//
// `Declare` with a `Tuple` pattern in the name position — the engine form
// behind Epsil destructuring declarations (`let (x, y) = t`). The pattern is
// held raw (canonicalizing it would bind the about-to-be-declared names);
// each component declares in the current scope. Shape mismatches yield an
// incompatible-type error value and bind nothing else.
//

const attrs = (value: unknown, constant = false) =>
  [
    'Dictionary',
    ['KeyValuePair', { sym: 'value' }, value],
    ...(constant ? [['KeyValuePair', { sym: 'constant' }, 'True']] : []),
  ] as any;

describe('Declare with a Tuple pattern', () => {
  test('binds each component (box route)', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box(['Declare', ['Tuple', 'x', 'y'], attrs(['Tuple', 3, 4])])
      .evaluate();
    expect(r.toString()).toBe('(3, 4)');
    expect(ce.parse('x + y').evaluate().isSame(7)).toBe(true);
  });

  test('a symbol value resolves to its tuple before splicing', () => {
    const ce = new ComputeEngine();
    ce.assign('p', ce.box(['Tuple', 3, 4]));
    ce.box(['Declare', ['Tuple', 'x', 'y'], attrs('p')]).evaluate();
    expect(ce.parse('10x + y').evaluate().isSame(34)).toBe(true);
  });

  test('nested patterns and `_` wildcards', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Declare',
      ['Tuple', ['Tuple', 'a', 'b'], '_', 'c'],
      attrs(['Tuple', ['Tuple', 1, 2], 99, 5]),
    ]).evaluate();
    expect(ce.parse('a + b + c').evaluate().isSame(8)).toBe(true);
  });

  test('constant attribute freezes every binding', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Declare',
      ['Tuple', 'x', 'y'],
      attrs(['Tuple', 3, 4], true),
    ]).evaluate();
    // Engine-level assignment to a constant throws (the Epsil runtime
    // surfaces this as a `runtime-error` diagnostic).
    expect(() => ce.box(['Assign', 'x', 9]).evaluate()).toThrow();
    expect(ce.symbol('x').evaluate().isSame(3)).toBe(true);
  });

  test('constant attribute freezes every local of a block, nested patterns included', () => {
    const ce = new ComputeEngine();
    const block = (target: string) =>
      ce.box([
        'Block',
        [
          'Declare',
          ['Tuple', ['Tuple', 'a', 'c'], '_', 'b'],
          attrs(['Tuple', ['Tuple', 1, 3], 99, 2], true),
        ],
        ['Assign', target, 5],
        target,
      ]);
    for (const target of ['a', 'b', 'c'])
      expect(() => block(target).evaluate()).toThrow(/constant/);
    const read = ce.box([
      'Block',
      ['Declare', ['Tuple', 'a', 'b'], attrs(['Tuple', 1, 2], true)],
      ['Add', 'a', 'b'],
    ]);
    expect(read.evaluate().json).toBe(3);
  });

  test('a length mismatch is an error value', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box(['Declare', ['Tuple', 'x', 'y', 'z'], attrs(['Tuple', 1, 2])])
      .evaluate();
    expect(r.isValid).toBe(false);
    expect(r.toString()).toContain('incompatible-type');
  });

  test('a non-tuple value is an error value', () => {
    const ce = new ComputeEngine();
    const r = ce.box(['Declare', ['Tuple', 'x', 'y'], attrs(5)]).evaluate();
    expect(r.isValid).toBe(false);
    expect(r.toString()).toContain('incompatible-type');
  });

  test('a shape mismatch NESTED under a bound sibling declares nothing', () => {
    // The whole pattern is matched before anything is declared, so the
    // `(b, c)` mismatch stops `a` from being declared too.
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Declare',
        ['Tuple', 'a', ['Tuple', 'b', 'c']],
        attrs(['Tuple', 1, 5]),
      ])
      .evaluate();
    expect(r.isValid).toBe(false);
    expect(ce.symbol('a').evaluate().symbol).toBe('a');
  });

  test('a pattern without a value is a static error', () => {
    const ce = new ComputeEngine();
    const r = ce.box(['Declare', ['Tuple', 'x', 'y']]).evaluate();
    expect(r.operator).toBe('Error');
    expect(r.toString()).toContain('declaration-without-value');
  });
});

//
// The POSITIONAL value form — `Declare(pattern, type, value)`, the same
// `(symbol, type?, value?, attributes?)` signature a symbol name uses, with
// `"unknown"` as the no-annotation filler in the type slot. The tuple path
// used to read the value ONLY from the attributes dictionary, so a positional
// value declared nothing at all and the statement silently evaluated to
// `Declare(…)` — while the compiler (which reads either shape) computed the
// right answer. Both forms now go through ONE operand resolution.
//
describe('Declare with a Tuple pattern: the positional value operand', () => {
  test('a positional tuple value binds each component (box route)', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Block',
        ['Declare', ['Tuple', 'x', 'y'], { str: 'unknown' }, ['Tuple', 3, 4]],
        ['Add', ['Multiply', 10, 'x'], 'y'],
      ])
      .evaluate();
    expect(r.isSame(34)).toBe(true);
  });

  test('the declaration evaluates to the tuple value', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Declare',
        ['Tuple', 'x', 'y'],
        { str: 'unknown' },
        ['Tuple', 3, 4],
      ])
      .evaluate();
    expect(r.toString()).toBe('(3, 4)');
    expect(ce.parse('10x + y').evaluate().isSame(34)).toBe(true);
  });

  test('a positional symbol value resolves to its tuple before splicing', () => {
    const ce = new ComputeEngine();
    ce.assign('p', ce.box(['Tuple', 3, 4]));
    ce.box([
      'Declare',
      ['Tuple', 'x', 'y'],
      { str: 'unknown' },
      'p',
    ]).evaluate();
    expect(ce.parse('10x + y').evaluate().isSame(34)).toBe(true);
  });

  test('nested patterns and `_` wildcards, positionally', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Block',
        [
          'Declare',
          ['Tuple', ['Tuple', 'a', 'b'], '_', 'c'],
          { str: 'unknown' },
          ['Tuple', ['Tuple', 1, 2], 99, 5],
        ],
        ['Add', 'a', 'b', 'c'],
      ])
      .evaluate();
    expect(r.isSame(8)).toBe(true);
  });

  test('a positional shape mismatch still fails fast', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Declare',
        ['Tuple', 'x', 'y', 'z'],
        { str: 'unknown' },
        ['Tuple', 1, 2],
      ])
      .evaluate();
    expect(r.isValid).toBe(false);
    expect(r.toString()).toContain('incompatible-type');
    // Nothing was declared: the whole pattern is matched before any write.
    expect(ce.symbol('x').evaluate().symbol).toBe('x');
  });

  test('a positional non-tuple value is an error value', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box(['Declare', ['Tuple', 'x', 'y'], { str: 'unknown' }, 5])
      .evaluate();
    expect(r.isValid).toBe(false);
    expect(r.toString()).toContain('incompatible-type');
  });

  test('a positional value wins over an attributes `value` (as for a symbol)', () => {
    // The precedence the scalar path already has: `Declare(a, "unknown", 5,
    // {value -> 99})` binds 5.
    const scalar = new ComputeEngine();
    expect(
      scalar
        .box([
          'Declare',
          'a',
          { str: 'unknown' },
          5,
          ['Dictionary', ['KeyValuePair', 'value', 99]],
        ])
        .evaluate()
        .isSame(5)
    ).toBe(true);

    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Block',
        [
          'Declare',
          ['Tuple', 'x', 'y'],
          { str: 'unknown' },
          ['Tuple', 3, 4],
          ['Dictionary', ['KeyValuePair', 'value', ['Tuple', 7, 8]]],
        ],
        ['Add', ['Multiply', 10, 'x'], 'y'],
      ])
      .evaluate();
    expect(r.isSame(34)).toBe(true);
  });

  test('the `constant` attribute still applies with a positional value', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Declare',
      ['Tuple', 'x', 'y'],
      { str: 'unknown' },
      ['Tuple', 3, 4],
      ['Dictionary', ['KeyValuePair', 'constant', 'True']],
    ]).evaluate();
    expect(() => ce.box(['Assign', 'x', 9]).evaluate()).toThrow();
    expect(ce.symbol('x').evaluate().isSame(3)).toBe(true);
  });

  test('a scalar positional declaration is unchanged', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box(['Block', ['Declare', 'a', { str: 'unknown' }, 5], ['Add', 'a', 1]])
      .evaluate();
    expect(r.isSame(6)).toBe(true);
  });

  test('a type in the type slot applies to each name (PINNED, not endorsed)', () => {
    // No route emits this — the Epsil surface rejects a `:` annotation on a
    // destructuring `let`, and `"unknown"` is the filler the positional form
    // needs. Recorded so a change is deliberate: the type reaches every bound
    // name, exactly as it does for a symbol name, so a type describing the
    // WHOLE tuple is an error value (not a silently-skipped declaration).
    const ok = new ComputeEngine();
    ok.box([
      'Declare',
      ['Tuple', 'x', 'y'],
      { str: 'integer' },
      ['Tuple', 3, 4],
    ]).evaluate();
    expect(ok.symbol('x').type.toString()).toBe('integer');

    const bad = new ComputeEngine();
    const r = bad
      .box([
        'Declare',
        ['Tuple', 'x', 'y'],
        { str: 'tuple<integer, integer>' },
        ['Tuple', 3, 4],
      ])
      .evaluate();
    expect(r.isValid).toBe(false);
    expect(r.toString()).toContain('incompatible-type');
  });

  test('a leaf that does not fit the type declares NOTHING (second leaf)', () => {
    // The declared type applies to each name, so `4.5` fails at `y`. That
    // failure is found before anything is written: `x` must not be left bound
    // — the same fail-fast a shape mismatch has always had.
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Declare',
        ['Tuple', 'x', 'y'],
        { str: 'integer' },
        ['Tuple', 3, 4.5],
      ])
      .evaluate();
    expect(r.isValid).toBe(false);
    expect(r.toString()).toContain('incompatible-type');
    // The blamed name is the offending one, not the first one.
    expect(r.toString()).toContain('"y"');
    expect(ce.box('x').evaluate().symbol).toBe('x');
    expect(ce.box('y').evaluate().symbol).toBe('y');
  });

  test('a leaf that does not fit the type declares NOTHING (first leaf)', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Declare',
        ['Tuple', 'x', 'y'],
        { str: 'integer' },
        ['Tuple', 3.5, 4],
      ])
      .evaluate();
    expect(r.isValid).toBe(false);
    expect(r.toString()).toContain('"x"');
    expect(ce.box('x').evaluate().symbol).toBe('x');
    expect(ce.box('y').evaluate().symbol).toBe('y');
  });

  test('a failing leaf NESTED under bound siblings declares nothing', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Declare',
        ['Tuple', 'a', ['Tuple', 'b', 'c']],
        { str: 'integer' },
        ['Tuple', 1, ['Tuple', 2, 3.5]],
      ])
      .evaluate();
    expect(r.isValid).toBe(false);
    expect(r.toString()).toContain('"c"');
    expect(ce.box('a').evaluate().symbol).toBe('a');
    expect(ce.box('b').evaluate().symbol).toBe('b');
    expect(ce.box('c').evaluate().symbol).toBe('c');
  });

  test('every leaf fitting the type binds them all', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Declare',
        ['Tuple', 'x', 'y'],
        { str: 'integer' },
        ['Tuple', 3, 4],
      ])
      .evaluate();
    expect(r.toString()).toBe('(3, 4)');
    expect(ce.box('x').evaluate().isSame(3)).toBe(true);
    expect(ce.box('y').evaluate().isSame(4)).toBe(true);
    expect(ce.symbol('x').type.toString()).toBe('integer');
    expect(ce.symbol('y').type.toString()).toBe('integer');
  });

  test('the Epsil surface route (dictionary form) still binds', () => {
    // `let (a, b) = (1, 2)` emits the trailing-attributes shape; the surface
    // language must be unaffected by the positional-form fix.
    const { executeEpsil } = require('../../../src/epsil/execute-epsil');
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let (a, b) = (1, 2)');
    expect(ce.parse('10a + b').evaluate().isSame(12)).toBe(true);
  });
});

//
// `Assign` with a `Tuple` pattern in the target position — the engine form
// behind Epsil destructuring assignments (`(x, y) := t`). Same pattern
// grammar as the declaration form, but it WRITES existing bindings, so the
// targets keep their identity and their declared type. The RHS is evaluated
// once, up front, before any target is written — that is what makes a swap a
// swap.
//
describe('Assign with a Tuple pattern', () => {
  test('writes each target (box route)', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 1);
    ce.assign('b', 2);
    const r = ce
      .box(['Assign', ['Tuple', 'a', 'b'], ['Tuple', 'b', 'a']])
      .evaluate();
    expect(r.toString()).toBe('(2, 1)');
    expect(ce.symbol('a').evaluate().isSame(2)).toBe(true);
    expect(ce.symbol('b').evaluate().isSame(1)).toBe(true);
  });

  test('the RHS is evaluated before any target is written (swap)', () => {
    // The whole point: a per-leaf rewrite `a = b; b = a` would give (2, 2).
    const ce = new ComputeEngine();
    ce.assign('a', 1);
    ce.assign('b', 2);
    ce.assign('c', 3);
    ce.box([
      'Assign',
      ['Tuple', 'a', 'b', 'c'],
      ['Tuple', 'c', 'a', 'b'],
    ]).evaluate();
    expect(ce.box(['Tuple', 'a', 'b', 'c']).evaluate().toString()).toBe(
      '(3, 1, 2)'
    );
  });

  test('the pattern is held RAW through canonicalization', () => {
    // Canonicalizing the target would fold a single-letter name into the
    // library constant of that name — `i` into `ImaginaryUnit` — and the
    // assignment would write the wrong thing (or nothing).
    const ce = new ComputeEngine();
    const e = ce.box(['Assign', ['Tuple', 'i', 'j'], ['Tuple', 1, 2]]);
    expect(e.json).toEqual(['Assign', ['Tuple', 'i', 'j'], ['Tuple', 1, 2]]);
  });

  test('nested patterns and `_` wildcards', () => {
    const ce = new ComputeEngine();
    for (const n of ['a', 'b', 'c']) ce.assign(n, 0);
    ce.box([
      'Assign',
      ['Tuple', ['Tuple', 'a', 'b'], '_', 'c'],
      ['Tuple', ['Tuple', 1, 2], 99, 5],
    ]).evaluate();
    expect(ce.parse('a + b + c').evaluate().isSame(8)).toBe(true);
  });

  test('a length mismatch is an error value, and writes nothing', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 1);
    ce.assign('y', 2);
    const r = ce
      .box(['Assign', ['Tuple', 'x', 'y'], ['Tuple', 1, 2, 3]])
      .evaluate();
    expect(r.isValid).toBe(false);
    expect(r.toString()).toContain('incompatible-type');
    expect(ce.symbol('x').evaluate().isSame(1)).toBe(true);
  });

  test('a non-tuple value is an error value', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 1);
    ce.assign('y', 2);
    const r = ce.box(['Assign', ['Tuple', 'x', 'y'], 5]).evaluate();
    expect(r.isValid).toBe(false);
    expect(r.toString()).toContain('incompatible-type');
  });

  test('a shape mismatch NESTED under a bound sibling writes nothing', () => {
    // Two-phase: the whole pattern is matched before anything is written, so
    // the `(b, c)` mismatch stops `a` from being written too. (When matching
    // and binding shared one pass, `a` was already 1 by the time the nested
    // level was checked.)
    const ce = new ComputeEngine();
    for (const n of ['a', 'b', 'c']) ce.assign(n, 0);
    const r = ce
      .box(['Assign', ['Tuple', 'a', ['Tuple', 'b', 'c']], ['Tuple', 1, 5]])
      .evaluate();
    expect(r.isValid).toBe(false);
    expect(ce.symbol('a').evaluate().isSame(0)).toBe(true);
  });

  test('a value that does not fit a target type is an error value', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'integer');
    ce.declare('y', 'integer');
    ce.assign('x', 1);
    ce.assign('y', 2);
    // A value DIFFERENT from `x`'s current one, so the assertion below cannot
    // pass by accident.
    const r = ce
      .box(['Assign', ['Tuple', 'x', 'y'], ['Tuple', 99, { str: 'oops' }]])
      .evaluate();
    expect(r.isValid).toBe(false);
    expect(r.toString()).toContain('incompatible-type');
    // ATOMIC, like a shape mismatch (above): every leaf is validated against
    // its target's existing binding before the first write, so `x` keeps its
    // OLD value. (Assignment failure preserves prior values — unlike the
    // destructuring `let`, where the names simply stay unbound.) This test used
    // to pin the opposite: `x` was already 99 by the time `y` was rejected.
    expect(ce.symbol('x').evaluate().isSame(1)).toBe(true);
  });

  test('a second-leaf type failure blames it and preserves the first', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'integer');
    ce.declare('y', 'integer');
    ce.assign('x', 1);
    ce.assign('y', 2);
    const r = ce
      .box(['Assign', ['Tuple', 'x', 'y'], ['Tuple', 7, 4.5]])
      .evaluate();
    expect(r.isValid).toBe(false);
    // The BLAMED name is the offending leaf, not the first one — the same
    // diagnostic the sequential write produced.
    expect(r.toString()).toBe(
      'Error(ErrorCode("incompatible-type", "integer", "4.5"), "y")'
    );
    expect(ce.symbol('x').evaluate().isSame(1)).toBe(true);
    expect(ce.symbol('y').evaluate().isSame(2)).toBe(true);
  });

  test('a FIRST-leaf type failure preserves both targets', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'integer');
    ce.declare('y', 'integer');
    ce.assign('x', 1);
    ce.assign('y', 2);
    const r = ce
      .box(['Assign', ['Tuple', 'x', 'y'], ['Tuple', 4.5, 7]])
      .evaluate();
    expect(r.isValid).toBe(false);
    expect(r.toString()).toContain('"x"');
    expect(ce.symbol('x').evaluate().isSame(1)).toBe(true);
    expect(ce.symbol('y').evaluate().isSame(2)).toBe(true);
  });

  test('a nested pattern with a failing inner leaf preserves every target', () => {
    const ce = new ComputeEngine();
    for (const n of ['a', 'b', 'c']) {
      ce.declare(n, 'integer');
      ce.assign(n, 0);
    }
    const r = ce
      .box([
        'Assign',
        ['Tuple', 'a', ['Tuple', 'b', 'c']],
        ['Tuple', 1, ['Tuple', 2, 3.5]],
      ])
      .evaluate();
    expect(r.isValid).toBe(false);
    expect(r.toString()).toContain('"c"');
    expect(ce.symbol('a').evaluate().isSame(0)).toBe(true);
    expect(ce.symbol('b').evaluate().isSame(0)).toBe(true);
    expect(ce.symbol('c').evaluate().isSame(0)).toBe(true);
  });

  test('a `const` target in second position writes nothing', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 1);
    ce.declare('b', { value: 2, isConstant: true });
    // A constant target is rejected by a THROW on the host route, exactly as
    // the scalar `b := 20` is — the pre-pass does not change the channel, only
    // the timing.
    expect(() =>
      ce.box(['Assign', ['Tuple', 'a', 'b'], ['Tuple', 10, 20]]).evaluate()
    ).toThrow('Cannot assign a value to the constant `b`');
    expect(ce.symbol('a').evaluate().isSame(1)).toBe(true);
    expect(ce.symbol('b').evaluate().isSame(2)).toBe(true);
  });

  test('the success path and the swap are unaffected by the pre-pass', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'integer');
    ce.declare('y', 'integer');
    ce.assign('x', 1);
    ce.assign('y', 2);
    const r = ce
      .box(['Assign', ['Tuple', 'x', 'y'], ['Tuple', 'y', 'x']])
      .evaluate();
    expect(r.toString()).toBe('(2, 1)');
    expect(ce.symbol('x').evaluate().isSame(2)).toBe(true);
    expect(ce.symbol('y').evaluate().isSame(1)).toBe(true);
  });

  test('the Epsil route: a rejected leaf leaves the first target alone', () => {
    const { executeEpsil } = require('../../../src/epsil/execute-epsil');
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      'let x: integer = 1\nlet y: integer = 2\n(x, y) := (7, 4.5)'
    );
    // The rejected final assignment remains the error value, and the static
    // diagnostic names its failing leaf before either target is written.
    expect(r.value.isValid).toBe(false);
    expect(r.value.toString()).toBe(
      'Error(ErrorCode("assignment-type-mismatch", "y", "integer", "4.5"))'
    );
    expect(r.diagnostics.map((d: any) => d.message[3])).toEqual([
      'assignment-type-mismatch',
    ]);
    expect(ce.symbol('x').evaluate().isSame(1)).toBe(true);
    expect(ce.symbol('y').evaluate().isSame(2)).toBe(true);
  });

  test('it is a `scope` effect, typed by the RHS', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 1);
    ce.assign('b', 2);
    const e = ce.box(['Assign', ['Tuple', 'a', 'b'], ['Tuple', 'b', 'a']]);
    expect([...(e.effects ?? [])]).toEqual(['scope']);
    expect(e.type.toString()).toBe('tuple<integer, integer>');
  });

  test('the `ce.function` route agrees with the box route', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 1);
    ce.assign('b', 2);
    const r = ce
      .function('Assign', [
        ce.function('Tuple', [ce.symbol('a'), ce.symbol('b')]),
        ce.function('Tuple', [ce.symbol('b'), ce.symbol('a')]),
      ])
      .evaluate();
    expect(r.toString()).toBe('(2, 1)');
    expect(ce.symbol('a').evaluate().isSame(2)).toBe(true);
  });
});

//
// Compilation: a destructuring declare with a LITERAL tuple value desugars to
// per-leaf declares (each element bound once, in order — observationally
// identical to the interpreter). A non-literal value or a shape mismatch
// fails closed so the engine falls back to the interpreter. Regression:
// the pattern used to compile as a single `let _ = …`, silently yielding NaN
// behind `success: true`.
//
describe('Declare with a Tuple pattern: compilation', () => {
  const {
    compile,
  } = require('../../../src/compute-engine/compilation/compile-expression');
  const { parseEpsil } = require('../../../src/epsil/parse-epsil');
  const strip = (x: any) =>
    JSON.parse(
      JSON.stringify(x, (k, v) => (k === 'sourceOffsets' ? undefined : v))
    );
  const boxed = (src: string) => {
    const ce = new ComputeEngine();
    const [ast] = parseEpsil(src);
    return ce.box(strip(ast));
  };

  test('a shape mismatch fails closed', () => {
    const r = compile(boxed('do { let (x, y, z) = (1, 2); 0 }'));
    expect(r?.success).toBe(false);
  });

  test('a destructuring declare in VALUE position fails closed', () => {
    // The rewrite ends on the last leaf's declare, whose value is that leaf's,
    // not the tuple's. Refused EXPLICITLY: it used to be desugared here too
    // and fail closed only because `return let b = 4` is a syntax error. A
    // block whose last statement is a `Declare` has the value `Nothing`.
    const expr = boxed('do { let a = 1; let (x, y) = (3, 4) }');
    expect(compile(expr)?.success).toBe(false);
    expect(expr.evaluate().toString()).toBe('"Nothing"');
  });

  test('a scalar assignment still compiles', () => {
    const r = compile(boxed('do { let x = 1; x := 42; x }'));
    expect(r?.success).toBe(true);
    expect(r!.run!()).toBe(42);
  });
});

//
// A destructuring ASSIGNMENT lowers to per-leaf temporaries followed by
// per-leaf writes: `(a, b) := (b, a + b)` ⟶ `let _tv1 = b; let _tv2 = a + b;
// a = _tv1; b = _tv2`. The temporaries are what make it sound — the targets
// already exist, so the naive per-leaf rewrite `a = b; b = a` would read the
// `a` it just clobbered. Regression: a tuple target used to compile as
// `_ = …`, leaving every target at its old value behind `success: true`.
//
describe('Assign with a Tuple pattern: compilation', () => {
  const {
    compile,
  } = require('../../../src/compute-engine/compilation/compile-expression');
  const { parseEpsil } = require('../../../src/epsil/parse-epsil');
  const strip = (x: any) =>
    JSON.parse(
      JSON.stringify(x, (k, v) => (k === 'sourceOffsets' ? undefined : v))
    );
  const boxed = (src: string) => {
    const ce = new ComputeEngine();
    ce.declare('_', 'real');
    const [ast] = parseEpsil(src);
    return ce.box(strip(ast));
  };

  test('a multi-statement loop body emits no `return` either', () => {
    // PRE-EXISTING bug, fixed by the same statement-list path: a shader loop
    // body compiled for its VALUE emitted `return <last statement>` inside
    // the loop. Nothing to do with destructuring — two scalar assigns hit it.
    const r = compile(
      boxed(
        'do { let a = 0; let b = 1; ' +
          'for k in 1..10 { a := a + k; b := b * 2 }; a }'
      ),
      { to: 'glsl' }
    );
    expect(r?.success).toBe(true);
    const code = r!.code as string;
    const loop = code.slice(code.indexOf('for ('), code.lastIndexOf('}'));
    expect(loop).not.toMatch(/\breturn\b/);
  });

  test('a destructuring assign in VALUE position fails closed', () => {
    // The rewrite ends on a write, whose value is one leaf's — not the
    // tuple's. A block's last statement is its value, so it is left alone and
    // fails closed rather than silently returning the wrong thing. A block
    // whose last statement is an `Assign` has the value `Nothing`.
    const expr = boxed('do { let a=1; let b=2; (a,b) := (b,a) }');
    expect(compile(expr)?.success).toBe(false);
    expect(expr.evaluate().toString()).toBe('"Nothing"');
  });

  test('any other non-symbol Assign target fails closed', () => {
    // A `Subscript` LHS (a sequence definition, kept raw by `Assign`'s
    // canonicalization) is the reachable shape. Regression: the generic
    // lowering emitted the silent no-op `_ = 5` behind `success: true` —
    // and in sloppy mode that write creates a stray global `_`.
    const ce = new ComputeEngine();
    const expr = ce.box([
      'Block',
      ['Assign', ['Subscript', { sym: 'L' }, 0], 5],
      42,
    ] as any);
    expect(compile(expr)?.success).toBe(false);
  });
});

//
// A `_` in the pattern of a destructuring statement skips a component. It is
// not an anonymous slot of the body around it: a `Function` literal with no
// parameter list, the form of an Epsil function with no parameters, takes its
// parameters from the free slots of its body (CE-2904).
//
describe('a `_` of a destructuring pattern in a function with no parameters', () => {
  const run = (source: string) =>
    executeEpsil(new ComputeEngine(), source).value?.json;

  test('a destructuring assignment', () => {
    expect(run('function f() { let a = 0; (a, _) := (1, 2); a }\nf()')).toBe(1);
  });

  test('a destructuring declaration', () => {
    expect(run('function f() { let (a, _) = (1, 2); a }\nf()')).toBe(1);
  });

  test('a nested pattern', () => {
    expect(
      run('function f() { let (a, (_, b)) = (1, (2, 3)); a + b }\nf()')
    ).toBe(4);
  });

  test('the index of a `for` loop', () => {
    expect(
      run(
        'function f() { let s = 0; for (k, _) in [(1, 2), (3, 4)] { s := s + k }; s }\nf()'
      )
    ).toBe(4);
  });

  test('the index of a comprehension', () => {
    expect(
      run('function f() { [k for (k, _) in [(1, 2), (3, 4)]] }\nf()')
    ).toEqual(['List', 1, 3]);
  });

  test('a membership test still reads its `_` as a slot', () => {
    // `Element` outside a loop or a comprehension is not an index clause.
    const ce = new ComputeEngine();
    const f = ce.box(['Function', ['Element', ['Tuple', '_', 1], 'Integers']]);
    expect(f.json).toEqual([
      'Function',
      ['Block', ['Element', ['Tuple', '_1', 1], 'Integers']],
      '_1',
    ]);
    // The body of a comprehension is not an index clause either.
    const g = ce.box([
      'Function',
      [
        'Comprehension',
        ['Element', ['Tuple', '_', 1], 'Integers'],
        ['Element', 'k', ['List', 1, 2]],
      ],
    ] as any);
    expect(g.json).toEqual([
      'Function',
      [
        'Block',
        [
          'Comprehension',
          ['Element', ['Tuple', '_1', 1], 'Integers'],
          ['Element', 'k', ['List', 1, 2]],
        ],
      ],
      '_1',
    ]);
  });

  test('a literal with no parameter list keeps a slot outside the pattern', () => {
    // The `_` of the pattern skips a component; the `_` of `a + _` is the
    // parameter of the literal.
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      [
        'Block',
        ['Declare', ['Tuple', 'a', '_'], 'unknown', ['Tuple', 1, 2]],
        ['Add', 'a', '_'],
      ],
    ] as any);
    expect(f.json).toEqual([
      'Function',
      [
        'Block',
        ['Declare', ['Tuple', 'a', '_'], 'unknown', ['Tuple', 1, 2]],
        ['Add', '_1', 'a'],
      ],
      '_1',
    ]);
    expect(ce.box(['Apply', f.json, 5] as any).evaluate().json).toBe(6);
  });
});

//
// A `_` of a `MatchCase` pattern is a wildcard, not an anonymous slot of the
// body around it (CE-2942). The operand of a `Pin` in the pattern is a value,
// and its slots are slots of the body.
//
describe('a `_` of a `match` pattern in a literal with no parameter list', () => {
  const ce = new ComputeEngine();

  test('a component skip and a catch-all', () => {
    const f = ce.box([
      'Function',
      [
        'Match',
        ['Tuple', 1, 2],
        ['MatchCase', ['Tuple', '_u', '_'], ['Multiply', 'u', 3]],
        ['MatchCase', '_', 0],
      ],
    ] as any);
    expect(f.json).toEqual([
      'Function',
      [
        'Block',
        [
          'Match',
          ['Tuple', 1, 2],
          ['MatchCase', ['Tuple', '_u', '_'], ['Multiply', 'u', 3]],
          ['MatchCase', '_', 0],
        ],
      ],
    ]);
    expect(ce.box(['Apply', f.json] as any).evaluate().json).toBe(3);
  });

  test('a slot of the guard and of the body is a parameter', () => {
    const f = ce.box([
      'Function',
      [
        'Match',
        4,
        ['MatchCase', '_n', ['Greater', 'n', '_'], 1],
        ['MatchCase', '_', ['Add', '_', 10]],
      ],
    ] as any);
    expect(f.json).toEqual([
      'Function',
      [
        'Block',
        [
          'Match',
          4,
          ['MatchCase', '_n', ['Greater', 'n', '_1'], 1],
          ['MatchCase', '_', ['Add', '_1', 10]],
        ],
      ],
      '_1',
    ]);
    expect(ce.box(['Apply', f.json, 2] as any).evaluate().json).toBe(1);
    expect(ce.box(['Apply', f.json, 5] as any).evaluate().json).toBe(15);
  });

  test('a slot of a `Pin` operand is a parameter', () => {
    const f = ce.box([
      'Function',
      [
        'Match',
        3,
        ['MatchCase', ['Pin', '_'], 'True'],
        ['MatchCase', '_', 'False'],
      ],
    ] as any);
    expect(f.json).toEqual([
      'Function',
      [
        'Block',
        [
          'Match',
          3,
          ['MatchCase', ['Pin', '_1'], 'True'],
          ['MatchCase', '_', 'False'],
        ],
      ],
      '_1',
    ]);
    expect(ce.box(['Apply', f.json, 3] as any).evaluate().json).toBe('True');
    expect(ce.box(['Apply', f.json, 4] as any).evaluate().json).toBe('False');
  });

  test('an Epsil function with no parameter', () => {
    const run = (source: string) =>
      executeEpsil(new ComputeEngine(), source).value?.json;
    expect(
      run(
        'function f() { let p = (1, 2); match p { (u, _) => u * 3; _ => 0 } }\nf()'
      )
    ).toBe(3);
  });
});

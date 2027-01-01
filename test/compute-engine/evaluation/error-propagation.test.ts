import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

import type { MathJsonExpression } from '../../../src/math-json/types';
import { declareHidden } from '../../utils';
import {
  errorFrames,
  errorWhere,
} from '../../../src/compute-engine/boxed-expression/error-value';

const ce = new ComputeEngine();

// Keep each case’s bindings local to that case.
beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

/**
 * Rungs 1 and 2 of the error-propagation design
 * (`docs/LANGUAGE-MODEL.md`), plus the `Nothing`
 * route-parity ruling (§4).
 *
 * - **Rung 1** — `Match` DECIDES on an error subject (it is the rescue
 *   construct), and the new `IsError` predicate observes one.
 * - **Rung 2** — a FUNCTION APPLICATION whose strict argument is, or embeds,
 *   an `Error` evaluates to that error: `f(err)`, `Apply(f, err)` and
 *   `err |> f` all yield the bare error and never run the body.
 * - **Rung 3** — an OPERATOR bubbles too (`err + 1` → err, `Sin(err)` → err),
 *   and the bubbled error carries a BREADCRUMB of `(operator, operand index)`
 *   frames (§2a). Two carve-outs: a COLLECTION head freezes with the failed
 *   cell in place, and the `inspectsErrors` observers still run.
 */

/** A fresh engine with a call counter, a user function `f` and `g` whose
 * bodies call the counted `probe`, so "the body never ran" is observable. */
function setup(): { ce: ComputeEngine; calls: () => number } {
  const ce = new ComputeEngine();
  let calls = 0;
  ce.declare('probe', {
    signature: '(any) -> number',
    evaluate: () => {
      calls += 1;
      return ce.number(99);
    },
  });
  ce.box(['Assign', 'f', ['Function', ['probe', 'x'], 'x']]).evaluate();
  ce.box(['Assign', 'g', ['Function', ['probe', 'y'], 'y']]).evaluate();
  return { ce, calls: () => calls };
}

/** An `Error`-headed value. */
const ERR: MathJsonExpression = ['Error', { str: 'oops' }];

/** An expression whose CANONICAL form merely EMBEDS an error: `"a" + 1` is an
 * invalid frozen `Add` carrying an `incompatible-type` error. This is the
 * motivating case of the design's spec refinement. */
const BAD: MathJsonExpression = ['Add', { str: 'a' }, 1];

/** Run an Epsil program on a fresh engine. */
function epsil(source: string): string {
  const ce = new ComputeEngine();
  const parseLatex = (latex: string): MathJsonExpression =>
    ce.parse(latex).json;
  const { value, diagnostics } = executeEpsil(ce, source, { parseLatex });
  // These programs are deliberately bad, and `"a" + 1` is detectable at
  // canonicalization time: `executeEpsil` reports it as a
  // `static-type-error` diagnostic before running the program (design §5),
  // then evaluates it anyway. What this helper pins is what *evaluation*
  // does with the error, so only non-static diagnostics are unexpected.
  expect(
    diagnostics.filter(
      (x) =>
        (Array.isArray(x.message) ? x.message[0] : x.message) !==
        'static-type-error'
    )
  ).toEqual([]);
  return value.toString();
}

describe('ERROR PROPAGATION — rung 2: bubbling at application', () => {
  test('all three application routes yield the bare error, body never runs', () => {
    const { ce, calls } = setup();
    // Direct call, `Apply`, and `Pipe` agree — the pipe is application sugar.
    expect(ce.box(['f', ERR]).evaluate().toString()).toBe('Error("oops")');
    expect(ce.box(['Apply', 'f', ERR]).evaluate().toString()).toBe(
      'Error("oops")'
    );
    expect(ce.box(['Pipe', ERR, 'f']).evaluate().toString()).toBe(
      'Error("oops")'
    );
    expect(calls()).toBe(0);
  });

  test('a chain short-circuits without running either stage', () => {
    const { ce, calls } = setup();
    expect(
      ce
        .box(['Pipe', ['Pipe', ERR, 'f'], 'g'])
        .evaluate()
        .toString()
    ).toBe('Error("oops")');
    expect(calls()).toBe(0);
  });

  test('an operand that merely EMBEDS an error bubbles its first error', () => {
    const { ce, calls } = setup();
    const expected =
      'Error(ErrorCode("incompatible-type", "number", "string"), "a")';
    expect(ce.box(['f', BAD]).evaluate().toString()).toBe(expected);
    expect(ce.box(['Pipe', BAD, 'f']).evaluate().toString()).toBe(expected);
    expect(calls()).toBe(0);
  });

  test('the motivating case: ("a" + 1) |> (x => 99) is the embedded error', () => {
    // Not `99` (the body must not run) and not a frozen `Apply`.
    expect(
      ce
        .box(['Pipe', BAD, ['Function', 99, 'x']])
        .evaluate()
        .toString()
    ).toBe('Error(ErrorCode("incompatible-type", "number", "string"), "a")');
  });

  test('an argument that only FAILS when evaluated bubbles too', () => {
    const { ce, calls } = setup();
    // `h()` evaluates to an error value; `f(h())` is a valid tree until the
    // argument is evaluated inside the application.
    ce.declare('h', {
      signature: '() -> unknown',
      evaluate: () => ce.box(['Error', { str: 'boom' }]),
    });
    expect(
      ce
        .box(['f', ['h']])
        .evaluate()
        .toString()
    ).toBe('Error("boom")');
    expect(calls()).toBe(0);
  });

  test('applying something that IS an error bubbles it', () => {
    expect(ce.box(['Apply', ERR, 5]).evaluate().toString()).toBe(
      'Error("oops")'
    );
  });

  test('the numericApproximation route behaves identically', () => {
    const { ce, calls } = setup();
    expect(ce.box(['f', ERR]).N().toString()).toBe('Error("oops")');
    expect(ce.box(['Pipe', ERR, 'f']).N().toString()).toBe('Error("oops")');
    expect(calls()).toBe(0);
  });

  test('route parity: box, ce.function and Epsil agree', () => {
    const { ce } = setup();
    const boxed = ce.box(ERR);
    expect(ce.function('f', [boxed]).evaluate().toString()).toBe(
      'Error("oops")'
    );
    expect(ce.box(['f', ERR]).evaluate().toString()).toBe('Error("oops")');
    expect(epsil('let f = x => x + 1; f("a" + 1)')).toBe(
      'Error(ErrorCode("incompatible-type", "number", "string"), "a")'
    );
    expect(epsil('let f = x => x + 1; ("a" + 1) |> f')).toBe(
      'Error(ErrorCode("incompatible-type", "number", "string"), "a")'
    );
  });
});

describe('ERROR PROPAGATION — rung 3: operators bubble', () => {
  test('`err + 1` bubbles to the bare error', () => {
    const sum = ce.box(['Add', ERR, 1]);
    expect(sum.evaluate().operator).toBe('Error');
    expect(sum.evaluate().toString()).toBe('Error("oops")');
  });

  test('a built-in operator bubbles on both the direct and the pipe route', () => {
    // `x |> f ≡ f(x)` must hold for EVERY callee (§3): rung 3 makes both
    // spellings bubble, exactly as rung 2 already did for user functions.
    expect(ce.box(['Sin', ERR]).evaluate().toString()).toBe('Error("oops")');
    expect(ce.box(['Pipe', ERR, 'Sin']).evaluate().toString()).toBe(
      'Error("oops")'
    );
  });

  test('an operator bubbles an error EMBEDDED in an operand', () => {
    // `"a" + 1` is an invalid frozen `Add`; `Sin` of it bubbles the embedded
    // validation error, not the frozen tree.
    expect(ce.box(['Sin', BAD]).evaluate().toString()).toBe(
      'Error(ErrorCode("incompatible-type", "number", "string"), "a")'
    );
  });
});

describe('ERROR PROPAGATION — rung 3: the breadcrumb (§2a)', () => {
  test('a bubbled error carries an `ErrorTrace` of frames, innermost first', () => {
    const err = ce
      .box([
        'Add',
        ['Power', 'x', 2],
        ['Ln', { str: 'a' }],
        ['Multiply', 2, 'x'],
      ])
      .evaluate();
    expect(err.json).toEqual([
      'Error',
      ['ErrorCode', "'incompatible-type'", "'number'", "'string'"],
      "'a'",
      ['ErrorTrace', ['ErrorFrame', "'Ln'", 1], ['ErrorFrame', "'Add'", 2]],
    ]);
  });

  test('frames accumulate across nested bubbling hops', () => {
    // `Sin("a" + 1)`: the walk records `Add` argument 1, the bubbling `Sin`
    // node records itself.
    expect(ce.box(['Sin', BAD]).evaluate().json).toEqual([
      'Error',
      ['ErrorCode', "'incompatible-type'", "'number'", "'string'"],
      "'a'",
      ['ErrorTrace', ['ErrorFrame', "'Add'", 1], ['ErrorFrame', "'Sin'", 1]],
    ]);
  });

  test('`errorFrames()`/`errorWhere()` decode the breadcrumb', () => {
    const err = ce.box(['Sin', BAD]).evaluate();
    expect(errorFrames(err)).toEqual([
      { operator: 'Add', index: 1 },
      { operator: 'Sin', index: 1 },
    ]);
    // The `where` slot carries the SITE (the faulted operand, attached at
    // mint time since 2026-08-13) — and the reader must not confuse it with
    // the breadcrumb, which sits AFTER it and is identified by head.
    expect(errorWhere(err)?.toString()).toBe('"a"');
    const withWhere = ce.expr(['Negate', 2.5, 1.1]).evaluate();
    expect(errorWhere(withWhere)?.toString()).toBe('"1.1"');
  });

  test('an error raised in place carries NO breadcrumb (historical shape)', () => {
    expect(ce.box(ERR).evaluate().json).toEqual(['Error', "'oops'"]);
  });

  test('the breadcrumb survives a `box()`/`evaluate()` round trip', () => {
    const err = ce.box(['Sin', BAD]).evaluate();
    expect(ce.box(err.json).evaluate().json).toEqual(err.json);
  });

  test('the breadcrumb is not displayed: `toString()` and LaTeX stay compact', () => {
    const bubbled = ce.box(['Sin', ERR]).evaluate();
    const raw = ce.box(ERR);
    expect(bubbled.toString()).toBe(raw.toString());
    expect(bubbled.latex).toBe(raw.latex);
  });

  test('an `Error(c)` pattern destructures a bubbled error like a raw one', () => {
    // The breadcrumb is provenance, not payload: it must not change how a
    // `match` case sees the error.
    expect(
      epsil('match Sin("a" + 1) {\n  Error(c) => "caught"\n  _ => "no"\n}')
    ).toBe('"caught"');
  });

  test('an `Error(c, w)` pattern binds the site operand when it wants it', () => {
    // One-slot `Error(c)` ignores the where slot (site or legacy string
    // context — same slot, same rule); a two-slot pattern reaches it.
    expect(
      epsil('match Sin("a" + 1) {\n  Error(c, w) => w\n  _ => "no"\n}')
    ).toBe('"a"');
  });

  test('the where-slot rule is uniform: a legacy string context is ignored and bindable the same way', () => {
    // `Negate(2.5, 1.1)` mints the pre-2026-08-13 shape — a string context
    // in the where slot. `Error(c)` catches it (uniform provenance-not-
    // payload rule), and `Error(c, w)` binds it.
    expect(
      epsil('match Negate(2.5, 1.1) {\n  Error(c) => "caught"\n  _ => "no"\n}')
    ).toBe('"caught"');
    expect(
      epsil('match Negate(2.5, 1.1) {\n  Error(c, w) => w\n  _ => "no"\n}')
    ).toBe('"1.1"');
  });

  test('the Epsil runtime-error diagnostic renders the frame chain', () => {
    // The static check does not see the value of `hidden(…)`, so the run
    // reports the error.
    const ce = declareHidden(new ComputeEngine());
    const { diagnostics } = executeEpsil(
      ce,
      'let w: any = hidden("a")\nlet y = Sin(w + 1)\n1 + 1',
      {}
    );
    const runtime = diagnostics
      .map((x) => x.message)
      .filter(
        (m): m is string[] => Array.isArray(m) && m[0] === 'runtime-error'
      );
    expect(runtime.length).toBe(1);
    expect(runtime[0][2]).toBe('in Add argument 1, in Sin argument 1');
  });
});

describe('ERROR PROPAGATION — rung 3: collections freeze, they never bubble', () => {
  test('a `List` keeps the failed cell in place', () => {
    const list = ce.box(['List', 1, ['Ln', { str: 'a' }], 3]).evaluate();
    expect(list.operator).toBe('List');
    expect(list.count).toBe(3);
    expect(list.toString()).toBe(
      '[1,ln(Error(ErrorCode("incompatible-type", "number", "string"), "a")),3]'
    );
  });

  test('a `Tuple` keeps the failed cell in place', () => {
    // Measured regression of the naive rung-3 prototype (§6a.2): `Tuple`
    // bubbled because its exemption had ridden on laziness.
    const tuple = ce.box(['Tuple', 1, ['Ln', { str: 'a' }]]).evaluate();
    expect(tuple.operator).toBe('Tuple');
    expect(tuple.count).toBe(2);
  });

  test('a dictionary keeps the failed VALUE in place', () => {
    // `Dictionary` has no operator definition (§6a.2 open question): its
    // values take the ordinary per-value evaluation path, so the error
    // bubbles WITHIN the cell and the dictionary survives.
    const dict = ce
      .box(['Dictionary', ['KeyValuePair', { str: 'k' }, BAD]])
      .evaluate();
    expect(dict.get('k')?.toString()).toBe(
      'Error(ErrorCode("incompatible-type", "number", "string"), "a")'
    );
  });

  test('`Length` of a list with a failed cell counts the cell', () => {
    // The list is a collection with a failed cell: `Length` reads its count
    // and does not demand the value of any cell.
    expect(
      ce.box(['Length', ['List', 1, ['Ln', { str: 'a' }], 3]]).evaluate().json
    ).toEqual(3);
  });
});

describe('ERROR PROPAGATION — NaN does not short-circuit', () => {
  test('`NaN |> f` RUNS f (§3: NaN is a number, not a failure)', () => {
    const { ce, calls } = setup();
    expect(ce.box(['Pipe', 'NaN', 'f']).evaluate().toString()).toBe('99');
    expect(calls()).toBe(1);
  });

  test('`f(NaN)` runs f too', () => {
    const { ce, calls } = setup();
    expect(ce.box(['f', 'NaN']).evaluate().toString()).toBe('99');
    expect(calls()).toBe(1);
  });

  test('the rescue idiom still reaches the inspecting function', () => {
    // The gap-handling idiom §3.1 names: a NaN short-circuit would make this
    // impossible, because the predicate would never be applied.
    expect(ce.box(['Pipe', 'NaN', 'IsMissing']).evaluate().symbol).toBe('True');
    expect(ce.box(['IsMissing', 'NaN']).evaluate().symbol).toBe('True');
  });

  test('`IsError` is False on NaN', () => {
    expect(ce.box(['IsError', 'NaN']).evaluate().symbol).toBe('False');
  });
});

describe('ERROR PROPAGATION — rung 1: IsError', () => {
  test('True on an error value and on a value embedding one', () => {
    expect(ce.box(['IsError', ERR]).evaluate().symbol).toBe('True');
    expect(ce.box(['IsError', BAD]).evaluate().symbol).toBe('True');
  });

  test('False on numbers, symbols, strings, NaN and Nothing', () => {
    for (const x of [5, 'x', { str: 'a' }, 'NaN', 'Nothing', 'Pi'] as const)
      expect(ce.box(['IsError', x]).evaluate().symbol).toBe('False');
  });

  test('reports a failure that only happens at EVALUATION', () => {
    // A `Match` with no matching case evaluates to `Error("match-no-case", …)`.
    expect(
      ce.box(['IsError', ['Match', 5, ['MatchCase', 0, 1]]]).evaluate().symbol
    ).toBe('True');
  });

  test('route parity: box, ce.function and Epsil agree', () => {
    expect(ce.function('IsError', [ce.box(BAD)]).evaluate().symbol).toBe(
      'True'
    );
    expect(epsil('IsError("a" + 1)')).toBe('True');
    expect(epsil('IsError(5)')).toBe('False');
  });

  /**
   * THE SUBTLE SEAM. `|>` is an application route, so one might expect rung 2
   * to bubble the error BEFORE `IsError` ever sees it, making
   * `("a" + 1) |> IsError` an error while `IsError("a" + 1)` is `True`.
   *
   * It does not, and must not: §3 pins `x |> f ≡ f(x)` as inviolable, so the
   * pipe cannot mean something different from the direct call. The rule is
   * therefore stated on the CALLEE, not on the route — bubbling happens when
   * the callee is a user function, and an OBSERVER that holds its operand
   * (`IsError`, `Type`, `Match`) inspects the error on every route alike.
   */
  test('`("a" + 1) |> IsError` is True — the observer sees the error', () => {
    expect(ce.box(['Pipe', BAD, 'IsError']).evaluate().symbol).toBe('True');
    expect(ce.box(['IsError', BAD]).evaluate().symbol).toBe('True');
    expect(epsil('("a" + 1) |> IsError')).toBe('True');
  });

  test('`Type` is likewise an observer on both routes', () => {
    expect(ce.box(['Type', BAD]).evaluate().toString()).toBe(
      'TypeFrom("error")'
    );
    expect(ce.box(['Pipe', BAD, 'Type']).evaluate().toString()).toBe(
      'TypeFrom("error")'
    );
  });
});

describe('ERROR PROPAGATION — Nothing: an argument like any other, route parity', () => {
  // `Nothing` is a value: it is bound to the parameter on every route, and
  // `x + 1` then gives the `incompatible-type` error of `Add`.
  const nullary =
    'Error(ErrorCode("incompatible-type", "number", "nothing"), "Nothing")';
  test('the three routes agree for a named function', () => {
    ce.box(['Assign', 'f', ['Function', ['Add', 'x', 1], 'x']]).evaluate();
    expect(ce.box(['f', 'Nothing']).evaluate().toString()).toBe(nullary);
    expect(ce.box(['Pipe', 'Nothing', 'f']).evaluate().toString()).toBe(
      nullary
    );
    expect(ce.box(['Apply', 'f', 'Nothing']).evaluate().toString()).toBe(
      nullary
    );
  });

  test('the three routes agree for a `Function` literal callee', () => {
    const lit: MathJsonExpression = ['Function', ['Add', 'x', 1], 'x'];
    expect(ce.box(['Apply', lit, 'Nothing']).evaluate().toString()).toBe(
      nullary
    );
    expect(ce.box(['Pipe', 'Nothing', lit]).evaluate().toString()).toBe(
      nullary
    );
    expect(epsil('(x => x + 1)(Nothing)')).toBe(nullary);
    expect(epsil('Nothing |> (x => x + 1)')).toBe(nullary);
  });
});

describe('ERROR PROPAGATION — collection-embedded errors do not bubble', () => {
  // An error inside a collection literal is an error in one ELEMENT, not a
  // failure of the collection: bubbling it would discard the whole list (and
  // every valid element in it) to report one cell. So `errorValue()` does not
  // descend into `List`/`Set`/`Tuple`/`Dictionary`. An application over a
  // `Tuple` can read its successful coordinates; a list or set is iterable,
  // so the operator reads its cells and the failed cell gives its error to
  // the element it is in.
  test('`f([1, "a" + 1])` keeps the collection and maps `f` over its cells', () => {
    // The list is a collection with a failed cell. `f` is applied element
    // by element: it runs for the cell `1`, and its application to the
    // failed cell is that cell's error (rung 2), which the result keeps in
    // place. The list itself does not bubble.
    const { ce, calls } = setup();
    // Only a `broadcastable<T>` parameter maps over a list
    // (parameter-binding model, P3).
    ce.box([
      'Assign',
      'f',
      ['Function', ['probe', 'x'], ['Typed', 'x', "'broadcastable<number>'"]],
    ]).evaluate();
    const list: MathJsonExpression = ['List', 1, BAD];
    const mapped = ce.box(['f', list]).evaluate();
    expect(mapped.operator).toBe('List');
    expect(mapped.ops![0].toString()).toBe('99');
    expect(mapped.ops![1].operator).toBe('Error');
    expect(calls()).toBe(1);
    const piped = ce.box(['Pipe', list, 'f']).evaluate();
    expect(piped.operator).toBe('List');
    expect(piped.ops![0].toString()).toBe('99');
    expect(piped.ops![1].operator).toBe('Error');
  });

  test('a Tuple with a failed coordinate is passed whole to its function', () => {
    const { ce, calls } = setup();
    expect(ce.box(['f', ['Tuple', 1, BAD]]).evaluate().json).toBe(99);
    expect(calls()).toBe(1);
  });

  test('an invalid NON-collection tree still bubbles its first error', () => {
    const { ce } = setup();
    // `Error(…) + 1` is an invalid `Add`, not a collection: rung 2 applies.
    expect(
      ce
        .box(['f', ['Add', ERR, 1]])
        .evaluate()
        .toString()
    ).toBe('Error("oops")');
    expect(ce.box(['f', BAD]).evaluate().toString()).toBe(
      'Error(ErrorCode("incompatible-type", "number", "string"), "a")'
    );
  });

  test('`IsError` follows the same rule (it asks the same question)', () => {
    expect(ce.box(['IsError', ['List', 1, BAD]]).evaluate().symbol).toBe(
      'False'
    );
    expect(ce.box(['IsError', ['Add', ERR, 1]]).evaluate().symbol).toBe('True');
  });
});

describe('ERROR PROPAGATION — a non-callable value def reports the CALLEE', () => {
  // `a := 5; a(err)` is not a function application at all. The callee problem
  // must win over the argument's error — the same gate `applyFunctionLiteral`
  // makes before beta-reducing (`value.type.matches('function')`).
  test('`a := 5; a("x" + 1)` reports the non-callable callee', () => {
    ce.box(['Assign', 'a', 5]).evaluate();
    const calleeError =
      'Error(ErrorCode("incompatible-type", "function", "5"), "5")';
    expect(ce.box(['a', BAD]).evaluate().toString()).toBe(calleeError);
    // …and it is the SAME diagnostic a valid argument gets.
    expect(ce.box(['a', 5]).evaluate().toString()).toBe(calleeError);
  });

  test('a function-typed value def still bubbles the argument error', () => {
    ce.box(['Assign', 'b', ['Function', ['Add', 'x', 1], 'x']]).evaluate();
    expect(ce.box(['b', BAD]).evaluate().toString()).toBe(
      'Error(ErrorCode("incompatible-type", "number", "string"), "a")'
    );
    expect(ce.box(['b', 2]).evaluate().toString()).toBe('3');
  });
});

describe('ERROR PROPAGATION — a symbol that holds an error is the callee', () => {
  const held = () => {
    const ce = new ComputeEngine();
    ce.assign('w', ce.box(['Ln', { str: 'a' }]).evaluate());
    const expected = ce.box('w').evaluate().toString();
    expect(expected).toMatch(/^Error\(/);
    return { ce, expected };
  };

  test('applied directly or through Apply, it gives the error (CE-108.1)', () => {
    const { ce, expected } = held();
    expect(ce.box(['w', 1]).evaluate().toString()).toBe(expected);
    expect(ce.box(['Apply', 'w', 1]).evaluate().toString()).toBe(expected);
  });

  test('a declared function adds its frame to an error argument (CE-105.4)', () => {
    const { ce } = held();
    const fn = ce.box(['Function', ['Add', 'a', 0], 'a']);
    ce.assign('plain', fn);
    ce.declare('typed', { type: '(number) -> unknown', value: fn });
    const frames = (name: string) =>
      errorFrames(ce.box([name, 'w']).evaluate()).map(
        (f) => `${f.operator} ${f.index}`
      );
    expect(frames('plain')).toEqual(['Ln 1', 'plain 1']);
    expect(frames('typed')).toEqual(['Ln 1', 'typed 1']);
  });
});

describe('ERROR PROPAGATION — the frame of a sum or a product names the operand that failed', () => {
  // `Add` and `Multiply` evaluate their operands in their handler, and the
  // handler result can have its operands in another order: the handler of
  // `Sin(s)·Cos(x)` returns `Cos(x)·Error(…)`. The frame of the error counts
  // the operands of the canonical call, not those of the handler result.
  const engine = () => {
    const ce = new ComputeEngine();
    ce.declare('s', 'any');
    ce.assign('s', ce.string('a'));
    ce.declare('x', 'real');
    ce.declare('y', 'real');
    return ce;
  };

  /** The frames of the error of `json`, and the operand of the canonical
   * call that the outermost frame names. */
  const failed = (ce: ComputeEngine, json: MathJsonExpression) => {
    const expr = ce.box(json);
    const value = expr.evaluate();
    expect(value.operator).toBe('Error');
    const frames = errorFrames(value);
    const last = frames[frames.length - 1];
    expect(last.operator).toBe(expr.operator);
    return {
      frames: frames.map((f) => f.operator),
      operand: expr.ops![last.index - 1].toString(),
    };
  };

  test.each([
    [['Multiply', ['Sin', 's'], ['Cos', 'x']]],
    [['Multiply', ['Cos', 'x'], ['Sin', 's']]],
    [['Multiply', 'x', 'y', ['Sin', 's']]],
    [['Add', ['Cos', 'x'], ['Sin', 's']]],
  ] as [MathJsonExpression][])('%j names sin(s)', (json) => {
    // The handler of `Sin` names its operand: the first frame is `Sin`
    // argument 1.
    expect(failed(engine(), json)).toEqual({
      frames: ['Sin', json[0]],
      operand: 'sin(s)',
    });
  });

  test('the frames that the operand made are kept', () => {
    expect(
      failed(engine(), ['Multiply', ['Cos', 'x'], ['Sin', ['Ln', 's']]])
    ).toEqual({ frames: ['Ln', 'Sin', 'Multiply'], operand: 'sin(ln(s))' });
  });

  test('a symbol that holds an error from an earlier evaluation', () => {
    const ce = engine();
    ce.declare('w', 'any');
    ce.assign('w', ce.box(['Ln', { str: 'a' }]).evaluate());
    expect(failed(ce, ['Multiply', ['Ln', 3], 'w'])).toEqual({
      frames: ['Ln', 'Multiply'],
      operand: 'w',
    });
  });

  test('a symbol that holds an expression that fails when it is read', () => {
    // The evaluation of `w` evaluates the stored `Sin(q)`, which makes the
    // error after `q` changed.
    const ce = engine();
    ce.declare('q', 'any');
    ce.declare('w', 'any');
    ce.assign('w', ce.box(['Sin', 'q']));
    ce.assign('q', ce.string('a'));
    for (const json of [
      ['Multiply', 'w', ['Cos', 'x']],
      ['Multiply', ['Cos', 'x'], 'w'],
    ] as MathJsonExpression[])
      expect(failed(ce, json)).toEqual({
        frames: ['Sin', 'Multiply'],
        operand: 'w',
      });
  });

  test('two operands that return the same error node name the first', () => {
    // The record of the error names the operand evaluated last. When the
    // error node is in the result more than once, the frame comes from the
    // first position of the result, as before.
    const ce = new ComputeEngine();
    const shared = ce.error('incompatible-type');
    ce.declare('F', { signature: '() -> number', evaluate: () => shared });
    ce.declare('G', { signature: '() -> number', evaluate: () => shared });
    const expr = ce.box(['Add', ['F'], ['G']]);
    expect(errorFrames(expr.evaluate())).toEqual([
      { operator: 'Add', index: 1 },
    ]);
  });

  test('the asynchronous evaluation gives the same frame', async () => {
    const ce = engine();
    const expr = ce.box(['Multiply', ['Sin', 's'], ['Cos', 'x']]);
    const value = await expr.evaluateAsync();
    expect(errorFrames(value)).toEqual(errorFrames(expr.evaluate()));
    expect(errorFrames(value)).toEqual([
      { operator: 'Sin', index: 1 },
      { operator: 'Multiply', index: 1 },
    ]);
  });

  // The operand `s` evaluates to the valid string "a", and the handler makes
  // the type error that names "a". The frame names the symbol operand whose
  // value is "a".
  test.each([
    [['Multiply', 's', ['Cos', 'x']]],
    [['Multiply', ['Cos', 'x'], 's']],
    [['Multiply', 'x', 's', 'y']],
    [['Add', 's', ['Cos', 'x']]],
    [['Add', ['Cos', 'x'], 's']],
  ] as [MathJsonExpression][])('%j names the symbol s', (json) => {
    expect(failed(engine(), json)).toEqual({
      frames: [json[0]],
      operand: 's',
    });
  });

  test('the symbol whose value the error names', () => {
    const ce = engine();
    ce.declare('t', 'any');
    ce.assign('t', ce.string('b'));
    const expr = ce.box(['Multiply', 't', 's']);
    const value = expr.evaluate();
    const named = errorWhere(value)?.toString();
    const [frame] = errorFrames(value);
    expect(frame.operator).toBe('Multiply');
    expect(expr.ops![frame.index - 1].value?.toString()).toBe(named);
  });

  test('the asynchronous evaluation names the symbol too', async () => {
    const ce = engine();
    const expr = ce.box(['Multiply', 's', ['Cos', 'x']]);
    const value = await expr.evaluateAsync();
    expect(errorFrames(value)).toEqual(errorFrames(expr.evaluate()));
    expect(errorFrames(value)).toHaveLength(1);
  });

  test('a product with an operand that is not pure names the call', () => {
    // `F` assigns `s = "a"` and returns "a": the value that the handler read
    // for `s` was 1, so `s` did not make the error. The handler records the
    // operand from the values that it evaluated, so the frame names `F()`,
    // not `s`, whose value after the evaluation is also "a".
    const ce = new ComputeEngine();
    ce.declare('s', 'any');
    ce.assign('s', 1);
    ce.declare('F', {
      signature: '() -> any',
      pure: false,
      evaluate: () => {
        ce.assign('s', ce.string('a'));
        return ce.string('a');
      },
    });
    const expr = ce.box(['Multiply', 's', ['F']]);
    const value = expr.evaluate();
    expect(value.operator).toBe('Error');
    const frames = errorFrames(value);
    expect(frames).toHaveLength(1);
    expect(frames[0].operator).toBe('Multiply');
    expect(expr.ops![frames[0].index - 1].operator).toBe('F');
  });

  test.each(['Add', 'Multiply'])(
    'a call operand of %s that returns a string is named',
    async (operator) => {
      const ce = engine();
      ce.declare('w', 'any');
      ce.assign('w', ce.box(['List', "'a'"]));
      const expr = ce.box([operator, ['Cos', 'x'], ['At', 'w', 1]]);
      const value = expr.evaluate();
      const frames = errorFrames(value);
      expect(frames).toHaveLength(1);
      expect(frames[0].operator).toBe(operator);
      expect(expr.ops![frames[0].index - 1].operator).toBe('At');
      expect(errorFrames(await expr.evaluateAsync())).toEqual(frames);
    }
  );

  test('a cell of a broadcast product adds no frame for its operand', () => {
    // The product `y·["a", 1]` evaluates the cell `y·"a"`, a node that was
    // not written. A frame for the `"a"` of that cell would count its
    // operands, not the operands of the written product.
    const value = engine()
      .box(['Multiply', 'y', ['List', "'a'", 1]])
      .evaluate();
    expect(value.operator).toBe('List');
    expect(errorFrames(value.ops![0])).toEqual([]);
  });

  test('a sum in the body of a called function adds no frame', () => {
    // The application of `h` pushes a 'call' frame on the evaluation-context
    // stack. A frame for the `q` of the body would be matched by name to a
    // call of the statement by the Epsil error location.
    const ce = engine();
    ce.box([
      'Assign',
      'h',
      ['Function', ['Block', ['Add', 'q', 1]], 'q'],
    ]).evaluate();
    const value = ce.box(['h', 's']).evaluate();
    expect(value.operator).toBe('Error');
    expect(errorFrames(value)).toEqual([]);
  });

  test('another operator names the operand that its handler refused', () => {
    // The handler of `Sin` receives the value "a" of `s` and refuses it.
    // The frame names the position of that value.
    const ce = engine();
    expect(errorFrames(ce.box(['Sin', 's']).evaluate())).toEqual([
      { operator: 'Sin', index: 1 },
    ]);
  });
});

describe('ERROR PROPAGATION — IsError arity and purity', () => {
  test('`IsError()` is an arity error, not a boolean', () => {
    // Without the arity guard the missing-operand marker would be inspected
    // like any other operand and answer `True`.
    expect(ce.box(['IsError']).evaluate().toString()).toBe('Error("missing")');
    expect(ce.box(['IsError', 1, 2]).evaluate().toString()).toBe(
      'Error("unexpected-argument", "2")'
    );
  });

  test('purity follows the `N`/`Evaluate` convention for lazy wrappers', () => {
    // `IsError` evaluates its held operand, exactly as `N` and `Evaluate` do.
    // Neither of those declares `pure`, so all three take the definition
    // default. This pins the CONSISTENCY, not the value.
    const ce = new ComputeEngine();
    const pure = (name: string): boolean | undefined =>
      (ce.lookupDefinition(name) as any)?.operator?.pure;
    expect(pure('IsError')).toBe(pure('Evaluate'));
    expect(pure('IsError')).toBe(pure('N'));
  });
});

describe('ERROR PROPAGATION — async, first-error and partial application', () => {
  test('the async route mirrors the sync gate (bubble and freeze)', async () => {
    const { ce, calls } = setup();
    // Bubble: a user-function application.
    expect((await ce.box(['f', BAD]).evaluateAsync()).toString()).toBe(
      'Error(ErrorCode("incompatible-type", "number", "string"), "a")'
    );
    expect((await ce.box(['Pipe', ERR, 'f']).evaluateAsync()).toString()).toBe(
      'Error("oops")'
    );
    // Rung 3: a built-in operator bubbles too, on the async route as well.
    expect((await ce.box(['Sin', ERR]).evaluateAsync()).toString()).toBe(
      'Error("oops")'
    );
    // Freeze: a collection keeps the failed cell in place.
    expect((await ce.box(['List', 1, ERR]).evaluateAsync()).operator).toBe(
      'List'
    );
    expect(calls()).toBe(0);
  });

  test('with several error arguments, the FIRST one bubbles', () => {
    const two: MathJsonExpression = ['Function', ['Add', 'x', 'y'], 'x', 'y'];
    ce.box(['Assign', 'h', two]).evaluate();
    expect(
      ce
        .box(['h', ['Error', { str: 'first' }], ['Error', { str: 'second' }]])
        .evaluate()
        .toString()
    ).toBe('Error("first")');
  });

  test('a PARTIAL application bubbles instead of currying', () => {
    const { ce, calls } = setup();
    ce.declare('boom', {
      signature: '() -> unknown',
      evaluate: () => ce.box(['Error', { str: 'boom' }]),
    });
    ce.box(['Assign', 'h', ['Function', ['probe', 'x'], 'x', 'y']]).evaluate();
    // One argument for a two-parameter literal: the curry branch. A literal
    // error argument and one that only fails when EVALUATED both bubble.
    expect(ce.box(['h', ERR]).evaluate().toString()).toBe('Error("oops")');
    expect(
      ce
        .box(['h', ['boom']])
        .evaluate()
        .toString()
    ).toBe('Error("boom")');
    expect(calls()).toBe(0);
  });
});

describe('ERROR PROPAGATION — rung 3: the §8a route-divergence residue is closed', () => {
  /**
   * The §3 equivalence `x |> f ≡ f(x)` used to hold only for the five
   * original `inspectsErrors` operators (`Match`, `Type`, `IsError`, `Apply`,
   * `Pipe`): every other lazy built-in diverged by route, because its held
   * operand is raw (and therefore valid) on the `ce.box`/parse route but
   * arrives already canonical — and thus invalid — through `Pipe`.
   *
   * Rung 3 closes it for the TRANSFORMERS by opting them into
   * `inspectsErrors` (audited one by one, see the design's §8a table): they
   * report on the expression they are given rather than consuming it, so the
   * handler must run on both routes.
   */
  const embedded =
    'Error(ErrorCode("incompatible-type", "number", "string"), "a") + 1';

  test.each([
    ['Expand', embedded],
    ['ExpandAll', embedded],
    ['Factor', embedded],
    ['Together', embedded],
    ['Distribute', embedded],
  ])('`%s` agrees on the direct and the pipe route', (op, expected) => {
    expect(ce.box([op, BAD]).evaluate().toString()).toBe(expected);
    expect(ce.box(['Pipe', BAD, op]).evaluate().toString()).toBe(expected);
  });

  test('`Simplify` agrees on both routes (it evaluates, so it bubbles)', () => {
    // `Simplify`'s handler EVALUATES its operand before simplifying, and that
    // evaluation bubbles on its own terms — so both routes yield the bare
    // error rather than the frozen tree.
    const bare =
      'Error(ErrorCode("incompatible-type", "number", "string"), "a")';
    expect(ce.box(['Simplify', BAD]).evaluate().toString()).toBe(bare);
    expect(ce.box(['Pipe', BAD, 'Simplify']).evaluate().toString()).toBe(bare);
  });

  // An operator that inspects errors inspects those of its declared operands.
  // A surplus operand is not one: its error is the value of the call, as it is
  // for `Sin` (CE-5538).
  test.each<[string, MathJsonExpression[], number]>([
    ['Expand', [['Multiply', 2, ['Add', 'x', 1]], 'x'], 2],
    ['ExpandAll', ['x', 1], 2],
    ['PiecewiseExpand', [['Abs', 'x'], ['Greater', 'x', 0]], 2],
    ['Together', ['x', 1], 2],
    ['Distribute', ['x', 1], 2],
    ['Factor', ['x', 'x', 1, 5], 4],
    ['Simplify', ['x', ['Greater', 'x', 0], 7], 3],
    ['Pipe', ['x', 'Sin', 'Cos'], 3],
    ['Sin', ['x', 1], 2],
  ])('`%s` gives the error of a surplus operand', async (op, ops, index) => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    const call = ce.box([op, ...ops] as MathJsonExpression);
    for (const value of [
      call.evaluate(),
      call.N(),
      await call.evaluateAsync(),
    ]) {
      expect(value.operator).toBe('Error');
      expect(value.op1.string).toBe('unexpected-argument');
      expect(JSON.stringify(value.json)).toContain(
        `["ErrorFrame","'${op}'",${index}]`
      );
    }
  });

  test('`Declare` with a surplus operand declares nothing', () => {
    const ce = new ComputeEngine();
    const call = ce.box([
      'Declare',
      'q',
      { str: 'integer' },
      1,
      ['Dictionary'],
      9,
    ]);
    expect(call.evaluate().operator).toBe('Error');
    expect(ce.box('q').evaluate().toString()).toBe('q');
  });

  test('`Hold` holds a failed expression on both routes', () => {
    expect(ce.box(['Hold', BAD]).evaluate().operator).toBe('Hold');
    expect(ce.box(['Pipe', BAD, 'Hold']).evaluate().operator).toBe('Hold');
  });

  test('`Assume` of a non-predicate is a VALUE, not a throw', () => {
    // §6a.4: the throw was inside `assume()`'s own dispatcher, so it escaped
    // to the host on the direct route while Epsil turned it into a value.
    const ce = new ComputeEngine();
    expect(() =>
      ce.box(['Assume', ['Ln', { str: 'a' }]]).evaluate()
    ).not.toThrow();
    expect(() => ce.box(['Assume', 5]).evaluate()).not.toThrow();
    expect(ce.assume(ce.box(['Ln', { str: 'a' }]))).toBe('not-a-predicate');
    expect(epsil('Assume(Ln("a"))')).not.toContain('Unsupported assumption');
    // The operator reports the outcome as a STRING: two AssumeResult values
    // ("not-a-predicate", "internal-error") are not valid symbol names, so
    // the previous `-> symbol` contract rendered exactly the failure cases
    // as invalid-symbol Errors.
    expect(ce.box(['Assume', ['Ln', { str: 'a' }]]).evaluate().string).toBe(
      'not-a-predicate'
    );
    const ok = new ComputeEngine();
    expect(ok.box(['Assume', ['Greater', 'x', 0]]).evaluate().string).toBe(
      'ok'
    );
  });
});

describe('ERROR PROPAGATION — Nothing: a written or a computed argument is bound', () => {
  /**
   * A `Nothing` argument is bound to its parameter, whether it is written
   * as a literal or computed by the call `g()`, on every route: `f(x)`,
   * `Apply(f, x)` and `x |> f` agree.
   */
  const NOTHING_FN: MathJsonExpression = ['Function', ['Type', 'x'], 'x'];

  /** A fresh engine with `g() = Nothing` and `f = x => Type(x)`; the body
   * reports the type of the argument bound to `x` (`"nothing"`). */
  function nothingSetup(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.box(['Assign', 'g', ['Function', 'Nothing']]).evaluate();
    ce.box(['Assign', 'f', NOTHING_FN]).evaluate();
    return ce;
  }

  test('a LITERAL `Nothing` is bound on all five routes', () => {
    const ce = nothingSetup();
    const nullary = 'TypeFrom("nothing")';
    expect(ce.box(['f', 'Nothing']).evaluate().toString()).toBe(nullary);
    expect(ce.box(['Apply', 'f', 'Nothing']).evaluate().toString()).toBe(
      nullary
    );
    expect(ce.box(['Pipe', 'Nothing', 'f']).evaluate().toString()).toBe(
      nullary
    );
    expect(ce.box(['Apply', NOTHING_FN, 'Nothing']).evaluate().toString()).toBe(
      nullary
    );
    expect(ce.box(['Pipe', 'Nothing', NOTHING_FN]).evaluate().toString()).toBe(
      nullary
    );
  });

  test('an argument that only EVALUATES to Nothing is bound — on every route', () => {
    const ce = nothingSetup();
    // Named callee.
    expect(
      ce
        .box(['f', ['g']])
        .evaluate()
        .toString()
    ).toBe('TypeFrom("nothing")');
    expect(
      ce
        .box(['Apply', 'f', ['g']])
        .evaluate()
        .toString()
    ).toBe('TypeFrom("nothing")');
    expect(
      ce
        .box(['Pipe', ['g'], 'f'])
        .evaluate()
        .toString()
    ).toBe('TypeFrom("nothing")');
    // `Function`-literal callee (the route that never reaches `flattenOps`).
    expect(
      ce
        .box(['Apply', NOTHING_FN, ['g']])
        .evaluate()
        .toString()
    ).toBe('TypeFrom("nothing")');
    expect(
      ce
        .box(['Pipe', ['g'], NOTHING_FN])
        .evaluate()
        .toString()
    ).toBe('TypeFrom("nothing")');
    expect(epsil('let g = () => Nothing; (x => Type(x))(g())')).toBe(
      'TypeFrom("nothing")'
    );
  });

  test('a middle-position `Nothing` keeps its position', () => {
    // `Apply(x, y => x + y, Nothing, 5)`: `Nothing` binds `x` and `5` binds
    // `y`, so `x + y` is the `incompatible-type` error of `Add`.
    const lit: MathJsonExpression = ['Function', ['Add', 'x', 'y'], 'x', 'y'];
    expect(ce.box(['Apply', lit, 'Nothing', 5]).evaluate().toString()).toBe(
      'Error(ErrorCode("incompatible-type", "number", "nothing"), "Nothing")'
    );
  });
});

describe('ERROR PROPAGATION — an argument whose value the signature refuses', () => {
  // `Ln(w)`, with `w` declared `any` and assigned `"s"`, is valid when it is
  // boxed. The evaluation checks the value of `w` against the signature of
  // `Ln` and refuses it. The error has the frame `Ln argument 1`, as the
  // error of the literal `Ln("s")` has, so that the breadcrumb of
  // `3 - Ln(w)` names the call of `Ln`, and not only `Negate` and `Add`.
  const engine = () => {
    const ce = new ComputeEngine();
    ce.declare('w', 'any');
    ce.assign('w', ce.string('s'));
    return ce;
  };
  const frames = (ce: ComputeEngine, json: MathJsonExpression) => {
    const value = ce.box(json).evaluate();
    expect(value.operator).toBe('Error');
    return errorFrames(value).map((f) => `${f.operator} ${f.index}`);
  };

  test.each([
    [['Ln', 'w'], ['Ln 1']],
    [['Sqrt', 'w'], ['Sqrt 1']],
    [
      ['Subtract', 3, ['Ln', 'w']],
      ['Ln 1', 'Negate 1', 'Add 1'],
    ],
    [
      ['Multiply', ['Ln', 'w'], 2],
      ['Ln 1', 'Multiply 2'],
    ],
  ] as [MathJsonExpression, string[]][])('%j', (json, expected) => {
    expect(frames(engine(), json)).toEqual(expected);
  });

  test('the async evaluation gives the same frame', async () => {
    const value = await engine()
      .box(['Subtract', 3, ['Ln', 'w']])
      .evaluateAsync();
    expect(errorFrames(value).map((f) => f.operator)).toEqual([
      'Ln',
      'Negate',
      'Add',
    ]);
  });

  test('a function declared with a signature names its call', () => {
    // The body of `g` is assigned after the declaration, so the call keeps
    // the declared signature, and the evaluation checks the value of `w`
    // against the parameter type `real`.
    const ce = engine();
    ce.declare('g', '(real) -> real');
    ce.assign('g', ce.box(['Function', ['Multiply', 'x', 2], 'x']));
    expect(frames(ce, ['g', 'w'])).toEqual(['g 1']);
    expect(frames(ce, ['Add', 1, ['g', 'w']])).toEqual(['g 1', 'Add 1']);
  });
});

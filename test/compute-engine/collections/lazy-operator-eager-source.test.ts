/**
 * A lazy collection operator over a source that is not a collection value
 * yet.
 *
 * A lazy operator (`Map`, `Filter`, `Dedup`, `Scan`, `ArgMax`, `Reduce`, ...)
 * holds its operands. A source that is an eager operator (an element read
 * `At(t, 1)`, a `Sort`, a call of a user function) has no collection handlers
 * before it is evaluated, so the view could not walk it and stayed
 * unevaluated, and `Numerator(At(t, 1))` read the list as one number. The
 * rule: when the lazy node is evaluated, such a source is evaluated ONCE, and
 * the operator is applied to the value. An error value is the value of the
 * node. A value that cannot be a collection is an `incompatible-type` error.
 *
 * The display preview (`toString()`, `toLatex()`) does not evaluate the
 * source of a view: an unevaluated view prints as written.
 *
 * The rule is `heldEagerSources()` and `materializesAfterOperands()` in
 * `src/compute-engine/boxed-expression/boxed-function.ts`, stated in
 * `docs/COLLECTIONS-MODEL.md` § "Lazy collections".
 */

import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';
import {
  executeEpsil,
  executeEpsilAsync,
} from '../../../src/epsil/execute-epsil';

import { compile } from '../../../src/compile';
import { expectTypeBetween } from '../../utils';
const SRC = ['At', 't', 1];

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('t', 'tuple<list<integer>, list<integer>>');
  ce.assign('t', ce.box(['Tuple', ['List', 3, 1, 2], ['List', 4]]));
  return ce;
}

const json = (x: Expression) => JSON.stringify(x.json);

// Each case: the operator applied to the source, and the value of the same
// operator over the literal list `[3, 1, 2]`, fully materialized.
const CASES: [string, unknown, unknown][] = [
  ['ArgMax', ['ArgMax', SRC], 1],
  ['ArgMin', ['ArgMin', SRC], 2],
  ['Dedup', ['Dedup', SRC], ['List', 3, 1, 2]],
  ['Differences', ['Differences', SRC], ['List', -2, 1]],
  [
    'FlatMap',
    ['FlatMap', SRC, ['Function', ['List', 'x', 'x'], 'x']],
    ['List', 3, 3, 1, 1, 2, 2],
  ],
  ['Scan', ['Scan', SRC, 'Add'], ['List', 3, 4, 6]],
  [
    'TakeWhile',
    ['TakeWhile', SRC, ['Function', ['Greater', 'x', 2], 'x']],
    ['List', 3],
  ],
  [
    'DropWhile',
    ['DropWhile', SRC, ['Function', ['Greater', 'x', 2], 'x']],
    ['List', 1, 2],
  ],
  ['Numerator', ['Numerator', SRC], ['List', 3, 1, 2]],
  ['Denominator', ['Denominator', SRC], ['List', 1, 1, 1]],
  ['Reduce', ['Reduce', SRC, 'Add', 0], 6],
  [
    'Count of Filter',
    ['Count', ['Filter', SRC, ['Function', ['Greater', 'x', 1], 'x']]],
    2,
  ],
  ['Map', ['Map', ['Function', ['Add', 'x', 1], 'x'], SRC], ['List', 4, 2, 3]],
  ['MaxBy', ['MaxBy', SRC, ['Function', ['Negate', 'x'], 'x']], 1],
  [
    'Comprehension',
    ['Comprehension', ['Multiply', 2, 'x'], ['Element', 'x', SRC]],
    ['List', 6, 2, 4],
  ],
  ['Reverse', ['Reverse', SRC], ['List', 2, 1, 3]],
  ['Join', ['Join', SRC, ['List', 9]], ['List', 3, 1, 2, 9]],
  ['Take', ['Take', SRC, 2], ['List', 3, 1]],
];

describe('A LAZY OPERATOR EVALUATES AN EAGER SOURCE ONCE', () => {
  test.each(CASES)('%s, sync', (_name, input, expected) => {
    const ce = engine();
    const e = ce.box(input as never);
    expect(json(e.evaluate({ materialization: true }))).toBe(
      json(ce.box(expected as never))
    );
  });

  test.each(CASES)('%s, async', async (_name, input, expected) => {
    const ce = engine();
    const e = ce.box(input as never);
    expect(json(await e.evaluateAsync({ materialization: true }))).toBe(
      json(ce.box(expected as never))
    );
  });

  // Under a plain `evaluate()`, a view stays a view, but over the VALUE of
  // the source, as a view over a literal list does.
  test.each([
    ['Dedup', ['Dedup', SRC]],
    ['Differences', ['Differences', SRC]],
    ['Scan', ['Scan', SRC, 'Add']],
    ['TakeWhile', ['TakeWhile', SRC, ['Function', ['Greater', 'x', 2], 'x']]],
    ['FlatMap', ['FlatMap', SRC, ['Function', ['List', 'x', 'x'], 'x']]],
  ])('a plain evaluate() of %s gives the view over the list', (name, input) => {
    const ce = engine();
    const value = ce.box(input as never).evaluate();
    expect(value.operator).toBe(name);
    expect(json(value.op1)).toBe('["List",3,1,2]');
  });

  test('the handlers of ArgMax, ArgMin and Numerator answer a plain evaluate()', () => {
    const ce = engine();
    expect(json(ce.box(['ArgMax', SRC] as never).evaluate())).toBe('1');
    expect(json(ce.box(['ArgMin', SRC] as never).evaluate())).toBe('2');
    expect(json(ce.box(['Numerator', SRC] as never).evaluate())).toBe(
      '["List",3,1,2]'
    );
    expect(json(ce.box(['Denominator', SRC] as never).evaluate())).toBe(
      '["List",1,1,1]'
    );
  });

  test.each([
    ['\\mathrm{Dedup}(t[1])', '["List",3,1,2]'],
    ['\\operatorname{ArgMax}(t[1])', '1'],
    ['\\mathrm{Scan}(t[1], \\mathrm{Add})', '["List",3,4,6]'],
    ['\\mathrm{Differences}(t[1])', '["List",-2,1]'],
    ['\\mathrm{TakeWhile}(t[1], x \\mapsto x > 2)', '["List",3]'],
    ['\\mathrm{Numerator}(t[1])', '["List",3,1,2]'],
    ['\\mathrm{Reverse}(t[1])', '["List",2,1,3]'],
  ])('parse route: %s', async (latex, expected) => {
    const ce = engine();
    const e = ce.parse(latex);
    expect(json(e.evaluate({ materialization: true }))).toBe(expected);
    expect(json(await e.evaluateAsync({ materialization: true }))).toBe(
      expected
    );
  });

  test('a symbol whose value is a call is evaluated as the call', () => {
    const ce = new ComputeEngine();
    ce.declare('T', 'integer');
    ce.assign('L', ce.box(['List', 3, 1, 2]));
    ce.assign('m', ce.box(['Function', ['Add', 'P', 'T'], 'P']));
    // `q` holds the call `m(L)`, which is not a collection value.
    ce.assign('q', ce.box(['m', 'L']));
    const e = ce.box(['Dedup', 'q']);
    expect(e.latex).toBe('\\operatorname{Dedup}(q)');
    ce.assign('T', 1);
    expect(json(e.evaluate({ materialization: true }))).toBe('["List",4,2,3]');
  });

  test('the source is evaluated once', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('src', {
      signature: '(integer) -> list<integer>',
      evaluate: () => {
        calls += 1;
        return ce.box(['List', 3, 1, 2]);
      },
    });
    const e = ce.box(['Scan', ['src', 1], 'Add']);
    expect(json(e.evaluate({ materialization: true }))).toBe('["List",3,4,6]');
    expect(calls).toBe(1);
    expect(json(ce.box(['ArgMax', ['src', 1]]).evaluate())).toBe('1');
    expect(calls).toBe(2);
  });
});

// CE-3419: `Most` and the rotations need the count of their source. For a
// chain of library list operators (`Sort(Unique(…))`) the count is the count
// of its value.
describe('CE-3419: A VIEW OVER A CHAIN OF EAGER LIST OPERATORS', () => {
  test.each([
    ['map(c => c, most(sort(unique([3, 1, 2]))))', '[1,2]'],
    ['map(c => c, rotateLeft(sort(unique([3, 1, 2])), 1))', '[2,3,1]'],
    ['map(c => c, rotateRight(sort(unique([3, 1, 2])), 1))', '[3,1,2]'],
    ['map(c => c, reverse(sort(unique([3, 1, 2]))))', '[3,2,1]'],
    ['map(c => c, most(sort(unique([5]))))', '[]'],
    ['map(c => c, most(sort(unique(map(x => x^2, [3, 1, 2])))))', '[1,4]'],
    ['filter(most(sort(unique([3, 1, 2]))), c => c > 1)', '[2]'],
    ['length(map(c => c, most(sort(unique([3, 1, 2])))))', '2'],
  ])('%s', (source, expected) => {
    const result = executeEpsil(new ComputeEngine(), source);
    expect(result.diagnostics).toEqual([]);
    expect(result.value.toString()).toBe(expected);
  });

  test('boxed, on both routes', async () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Map',
      ['Function', 'c', 'c'],
      ['Most', ['Sort', ['Unique', ['List', 3, 1, 2]]]],
    ]);
    expect(e.evaluate().toString()).toBe('[1,2]');
    expect((await e.evaluateAsync()).toString()).toBe('[1,2]');
  });

  test('a count calls no host function below the chain', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('src', {
      signature: '(integer) -> list<integer>',
      pure: true,
      evaluate: () => {
        calls += 1;
        return ce.box(['List', 3, 1, 2]);
      },
    });
    const view = ce.box(['Most', ['Sort', ['Unique', ['src', 1]]]]);
    expect(view.count).toBeUndefined();
    expect(calls).toBe(0);
    // Neither does a chain that applies it by its name.
    const mapped = ce.box([
      'Most',
      ['Sort', ['Unique', ['Map', 'src', ['List', 1, 2]]]],
    ]);
    expect(mapped.count).toBeUndefined();
    expect(calls).toBe(0);
  });

  test('a finiteness read does not evaluate the chain below a view', () => {
    // The count of `Most` evaluates its source, and the count of the outer
    // `Sort` is the count of `Most`.
    const ce = new ComputeEngine();
    const unique = ce.box(['Unique', ['List', 3, 1, 2]]);
    const evaluate = jest.spyOn(
      unique.operatorDefinition!,
      'evaluate' as never
    );
    for (const source of [unique, ce.function('Sort', [unique])]) {
      const view = ce.function('Reverse', [
        ce.function('Sort', [ce.function('Most', [source])]),
      ]);
      expect(view.isFiniteCollection).toBe(true);
      expect(evaluate).not.toHaveBeenCalled();
      expect(view.count).toBe(2);
      expect(evaluate).toHaveBeenCalled();
      evaluate.mockClear();
    }
  });

  test('a count draws no random number', () => {
    const ce = new ComputeEngine();
    const source = ['Unique', ['RandomShuffle', ['List', 3, 1, 2]]];
    expect(ce.box(['Most', ['Sort', source]] as never).count).toBeUndefined();
  });

  test('the count of a source with no value is unknown', () => {
    const ce = new ComputeEngine();
    ce.declare('xs', 'list<integer>');
    const e = ce.box(['Most', ['Sort', ['Unique', 'xs']]]);
    expect(e.count).toBeUndefined();
    expect(e.isFiniteCollection).toBeUndefined();
  });
});

describe('AN ERROR VALUE OF THE SOURCE IS THE VALUE OF THE NODE', () => {
  function errorEngine(): ComputeEngine {
    const ce = new ComputeEngine();
    // Both functions return a string for a positive argument, which their
    // declared result refuses: the call with `1` evaluates to an
    // `incompatible-type` error. The other branch conforms to the declared
    // result, so the assignment is accepted.
    ce.declare('f', '(integer) -> integer');
    ce.assign(
      'f',
      ce.box(['Function', ['If', ['Greater', 'x', 0], "'hello'", 1], 'x'])
    );
    ce.declare('h', '(integer) -> list<integer>');
    ce.assign(
      'h',
      ce.box([
        'Function',
        ['If', ['Greater', 'x', 0], "'hello'", ['List', 'x']],
        'x',
      ])
    );
    return ce;
  }

  const ERROR = `["ErrorCode","'incompatible-type'","'list<integer>'","'string'"],"'hello'"`;

  test.each([
    [
      ['Map', ['Function', 'x', 'x'], ['h', 1]],
      `["Error",${ERROR},["ErrorTrace",["ErrorFrame","'Map'",2]]]`,
    ],
    [
      ['Dedup', ['h', 1]],
      `["Error",${ERROR},["ErrorTrace",["ErrorFrame","'Dedup'",1]]]`,
    ],
    [
      ['Reduce', ['h', 1], 'Add', 0],
      `["Error",${ERROR},["ErrorTrace",["ErrorFrame","'Reduce'",1]]]`,
    ],
    [
      ['Comprehension', 'x', ['Element', 'x', ['h', 1]]],
      `["Error",${ERROR},["ErrorTrace",["ErrorFrame","'Comprehension'",2]]]`,
    ],
    // The declared result of `f`, `integer`, cannot be a collection: the
    // domain is refused when it is boxed (CE-1682), as the source of
    // `Dedup(f(1))` is, and the call is not evaluated.
    [
      ['Comprehension', 'x', ['Element', 'x', ['f', 1]]],
      `["Comprehension","x",["Element","x",["Error",["ErrorCode","'incompatible-type'","'collection'","'integer'"],["f",1]]]]`,
    ],
  ])('%j', async (input, expected) => {
    const ce = errorEngine();
    const e = ce.box(input as never);
    expect(json(e.evaluate())).toBe(expected);
    expect(json(await e.evaluateAsync())).toBe(expected);
  });
});

describe('A SOURCE WHOSE VALUE IS NOT A COLLECTION IS AN ERROR', () => {
  function scalarEngine(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('u', 'tuple<any, any>');
    ce.assign('u', ce.box(['Tuple', 5, 6]));
    return ce;
  }

  test.each([
    [
      ['Map', ['Function', 'x', 'x'], ['At', 'u', 1]],
      `["Error",["ErrorCode","'incompatible-type'","'collection'","'5'"],5,["ErrorTrace",["ErrorFrame","'Map'",2]]]`,
    ],
    [
      ['ArgMax', ['At', 'u', 1]],
      `["Error",["ErrorCode","'incompatible-type'","'indexed_collection'","'5'"],5,["ErrorTrace",["ErrorFrame","'ArgMax'",1]]]`,
    ],
    [
      ['Comprehension', 'x', ['Element', 'x', ['At', 'u', 1]]],
      `["Error",["ErrorCode","'incompatible-type'","'collection'","'5'"],5,["ErrorTrace",["ErrorFrame","'Comprehension'",2]]]`,
    ],
  ])('%j', async (input, expected) => {
    const ce = scalarEngine();
    const e = ce.box(input as never);
    expect(json(e.evaluate())).toBe(expected);
    expect(json(await e.evaluateAsync())).toBe(expected);
  });

  test('a source that stays symbolic keeps the node symbolic', () => {
    const ce = new ComputeEngine();
    ce.declare('xs', 'list<integer>');
    const e = ce.box(['Dedup', ['Sort', 'xs']]);
    expect(json(e.evaluate())).toBe('["Dedup",["Sort","xs"]]');
    expect(json(e.evaluate({ materialization: true }))).toBe(
      '["Dedup",["Sort","xs"]]'
    );
  });
});

describe('THE DISPLAY PREVIEW DOES NOT EVALUATE THE SOURCE OF A VIEW', () => {
  test.each([
    [['Reverse', SRC], '\\operatorname{Reverse}(t[1])'],
    [['Dedup', SRC], '\\operatorname{Dedup}(t[1])'],
    [['Scan', SRC, 'Add'], '\\operatorname{Scan}(t[1], \\mathrm{Add})'],
  ])('%j', (input, latex) => {
    const ce = engine();
    const e = ce.box(input as never);
    expect(e.toLatex()).toBe(latex);
    expect(e.latex).toBe(latex);
  });

  test('a view over a counted source prints with no evaluation', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('src', {
      signature: '(integer) -> list<integer>',
      evaluate: () => {
        calls += 1;
        return ce.box(['List', 3, 1, 2]);
      },
    });
    const views = [
      ce.box(['Dedup', ['src', 1]]),
      ce.box(['Reverse', ['src', 1]]),
      // The facets of `Join` and its walk each evaluated an eager operand:
      // its preview called `src` three times.
      ce.box(['Join', ['src', 1], ['List', 4]]),
    ];
    for (const view of views) {
      view.toLatex();
      void view.latex;
      view.toString();
    }
    expect(calls).toBe(0);
    expect(views[2].toLatex()).toBe(
      '\\operatorname{Join}(\\operatorname{src}(1), \\bigl\\lbrack4\\bigr\\rbrack)'
    );
    // An explicit materialization evaluates the source, once per view.
    expect(json(views[1].evaluate({ materialization: true }))).toBe(
      '["List",2,1,3]'
    );
    expect(calls).toBe(1);
    expect(json(views[2].evaluate({ materialization: true }))).toBe(
      '["List",3,1,2,4]'
    );
    expect(calls).toBe(2);
    // The value of the view prints with no further evaluation.
    const value = views[2].evaluate();
    const afterEvaluate = calls;
    expect(value.toLatex()).toBe('\\bigl\\lbrack3, 1, 2, 4\\bigr\\rbrack');
    expect(calls).toBe(afterEvaluate);
  });
});

describe('A SOURCE REFUSED AT BOXING IS AN ERROR OPERAND', () => {
  // The canonical handler of a lazy collection operator refuses a source that
  // is provably not a collection. The call is then the operator over the
  // error, as `Sort(5)` is: invalid and typed `error`.
  function refusalEngine(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('f', '(integer) -> integer');
    ce.declare('p', '(integer) -> unknown');
    ce.assign('p', ce.box(['Function', 5, 'x']));
    ce.declare('n', 'integer');
    return ce;
  }

  const notCollection = (expected: string, actual: string, where: unknown) =>
    `["Error",["ErrorCode","'incompatible-type'","'${expected}'","'${actual}'"],${JSON.stringify(where)}]`;

  test.each([
    [
      ['Map', ['Function', 'x', 'x'], 5],
      `["Map",["Function",["Block","x"],"x"],${notCollection('collection', '5', 5)}]`,
    ],
    [['Dedup', 5], `["Dedup",${notCollection('collection', '5', 5)}]`],
    [
      ['ArgMax', 5],
      `["ArgMax",${notCollection('indexed_collection', '5', 5)}]`,
    ],
    [
      ['Filter', 5, ['Function', ['Greater', 'x', 0], 'x']],
      `["Filter",${notCollection('collection', '5', 5)},["Function",["Block",["Less",0,"x"]],"x"]]`,
    ],
    [
      ['Map', ['Function', 'x', 'x'], ['f', 1]],
      `["Map",["Function",["Block","x"],"x"],${notCollection('collection', 'integer', ['f', 1])}]`,
    ],
    [
      ['Map', ['Function', 'x', 'x'], ['p', 'n']],
      `["Map",["Function",["Block","x"],"x"],${notCollection('collection', 'integer', ['p', 'n'])}]`,
    ],
  ])('box route: %j', (input, expected) => {
    const ce = refusalEngine();
    const e = ce.box(input as never);
    expect(json(e)).toBe(expected);
    expect(e.isValid).toBe(false);
    expect(e.isCanonical).toBe(true);
    expect(e.type.toString()).toBe('error');
  });

  test.each([
    [
      '\\operatorname{Dedup}(5)',
      `["Dedup",${notCollection('collection', '5', 5)}]`,
    ],
    [
      '\\mathrm{Map}(x \\mapsto x, 5)',
      `["Map",["Function",["Block","x"],"x"],${notCollection('collection', '5', 5)}]`,
    ],
  ])('parse route: %s', (latex, expected) => {
    const e = refusalEngine().parse(latex);
    expect(json(e)).toBe(expected);
    expect(e.isValid).toBe(false);
  });

  test('an operator with a handler evaluates to the error', () => {
    const ce = refusalEngine();
    expect(json(ce.box(['ArgMax', 5]).evaluate())).toBe(
      `["Error",["ErrorCode","'incompatible-type'","'indexed_collection'","'5'"],5,["ErrorTrace",["ErrorFrame","'ArgMax'",1]]]`
    );
    expect(json(ce.box(['Reduce', 5, 'Add', 0]).evaluate())).toBe(
      `["Error",["ErrorCode","'incompatible-type'","'collection'","'5'"],5,["ErrorTrace",["ErrorFrame","'Reduce'",1]]]`
    );
  });

  test('a source that may be a collection is not refused', () => {
    const ce = refusalEngine();
    ce.declare('xs', 'list<integer>');
    for (const input of [
      ['Map', ['Function', 'x', 'x'], 'xs'],
      ['Map', ['Function', 'x', 'x'], 'Missing'],
      ['Dedup', ['List', 1, 2]],
    ])
      expect(ce.box(input as never).isValid).toBe(true);
  });
});

describe('A REFUSAL AT BOXING DOES NOT READ THE VALUE OF A SYMBOL', () => {
  // A canonical form must not depend on the value assigned to a symbol. The
  // type of a symbol declared `unknown` or `any` and assigned `5` is `integer`
  // (inferred from the value) or `any`. The call over the symbol is not
  // refused at boxing, so it reads the value that the symbol has when it is
  // evaluated.
  test.each([
    [
      'unknown',
      ['Map', ['Function', ['Multiply', 2, 'x'], 'x'], 'n'],
      '["List",2,4,4]',
    ],
    ['unknown', ['Dedup', 'n'], '["List",1,2]'],
    [
      'any',
      ['Map', ['Function', ['Multiply', 2, 'x'], 'x'], 'n'],
      '["List",2,4,4]',
    ],
    ['any', ['Dedup', 'n'], '["List",1,2]'],
  ])('n: %s, %j', async (type, input, expected) => {
    const ce = new ComputeEngine();
    ce.declare('n', type);
    ce.assign('n', 5);
    const e = ce.box(input as never);
    expect(e.isValid).toBe(true);
    if (type === 'unknown') {
      expect(() => ce.assign('n', ce.box(['List', 1, 2, 2]))).toThrow(
        /not compatible/
      );
      expect(e.evaluate().isValid).toBe(false);
      return;
    }
    ce.assign('n', ce.box(['List', 1, 2, 2]));
    expect(json(e.evaluate({ materialization: true }))).toBe(expected);
    expect(json(await e.evaluateAsync({ materialization: true }))).toBe(
      expected
    );
  });
});

describe('A SYMBOL WHOSE VALUE IS NOT A COLLECTION', () => {
  // The symbol `n` is declared `any` and assigned `5`. The call is
  // canonical (the boxing does not read the value), and its evaluation reads
  // the value: `5` is not a collection, so the value of the call is an
  // `incompatible-type` error. After `n` is assigned a list, the same call
  // evaluates over the list.
  test.each([
    [
      ['Map', ['Function', ['Multiply', 2, 'x'], 'x'], 'n'],
      'collection',
      '[2,4,4]',
    ],
    [['Dedup', 'n'], 'collection', '[1,2]'],
    [['Reduce', 'n', 'Add', 0], 'collection', '5'],
    [['ArgMax', 'n'], 'indexed_collection', '2'],
  ])('lazy: %j', async (input, expected, afterList) => {
    const ce = new ComputeEngine();
    ce.declare('n', 'any');
    ce.assign('n', 5);
    const e = ce.box(input as never);
    expect(e.isCanonical).toBe(true);
    const error = `Error(ErrorCode("incompatible-type", "${expected}", "5"), 5)`;
    expect(e.evaluate().toString()).toBe(error);
    expect((await e.evaluateAsync()).toString()).toBe(error);
    ce.assign('n', ce.box(['List', 1, 2, 2]));
    expect(e.evaluate({ materialization: true }).toString()).toBe(afterList);
  });

  test.each([
    [['Sort', 'n'], '[1,2,2]'],
    [['Count', 'n'], '3'],
    [['Length', 'n'], '3'],
  ])('eager: %j', (input, afterList) => {
    const ce = new ComputeEngine();
    ce.declare('n', 'any');
    ce.assign('n', 5);
    const e = ce.box(input as never);
    expect(e.isValid).toBe(true);
    expect(e.evaluate().isValid).toBe(false);
    ce.assign('n', ce.box(['List', 2, 1, 2]));
    expect(e.evaluate({ materialization: true }).toString()).toBe(afterList);
  });

  test('a symbol declared with a scalar type is refused at boxing', () => {
    const ce = new ComputeEngine();
    ce.declare('n', 'integer');
    ce.assign('n', 5);
    expect(ce.box(['Sort', 'n']).isValid).toBe(false);
    expect(
      ce.box(['Map', ['Function', ['Multiply', 2, 'x'], 'x'], 'n']).isValid
    ).toBe(false);
  });
});

describe('A REFUSAL AT BOXING DOES NOT READ AN INFERRED TYPE', () => {
  // One engine for both uses: `Apply(Add(_, 1), 2)` infers the type `number`
  // for the wildcard `_`. The later `Filter(_, IsEven)` is not refused for
  // that type: `_` is substituted by the list when `Apply` is evaluated.
  test('a wildcard source after a numeric use of the wildcard', () => {
    const ce = new ComputeEngine();
    expect(json(ce.box(['Apply', ['Add', '_', 1], 2]).evaluate())).toBe('3');
    const e = ce.box([
      'ListFrom',
      ['Apply', ['Filter', '_', 'IsEven'], ['List', 1, 2, 3, 4]],
    ]);
    expect(e.isValid).toBe(true);
    expect(json(e.evaluate())).toBe('["List",2,4]');
  });
});

describe('AN ELEMENT READ OF AN UNDECLARED LIST OF LISTS', () => {
  // With no declaration, the type of `At(t, 1)` is
  // `missing | vector<integer^1> | vector<integer^3>`: the read can be out of
  // range. Every present value of that type is a collection, so the read is a
  // source of the lazy operator.
  function undeclaredEngine(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.assign('t', ce.box(['List', ['List', 3, 1, 2], ['List', 4]]));
    return ce;
  }

  test.each([
    [['Numerator', SRC], '["List",3,1,2]'],
    [['Map', ['Function', ['Multiply', 2, 'x'], 'x'], SRC], '["List",6,2,4]'],
    [['Reverse', SRC], '["List",2,1,3]'],
    [['Join', SRC, ['List', 4]], '["List",3,1,2,4]'],
    [['Scan', SRC, 'Add'], '["List",3,4,6]'],
  ])('evaluate: %j', async (input, expected) => {
    const ce = undeclaredEngine();
    const e = ce.box(input as never);
    expect(json(e.evaluate({ materialization: true }))).toBe(expected);
    expect(json(await e.evaluateAsync({ materialization: true }))).toBe(
      expected
    );
  });

  test.each([
    [
      ['Map', ['Function', ['Multiply', 2, 'x'], 'x'], SRC],
      'Map((x) => 2x, At(t, 1))',
    ],
    [['Reverse', SRC], 'Reverse(At(t, 1))'],
    [['Join', SRC, ['List', 4]], 'Join(At(t, 1), [4])'],
    [['Dedup', SRC], 'Dedup(At(t, 1))'],
  ])(
    'the display preview prints the view as written: %j',
    (input, expected) => {
      const e = undeclaredEngine().box(input as never);
      expect(e.toString()).toBe(expected);
    }
  );
});

describe('THE ASYNCHRONOUS ROUTE INSIDE A SUM', () => {
  // The source reads the index of the enclosing `Sum`. On the asynchronous
  // route, the work after an `await` runs in the context of the evaluation,
  // so it gives the same value as the synchronous route.
  test.each([
    [['ArgMax', ['At', 't', 'k']], '3'],
    [['Length', ['Dedup', ['At', 't', 'k']]], '6'],
    [['Reduce', ['At', 't', 'k'], 'Add', 'k'], '23'],
  ])('%j', async (body, expected) => {
    const ce = new ComputeEngine();
    ce.assign('t', ce.box(['List', ['List', 3, 1, 2], ['List', 4, 9, 1]]));
    const e = ce.box(['Sum', body, ['Element', 'k', ['Range', 1, 2]]] as never);
    expect(json(e.evaluate())).toBe(expected);
    expect(json(await e.evaluateAsync())).toBe(expected);
  });
});

describe('A lazy node inside a Sum', () => {
  // A function literal in the body of a `Sum` or a `Product` reads the index
  // of the current iteration. An asynchronous evaluation runs the body in an
  // activation of the local scope of the big operator (a copy with its own
  // index), and a call of the literal must chain to that activation, not to
  // the local scope, which holds the value that the last synchronous
  // evaluation assigned. Each node is evaluated synchronously first, then
  // asynchronously: the two values are the same.
  test.each([
    [
      'Sum',
      [
        'Reduce',
        ['Map', ['Function', ['Multiply', 'k', 'x'], 'x'], ['List', 1, 1]],
        'Add',
        0,
      ],
      '6',
    ],
    [
      'Sum',
      [
        'Reduce',
        ['At', 't', 'k'],
        ['Function', ['Add', 'a', 'b', 'k'], 'a', 'b'],
        0,
      ],
      '29',
    ],
    [
      'Product',
      [
        'Reduce',
        ['Map', ['Function', ['Multiply', 'k', 'x'], 'x'], ['List', 1, 1]],
        'Add',
        0,
      ],
      '8',
    ],
    [
      'Product',
      [
        'Reduce',
        ['At', 't', 'k'],
        ['Function', ['Add', 'a', 'b', 'k'], 'a', 'b'],
        0,
      ],
      '180',
    ],
  ])('%s of %j', async (op, body, expected) => {
    const ce = new ComputeEngine();
    ce.assign('t', ce.box(['List', ['List', 3, 1, 2], ['List', 4, 9, 1]]));
    const e = ce.box([op, body, ['Element', 'k', ['Range', 1, 2]]] as never);
    expect(json(e.evaluate())).toBe(expected);
    expect(json(await e.evaluateAsync())).toBe(expected);
  });
});

describe('A MATERIALIZED VIEW OVER A CALL WHOSE TYPE IS NOT A COLLECTION TYPE', () => {
  // The value of a call typed `any`, `unknown` or a union can be a collection:
  // the view is materialized after the call is evaluated. (CE-4262)
  const materialized = { materialization: true } as const;

  test('a user function that gives a list or a number', async () => {
    const ce = new ComputeEngine();
    ce.assign(
      'q',
      ce.box([
        'Function',
        ['If', ['Greater', 'n', 0], ['List', 'n', 2, 3], 5],
        'n',
      ])
    );
    const e = ce.box(['Reverse', ['q', 1]]);
    expect(e.evaluate().toString()).toBe('[3,2,1]');
    expect(json(e.evaluate(materialized))).toBe('["List",3,2,1]');
    expect(json(await e.evaluateAsync(materialized))).toBe('["List",3,2,1]');
    // A value that is not a collection is the error of the plain evaluation.
    const bad = ce.box(['Reverse', ['q', -1]]);
    expect(json(bad.evaluate(materialized))).toBe(json(bad.evaluate()));
    expect(bad.evaluate(materialized).isValid).toBe(false);
  });

  const VALUES: Record<string, unknown> = {
    list: ['List', 1, 2, 3],
    range: ['Range', 1, 3],
    string: "'abc'",
  };
  const VIEWS: [unknown, unknown, string][] = [
    [['Reverse', ['h']], ['List', 3, 2, 1], "'cba'"],
    [['Rest', ['h']], ['List', 2, 3], "'bc'"],
    [['Take', ['h'], 2], ['List', 1, 2], "'ab'"],
    [['Reverse', ['Rest', ['h']]], ['List', 3, 2], "'cb'"],
    [
      ['Reverse', ['If', ['Greater', 2, 1], ['h'], ['List', 4, 5]]],
      ['List', 3, 2, 1],
      "'cba'",
    ],
  ];
  const cases = ['any', 'unknown', 'list<integer> | string'].flatMap((type) =>
    Object.keys(VALUES).flatMap((kind) =>
      VIEWS.map(
        ([view, list, string]) =>
          [type, kind, view, kind === 'string' ? string : list] as const
      )
    )
  );
  test.each(cases)(
    'a host function () -> %s that gives a %s: %j',
    async (type, kind, view, expected) => {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('h', {
        signature: `() -> ${type}`,
        evaluate: () => {
          calls += 1;
          return ce.box(VALUES[kind] as never);
        },
      });
      const e = ce.box(view as never);
      expect(json(e.evaluate(materialized))).toBe(JSON.stringify(expected));
      expect(calls).toBe(1);
      expect(json(await e.evaluateAsync(materialized))).toBe(
        JSON.stringify(expected)
      );
    }
  );

  test('printing the view does not call the function', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('h', {
      signature: '() -> any',
      evaluate: () => {
        calls += 1;
        return ce.box(['List', 1, 2, 3]);
      },
    });
    expect(ce.box(['Reverse', ['h']]).toString()).toBe('Reverse(h())');
    expect(calls).toBe(0);
  });

  test('a view nested 12 deep', async () => {
    const ce = new ComputeEngine();
    ce.declare('h', {
      signature: '() -> any',
      evaluate: () => ce.box(['Range', 1, 14]),
    });
    let view: unknown = ['h'];
    for (let i = 0; i < 12; i++) view = ['Rest', view];
    const e = ce.box(view as never);
    expect(json(e.evaluate(materialized))).toBe('["List",13,14]');
    expect(json(await e.evaluateAsync(materialized))).toBe('["List",13,14]');
  });

  // Before its operand is evaluated, `Join` is not known to be indexed, and
  // its elements would be listed as a set.
  test('Join and Append keep the order and the duplicates of a list', () => {
    const ce = new ComputeEngine();
    ce.declare('h', {
      signature: '() -> any',
      evaluate: () => ce.box(['List', 3, 1, 3]),
    });
    ce.declare('h2', {
      signature: '() -> any',
      evaluate: () => ce.box(['List', 9, 2]),
    });
    expect(
      json(ce.box(['Join', ['h'], ['List', 1]]).evaluate(materialized))
    ).toBe('["List",3,1,3,1]');
    expect(json(ce.box(['Append', ['h'], 1]).evaluate(materialized))).toBe(
      '["List",3,1,3,1]'
    );
    // No repeated element: the set would have the same count as the list.
    expect(
      json(ce.box(['Join', ['h2'], ['List', 1]]).evaluate(materialized))
    ).toBe('["List",9,2,1]');
  });
});

describe('A SLICE IN A FUNCTION BODY READS THE CURRENT ARGUMENT', () => {
  // The bounds of a `Slice` are memoized on the node. The node in the body of
  // a function is the same node for every call, so the memo must be
  // invalidated when a parameter takes a new value.
  test('Characters of a Slice over the parameter, mapped', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Map',
      [
        'Function',
        ['Characters', ['Slice', "'49142'", 'i', ['Add', 'i', 2]]],
        'i',
      ],
      ['Range', 1, 3],
    ]);
    expect(e.evaluate({ materialization: true }).toString()).toBe(
      '[["4","9","1"],["9","1","4"],["1","4","2"]]'
    );
  });

  // The facts that a type handler reads (the sign of an operand, through
  // `ExpressionOperandFacts` in `operand-descriptor.ts`) are computed for
  // one derivation and are not kept between two calls; the sign of a node is
  // memoized on the engine generation, which a call moves. Each call reads
  // the value of its own argument.
  test.each([
    [
      '\\mathrm{Map}(i \\mapsto \\operatorname{sgn}(i), [-1, 2, 0])',
      '[-1,1,0]',
    ],
    ['\\mathrm{Map}(i \\mapsto \\sqrt{i^2}, [-2, 3])', '[2,3]'],
    ['\\mathrm{Map}(i \\mapsto |i| + i, [-2, 3])', '[0,6]'],
    [
      '\\mathrm{Map}(i \\mapsto \\operatorname{sgn}(i) \\cdot i, [-1, 2, -3])',
      '[1,2,3]',
    ],
  ])('a sign read in the body: %s', (latex, expected) => {
    const ce = new ComputeEngine();
    expect(ce.parse(latex).evaluate({ materialization: true }).toString()).toBe(
      expected
    );
  });

  test('a sign read in the body of a function called twice', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.parse('i \\mapsto \\operatorname{sgn}(i) \\cdot i'));
    expect(ce.parse('h(-2)').evaluate().toString()).toBe('2');
    expect(ce.parse('h(3)').evaluate().toString()).toBe('3');
  });
});

describe('CE-4177: A NUMERIC REQUEST READS THE EXACT ELEMENTS OF THE SOURCE', () => {
  test('CE-5195: the minimum and its search read the same floats through a view', async () => {
    const ce = new ComputeEngine();
    const cell = (k: number) =>
      ['Square', ['Subtract', 'y', ['Divide',
        ['Add', k, ['Mod', ['Multiply', 10000, ['Sin', k]], 1]], 4]]] as const;
    ce.box([
      'DefineFunction', 'd',
      ['Function', ['List', ...[2, 3, 5, 6].map(cell)], 'y'],
    ]).evaluate();
    const d = ce.box(['d', -0.8]);
    const f = ce.box(['Function', ['Which', ['Equal', 'w', ['Min', d]], 1, 'True', 0], 'w']);
    for (const source of [
      d,
      ce.box(['Take', d, 3]),
      ce.box(['Map', ['Function', 'q', 'q'], d]),
    ]) {
      const found = ce.box(['Max', ['Map', f, source]]);
      expect(found.evaluate().json).toBe(1);
      expect(found.N().json).toBe(1);
      expect((await found.evaluateAsync({ numericApproximation: true })).json).toBe(1);
    }
  });

  const ROOTS = ['List', ['Sqrt', 2], ['Sqrt', 3], ['Sqrt', 5]];
  const SQUARE = ['Function', ['Floor', ['Multiply', 'w', 'w']], 'w'];
  const value = (source: string): string =>
    String(executeEpsil(new ComputeEngine(), source).value);

  test('the program of the issue, and the list held by a variable', () => {
    expect(
      value('N(map(w => floor(w * w), dedup([sqrt(2), sqrt(3), sqrt(5)])))')
    ).toBe('[2,3,5]');
    expect(
      value(`let r = map(w => floor(w * w), dedup([sqrt(2), sqrt(3), sqrt(5)]))
N(r)`)
    ).toBe('[2,3,5]');
  });

  test('`N` of a map over a list literal', () => {
    expect(
      value('N(map(w => floor(w * w), [sqrt(2), sqrt(3), sqrt(5)]))')
    ).toBe('[2,3,5]');
  });

  test('a source computed by a function that does not iterate', () => {
    for (const source of [
      'sort([sqrt(k) for k in [2, 3, 5]])',
      'sort(map(r, [2, 3, 5]))',
      'sort([r(2), r(3), r(5)])',
      's([sqrt(2), sqrt(3), sqrt(5)])',
    ])
      expect(
        value(`function r(k) { sqrt(k) }
function s(xs) { sort(xs) }
N(map(w => floor(w * w), ${source}))`)
      ).toBe('[2,3,5]');
  });

  test('boxed, on both routes', async () => {
    const ce = new ComputeEngine();
    ce.declare('several', {
      signature: '(number) -> collection',
      evaluate: () => ce.function('Sequence', (ROOTS as any).slice(1)),
    });
    ce.declare('bad', {
      signature: '(number) -> collection',
      evaluate: () => ce.error('no'),
    });
    const failed = ['Error', "'no'"];
    const options = { numericApproximation: true, materialization: true };
    for (const [source, tail] of [
      [ROOTS, []],
      [['Unique', ROOTS], []],
      [['Sort', ROOTS], []],
      [['At', ['Tuple', ROOTS, ROOTS], 1], []],
      [['Dedup', ['Rest', ['List', 0, ['several', 1], ['bad', 1]]]], [failed]],
    ]) {
      const expr = ce.box(['Map', SQUARE, source] as any);
      const expected = ['List', 2, 3, 5, ...tail];
      expect(expr.evaluate(options).json).toEqual(expected);
      expect((await expr.evaluateAsync(options)).json).toEqual(expected);
    }
    const add = ['Function', ['Add', 'a', ['Floor', ['Multiply', 'b', 'b']]]];
    const reduce = ['Reduce', ['Sort', ROOTS], [...add, 'a', 'b'], 0];
    expect(ce.box(reduce as any).N().json).toBe(10);
  });

  test('`Dedup` compares the numeric values of its source', () => {
    const ce = new ComputeEngine();
    const source = ['Sort', ['List', ['Rational', 1, 2], 0.5]];
    expect(
      ce
        .box(['Dedup', source] as any)
        .evaluate({ numericApproximation: true, materialization: true }).json
    ).toEqual(['List', 0.5]);
  });

  // The last digits of a float can differ between the exact evaluation of an
  // expression and its evaluation under the request, which the function reads.
  test('a float element is equal to the same expression in the function', async () => {
    const hash = (k: number) => ['Mod', ['Multiply', 10000, ['Sin', k]], 1];
    const cell = (k: number) => [
      'Square',
      ['Subtract', 'y', ['Divide', ['Add', k, hash(k)], 4]],
    ];
    const cells = [2, 3, 5, 6].map(cell);
    for (const elements of [
      cells,
      // The exact element is kept, and the floats are replaced
      [...cells, ['Multiply', 100, ['Sqrt', 3]]],
      [...cells, 'PositiveInfinity'],
    ]) {
      const ce = new ComputeEngine();
      ce.tolerance = 0;
      const body = ['Function', ['List', ...elements], 'y'];
      ce.box(['DefineFunction', 'd', body] as any).evaluate();
      const d = ['d', -0.8];
      const isMin = (w: string) => ['Equal', w, ['Min', d]];
      const mark = (w: string) => ['Which', isMin(w), 1, 'True', 0];
      const map = ['Map', ['Function', mark('w'), 'w'], d];
      for (const json of [
        // The callback of a `Map` is evaluated with the request.
        ['Max', map],
        // The other callbacks are evaluated exactly.
        ['Length', ['Filter', d, ['Function', isMin('w'), 'w']]],
        ['Reduce', d, ['Function', ['Add', 'a', mark('w')], 'a', 'w'], 0],
        ['Max', ['Comprehension', mark('w'), ['Element', 'w', d]]],
      ]) {
        const expr = ce.box(json as any);
        expect(expr.evaluate().json).toBe(1);
        expect(expr.N().json).toBe(1);
        const awaited = await expr.evaluateAsync({
          numericApproximation: true,
        });
        expect(awaited.json).toBe(1);
      }
      const marks = [1, ...elements.slice(1).map(() => 0)];
      const view = ce.box(map as any);
      expect([...view.N().each()].map((x) => x.json)).toEqual(marks);
      const options = { numericApproximation: true, materialization: true };
      expect(view.evaluate(options).json).toEqual(['List', ...marks]);
    }
    // A view over the source, and a set, whose elements have another order
    // under the request
    const ce = new ComputeEngine();
    const body = ['Function', ['List', ...cells], 'y'];
    ce.box(['DefineFunction', 'd', body] as any).evaluate();
    const d = ['d', -0.8];
    const isMin = ['Equal', 'w', ['Min', d]];
    const mark = ['Function', ['Which', isMin, 1, 'True', 0], 'w'];
    for (const source of [
      ['Reverse', d],
      ['Rest', ['Reverse', d]],
      ['Dedup', d],
      ['Filter', d, ['Function', ['Less', 'w', 100], 'w']],
      ['Filter', d, ['Function', isMin, 'w']],
    ])
      expect(ce.box(['Max', ['Map', mark, source]] as any).N().json).toBe(1);
    ce.box([
      'DefineFunction',
      's',
      ['Function', ['Set', 'y', 'Pi'], 'y'],
    ] as any).evaluate();
    // A predicate that is not decided keeps its elements
    const undecided = ['Filter', d, ['Function', ['Less', 'w', 'z'], 'w']];
    expect(ce.box(undecided as any).N().operator).toBe('Filter');
    // A view that a call returns reads the locals of the call
    expect(
      value(`function g(y) { let k = 10.5; join([y / 3], map(v => v + k, [1, 2])) }
N(map(w => 2w, g(0.5)))`)
    ).toBe('[0.333333333333333333333,23,25]');
    const twice = ['Function', ['Multiply', 2, 'w'], 'w'];
    expect(ce.box(['Max', ['Map', twice, ['s', 4.5]]] as any).N().re).toBe(9);
    expect(value('N(map(w => floor(w * w), sort([sqrt(3), 0.5])))')).toBe(
      '[0,3]'
    );
  });

  test('a source with a value only under a numeric request', () => {
    const ce = new ComputeEngine();
    ce.declare('numeric', {
      signature: '(number) -> list<number>',
      evaluate: (_ops, { numericApproximation }) =>
        numericApproximation ? ce.box(['List', 1.5, 2.5]) : undefined,
    });
    expect(
      ce
        .box(['Map', SQUARE, ['numeric', 1]] as any)
        .evaluate({ numericApproximation: true, materialization: true }).json
    ).toEqual(['List', 2, 6]);
  });

  test('a source with an effect is evaluated once', () => {
    const ce = new ComputeEngine();
    let runs = 0;
    ce.declare('roots', {
      signature: '(number) -> list<number>',
      pure: false,
      evaluate: () => {
        runs += 1;
        return ce.box(ROOTS as any);
      },
    });
    expect(
      ce
        .box(['Map', SQUARE, ['roots', 1]] as any)
        .evaluate({ numericApproximation: true, materialization: true }).json
    ).toEqual(['List', 2, 3, 5]);
    expect(runs).toBe(1);
  });

  test('a host function with an effect runs once when it is numeric only', async () => {
    const ce = new ComputeEngine();
    let runs = 0;
    ce.declare('roots', {
      signature: '(number) -> list<number>',
      pure: false,
      evaluate: (_ops, { numericApproximation }) => {
        runs += 1;
        return numericApproximation ? ce.box(['List', 2, 3, 5]) : undefined;
      },
    });
    executeEpsil(
      ce,
      `function f(x) { roots(x) }
function g(x) { sort(f(x)) }
let h = x => roots(x)`
    );
    const options = { numericApproximation: true, materialization: true };
    for (const source of [
      ['roots', 1],
      ['Sort', ['roots', 1]],
      ['f', 1],
      ['g', 1],
      ['h', 1],
      ['Apply', ['Function', ['roots', 'x'], 'x'], 1],
    ]) {
      const expr = ce.box(['Map', SQUARE, source] as any);
      runs = 0;
      expect(expr.evaluate(options).json).toEqual(['List', 4, 9, 25]);
      expect(runs).toBe(1);
      const awaited = await expr.evaluateAsync(options);
      expect(awaited.json).toEqual(['List', 4, 9, 25]);
      expect(runs).toBe(2);
    }
  });

  test('a value provider of a branch that is not taken is not called', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('k', {
      isConstant: true,
      value: () => {
        calls += 1;
        return ce.number(7);
      },
    } as any);
    ce.declare('c', 'boolean');
    ce.assign('c', true);
    const source = ['Sort', ['If', 'c', ROOTS, ['List', 'k']]];
    const expr = ce.box(['Map', SQUARE, source] as any);
    const before = calls;
    const options = { numericApproximation: true, materialization: true };
    expect(expr.evaluate(options).json).toEqual(['List', 2, 3, 5]);
    expect(calls).toBe(before);
  });

  test('an element with an effect leaves the other elements exact', async () => {
    const ce = new ComputeEngine();
    let runs = 0;
    ce.declare('tick', {
      signature: '(number) -> number',
      pure: false,
      evaluate: () => {
        runs += 1;
        return ce.number(4);
      },
    });
    const source = ['Sort', [...ROOTS, ['tick', 1]]];
    const expr = ce.box(['Map', SQUARE, source] as any);
    const options = { numericApproximation: true, materialization: true };
    expect(expr.evaluate(options).json).toEqual(['List', 2, 3, 5, 16]);
    expect(runs).toBe(1);
    const awaited = await expr.evaluateAsync(options);
    expect(awaited.json).toEqual(['List', 2, 3, 5, 16]);
    expect(runs).toBe(2);
  });

  test('an operator that iterates, applied through a composition', () => {
    const ce = new ComputeEngine();
    const step = ['Function', ['Multiply', 4, 'z', ['Subtract', 1, 'z']], 'z'];
    const composed = ['Composition', 'Abs', 'FixedPoint'];
    const point = ['Apply', composed, step, ['Rational', 1, 3], 40];
    const value = ce
      .box(['Map', SQUARE, ['Sort', ['List', point, 2]]] as any)
      .evaluate({ numericApproximation: true, materialization: true });
    expect(value.count).toBe(2);
  });

  test('a renamed copy of an operator that iterates', () => {
    const ce = new ComputeEngine();
    const { name: _name, ...def } = (ce.lookupDefinition('FixedPoint') as any)
      .operator;
    ce.declare('MyFixedPoint', { ...def });
    const step = ['Function', ['Multiply', 4, 'z', ['Subtract', 1, 'z']], 'z'];
    const point = ['MyFixedPoint', step, ['Rational', 1, 3], 40];
    const value = ce
      .box(['Map', SQUARE, ['Sort', ['List', point, 2]]] as any)
      .evaluate({ numericApproximation: true, materialization: true });
    expect(value.count).toBe(2);
  });

  test('a host function with an effect and no value runs once', async () => {
    const ce = new ComputeEngine();
    let runs = 0;
    ce.declare('none', {
      signature: '(number) -> list<number>',
      pure: false,
      evaluate: () => {
        runs += 1;
        return undefined;
      },
    });
    const expr = ce.box(['Reduce', ['none', 1], 'Add', 0]);
    expr.evaluate({ numericApproximation: true });
    expect(runs).toBe(1);
    await expr.evaluateAsync({ numericApproximation: true });
    expect(runs).toBe(2);
  });

  test('a term of a sequence and the power of a matrix', () => {
    const ce = new ComputeEngine();
    ce.declareSequence('a', {
      base: { 0: ce.box(['Rational', 1, 3]) },
      recurrence: '4a_{n-1}(1-a_{n-1})',
    });
    const m = [
      'List',
      ['List', ['Rational', 1, 3], ['Rational', 2, 7]],
      ['List', ['Rational', 3, 11], ['Rational', 5, 13]],
    ];
    for (const source of [
      ['Sort', ['List', ['Subscript', 'a', 40], 1]],
      ['At', ['MatrixPower', m, 100000], 1],
      ['At', ['Power', m, 100000], 1],
    ]) {
      const value = ce
        .box(['Map', SQUARE, source] as any)
        .evaluate({ numericApproximation: true, materialization: true });
      expect(value.count).toBe(2);
    }
  });

  // The exact value of `4z(1 − z)` doubles in size at each step: 40 steps
  // from 1/3 do not end when they are computed exactly.
  test('a source that iterates is computed with floats', () => {
    for (const source of [
      'sort(take(iterate(z => 4z * (1 - z), 1/3), 40))',
      'orbit(1/3)',
      'last([orbit(1/3)])',
      'orbit2(39, 1/3)',
      '{"a": orbit2(39, 1/3)}["a"]',
    ])
      expect(
        value(`function orbit(z) {
  let out = [z]
  for i in 1..39 { z = 4z * (1 - z); out = [...out, z] }
  out
}
function orbit2(k, z) {
  if k == 0 { [z] } else { orbit2(k - 1, 4z * (1 - z)) }
}
N(count(map(z => floor(10z), ${source})))`)
      ).toMatch(/^(40|1)(\.0)?$/);
  });
});

describe('CE-5299: A NUMERIC REQUEST APPROXIMATES THE ELEMENT READ FROM A SELECTION', () => {
  const NUMERIC = { numericApproximation: true };
  const BELOW_5 = ['Function', ['Less', 'w', 5], 'w'];
  const IS_3 = [
    'Function',
    ['Equal', ['Floor', ['Multiply', 'w', 'w']], 3],
    'w',
  ];
  const ROOTS = ['List', ['Sqrt', 2], ['Sqrt', 3], ['Sqrt', 5]];
  const SIN_1 = /^0\.8414/;
  // The lazy collections that select elements of `source`.
  const selections = (source: unknown): unknown[] => [
    ['Filter', source, BELOW_5],
    ['TakeWhile', source, BELOW_5],
    ['DropWhile', source, ['Function', ['Greater', 'w', 5], 'w']],
    ['Comprehension', 'x', ['Element', 'x', source]],
    ['Take', ['Filter', source, BELOW_5], 9],
  ];
  const engine = (): ComputeEngine => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      `let h = x => [1/3, sin(x)]
let r = x => [sqrt(2), sqrt(x), sqrt(5)]`
    );
    return ce;
  };

  test('the program of the issue', async () => {
    const program = `let h = x => [1/3, sin(x)]
N(max(filter(h(1), w => w < 5)))`;
    expect(String(executeEpsil(new ComputeEngine(), program).value)).toMatch(
      SIN_1
    );
    expect(
      String((await executeEpsilAsync(new ComputeEngine(), program)).value)
    ).toMatch(SIN_1);
  });

  test('the largest and the last element', async () => {
    const ce = engine();
    for (const source of [
      ['h', 1],
      ['Sort', ['List', ['Rational', 1, 3], ['Sin', 1]]],
      ['List', ['Rational', 1, 3], ['Sin', 1]],
      // A float beside the exact elements
      ['Sort', ['List', ['Rational', 1, 3], 0.7, ['Sin', 1]]],
    ])
      for (const selection of selections(source))
        for (const read of [
          ['Max', selection],
          ['Last', selection],
          ['At', selection, -1],
          ['Last', ['Sort', selection]],
        ]) {
          const expr = ce.box(read as any);
          expect(String(expr.N())).toMatch(SIN_1);
          expect(String(await expr.evaluateAsync(NUMERIC))).toMatch(SIN_1);
          expect(String(ce.box(['N', read] as any).evaluate())).toMatch(SIN_1);
        }
  });

  test('the elements of the selection', async () => {
    const ce = engine();
    for (const selection of selections(['h', 1])) {
      const expr = ce.box(selection as any);
      for (const value of [expr.N(), await expr.evaluateAsync(NUMERIC)]) {
        const elements = [...value.each()].map(String);
        expect(elements).toHaveLength(2);
        expect(elements[0]).toMatch(/^0\.3333/);
        expect(elements[1]).toMatch(SIN_1);
      }
    }
  });

  test('a function still reads the exact elements', async () => {
    const ce = engine();
    const floor = ['Function', ['Floor', ['Multiply', 'w', 'w']], 'w'];
    const all = { ...NUMERIC, materialization: true };
    for (const source of [ROOTS, ['r', 3]])
      for (const selection of selections(source)) {
        expect(String(ce.box(['Find', selection, IS_3] as any).N())).toMatch(
          /^1\.732/
        );
        const count = ce.box(['CountIf', selection, IS_3] as any);
        expect(count.N().json).toBe(1);
        expect((await count.evaluateAsync(NUMERIC)).json).toBe(1);
        // A `Map` over `Take` of a call is not evaluated (`Take(r(3), 9)`).
        if ((selection as string[])[0] === 'Take' && source !== ROOTS) continue;
        const map = ce.box(['Map', floor, selection] as any);
        expect(map.evaluate(all).json).toEqual(['List', 2, 3, 5]);
        expect([...map.N().each()].map((x) => x.re)).toEqual([2, 3, 5]);
        const n = ce.box(['N', ['Map', floor, selection]] as any).evaluate();
        expect([...n.each()].map((x) => x.re)).toEqual([2, 3, 5]);
      }
    // A computed list with a float, whose selection is listed
    const mixed = ['Sort', ['List', 0.5, ['Sqrt', 3]]];
    expect(
      ce.box(['Map', floor, ['Filter', mixed, BELOW_5]] as any).evaluate(all)
        .json
    ).toEqual(['List', 0, 3]);
  });

  test('a function over a list made from a selection reads the exact elements', async () => {
    const ce = engine();
    const floor = ['Function', ['Floor', ['Multiply', 'w', 'w']], 'w'];
    const mixed = ['Filter', ['Sort', ['List', 0.5, ['Sqrt', 3]]], BELOW_5];
    for (const selection of [...selections(ROOTS), mixed])
      for (const list of [
        selection,
        ['Sort', selection],
        ['Unique', selection],
        ['ListFrom', selection],
        ['SetFrom', selection],
        ['Reverse', ['Sort', selection]],
      ]) {
        const count = ce.box(['CountIf', list, IS_3] as any);
        expect(count.N().json).toBe(1);
        expect((await count.evaluateAsync(NUMERIC)).json).toBe(1);
        const map = ce.box(['Map', floor, list] as any);
        expect([...map.N().each()].map((x) => x.re)).toContain(3);
        for (const n of [
          ['N', map],
          ['N', map, 30],
        ])
          expect(
            [
              ...ce
                .box(n as any)
                .evaluate()
                .each(),
            ].map((x) => x.re)
          ).toContain(3);
        expect(String(ce.box(['Max', list] as any).N())).toMatch(/^[12]\.\d/);
      }
  });

  test('`N` of a function over a selection is a finite list', () => {
    const value = (source: string): string =>
      String(executeEpsil(engine(), source).value);
    expect(
      value('N(map(w => floor(w * w), filter(r(3), w => w < 5)), 30)')
    ).toBe('[2,3,5]');
    // A function that reads a part of an element
    expect(
      value(
        'N(map(v => floor(v[1] * v[1]), filter([[1/3, 1], [sqrt(3), 2]], w => true)))'
      )
    ).toBe('[0,3]');
    // Two sources, with the digits of `N`
    expect(
      value(
        'N(map((a, b) => floor(a * a) + b, filter(r(3), w => w < 5), [1, 2, 3]), 30)'
      )
    ).toBe('[3,5,8]');
    // A function applied to one element
    expect(
      value('let f = w => floor(w * w)\nN(f(filter(r(3), w => w < 5)[2]))')
    ).toMatch(/^3(\.0)?$/);
    // The value of an inner `N` holds floats.
    const floats = ['N', ['SetFrom', ['Filter', ROOTS, BELOW_5]]];
    expect(
      engine()
        .box(['CountIf', floats, IS_3] as any)
        .N().json
    ).toBe(0);
  });

  test('a product rounds each element once', async () => {
    const ce = engine();
    const product = ce.box(['Multiply', 3, ['Filter', ['h', 1], BELOW_5]]);
    expect(product.N().at(1)?.re).toBe(1);
    expect((await product.evaluateAsync(NUMERIC)).at(1)?.re).toBe(1);
  });

  test('the type of the elements, and the compilation of a stored value', () => {
    const ce = engine();
    const value = ce.box(['Filter', ['h', 1], BELOW_5] as any).N();
    expectTypeBetween(value, { atMost: 'list<real>' });
    ce.assign('a', value);
    const compiled = compile(ce.box(['Multiply', ['At', 'a', 1], 'x']));
    expect(compiled.success).toBe(true);
    expect(compiled.run?.({ x: 3 })).toBeCloseTo(1);
    const interval = compile(ce.box(['Multiply', ['At', 'a', 1], 3]), {
      to: 'interval-js',
    });
    expect(interval.success).toBe(true);
    // `N` keeps the type of the elements.
    const n = ce.box(['N', ['Filter', ['h', 1], BELOW_5]] as any).evaluate();
    expectTypeBetween(n, { atMost: 'list<real>' });
  });

  test('the digits of `N(x, p)`', () => {
    const ce = engine();
    const same = ['Function', 'q', 'q'];
    for (const [x, digits] of [
      [['Sin', 1], '0.84147098480789650665250232163'],
      [['Sin', 1.5], '0.997494986604054430941723371141'],
    ]) {
      const selection = ['Filter', ['List', x], BELOW_5];
      for (const e of [selection, ['Map', same, selection]])
        expect(
          String(
            [
              ...ce
                .box(['N', e, 30] as any)
                .evaluate()
                .each(),
            ][0]
          )
        ).toBe(digits);
    }
  });

  test('a selection that is not decided stays as written', () => {
    const ce = engine();
    const below = ['Function', ['Less', 'w', 'z'], 'w'];
    for (const undecided of [
      ['Filter', 'xs', BELOW_5],
      ['Filter', ['h', 1], below],
    ])
      expect(ce.box(undecided as any).N().operator).toBe('Filter');
    // The operand that is a number is approximated.
    expect(
      String(ce.box(['Max', selections(['h', 1])[0], 'z'] as any).N())
    ).toMatch(/^max\(0\.8414\d*, "?z"?\)$/);
  });

  // The exact element is recorded for the value that is read. A record on a
  // constant of the engine would replace it in later, unrelated calls.
  test('the element read is not a shared constant', () => {
    const ce = engine();
    ce.precision = 'machine';
    const all = ['Function', 'True', 'w'];
    const last = (x: unknown) =>
      ce.box(['Last', ['Filter', ['List', ['Sqrt', 2], x], all]] as any).N();
    const infinite = last(['Power', 10, 800]);
    expect(infinite.isInfinity).toBe(true);
    expect(infinite).not.toBe(ce.PositiveInfinity);
    expect(last('Pi').isSame(ce.box('Pi').N())).toBe(true);
    expect(last('Pi')).not.toBe(ce.box('Pi').N());
  });

  test('a quotient by an element whose float is 0 keeps its sign', async () => {
    const small = ['Exp', ['Negate', ['Power', 10, 20]]];
    for (const x of [small, ['Negate', small]]) {
      const read = ['Max', ['Filter', ['List', x, -1], BELOW_5]];
      const quotient = engine().box(['Divide', 1, read] as any);
      const expected = x === small ? 'PositiveInfinity' : 'NegativeInfinity';
      expect(quotient.N().json).toBe(expected);
      expect((await quotient.evaluateAsync(NUMERIC)).json).toBe(expected);
    }
  });

  test('integers stay exact', () => {
    const ce = engine();
    const value = ce.box(['Max', ['Filter', ['Range', 1, 4], BELOW_5]] as any);
    expect(value.N().json).toBe(4);
  });
});

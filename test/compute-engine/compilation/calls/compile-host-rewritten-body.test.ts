/** CE-3046: a host's `compile` handler that rewrites the value of the body
 *  of a user function of an inferred result to another shape. Tycho's
 *  `Which` handler rewrites the scalar arm `-1` to `[-1, -1]`, so that
 *  every arm is a list, and its `evaluate` handler gives the same list. */
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { compile } from '../../../../src/compile.js';
import {
  isFunction,
  isNumber,
} from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';

/** The arms of a `Which` with each number arm made a list of the length of
 *  the first list arm, or `undefined` when there is no such pair. */
function broadcast(ce: ComputeEngine, args: readonly Expression[]) {
  const list = args.find((x, i) => i % 2 === 1 && isFunction(x, 'List'));
  if (!isFunction(list) || !args.some((x, i) => i % 2 === 1 && isNumber(x)))
    return undefined;
  return args.map((x, i) =>
    i % 2 === 1 && isNumber(x)
      ? ce.function('List', new Array<Expression>(list.nops).fill(x))
      : x
  );
}

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  const def = ce.lookupDefinition('Which');
  if (!def || !('operator' in def)) throw new Error('missing Which');
  const op = def.operator;
  op.compile = (args) => {
    const arms = broadcast(ce, args);
    return arms && ce.function('Which', arms);
  };
  const evaluate = op.evaluate;
  if (typeof evaluate !== 'function') throw new Error('no evaluate');
  op.evaluate = (args, options) => {
    const r = evaluate(args, options);
    const arms = broadcast(ce, args);
    if (r === undefined || !isNumber(r) || arms === undefined) return r;
    const n = arms.find((x) => isFunction(x, 'List'))!.nops;
    return ce.function('List', new Array<Expression>(n).fill(r));
  };
  ce.declare('u', 'real');
  return ce;
}

const BODY = [
  'Which',
  ['Less', 'b', 'a'],
  ['List', ['Which', ['Less', 'b', 'a'], 'b', 'True', 'a'], 'b'],
  'True',
  -1,
];

/** A MathJSON list as an array. */
const plain = (j: unknown): unknown =>
  Array.isArray(j) && j[0] === 'List' ? j.slice(1).map(plain) : j;

/** The interpreter's values and the compiled values at `u = 1` and `u = 7`. */
function values(ce: ComputeEngine, json: unknown) {
  const e = ce.box(json as never);
  const r = compile(e, { to: 'javascript', fallback: false });
  return {
    interpreted: [1, 7].map((u) => plain(e.subs({ u }).evaluate().json)),
    compiled: [1, 7].map((u) => r.run!({ u } as never)),
  };
}

describe('CE-3046: a host handler that rewrites the value of the body', () => {
  test('an inferred result takes the type of the answer (Tycho khpocp8io0)', () => {
    const ce = engine();
    ce.assign(
      'C',
      ce.box(['Function', BODY, ['Typed', 'a', 'real'], ['Typed', 'b', 'real']])
    );
    // The engine types the body before the rewrite.
    expect(ce.box(['C', 'u', 4]).type.toString()).toBe(
      'integer | vector<real^2>'
    );
    for (const json of [
      ['C', 'u', 4],
      ['At', ['C', 'u', 4], 1],
      ['Add', ['C', 'u', 4], 1],
    ]) {
      const { interpreted, compiled } = values(ce, json);
      expect(compiled).toEqual(interpreted);
    }
    expect(values(ce, ['C', 'u', 4]).compiled).toEqual([
      [-1, -1],
      [4, 4],
    ]);
  });

  test('a body of no stated parameter types, as the last statement of a block', () => {
    const ce = engine();
    ce.assign('C', ce.box(['Function', ['Block', BODY], 'a', 'b']));
    const { interpreted, compiled } = values(ce, ['C', 'u', 4]);
    expect(compiled).toEqual([
      [-1, -1],
      [4, 4],
    ]);
    expect(compiled).toEqual(interpreted);
  });

  test('a host At handler sees the type of the answer for a call', () => {
    const ce = engine();
    const def = ce.lookupDefinition('At');
    if (!def || !('operator' in def)) throw new Error('missing At');
    const seen: unknown[] = [];
    def.operator.compile = ([base], _c, context) => {
      const t = context.typeOf!(base);
      seen.push(t);
      if (typeof t !== 'object' || t.kind !== 'list')
        throw new Error('unsettled read');
      return undefined;
    };
    ce.assign(
      'C',
      ce.box(['Function', BODY, ['Typed', 'a', 'real'], ['Typed', 'b', 'real']])
    );
    const { interpreted, compiled } = values(ce, ['At', ['C', 'u', 4], 2]);
    expect(compiled).toEqual([-1, 4]);
    expect(compiled).toEqual(interpreted);
    expect(seen).toContainEqual({
      kind: 'list',
      elements: 'real',
      dimensions: [2],
    });
  });

  test('a handler of the body that asks about a recursive call of its function', () => {
    const ce = engine();
    const def = ce.lookupDefinition('Which');
    if (!def || !('operator' in def)) throw new Error('missing Which');
    const own = def.operator.compile!;
    const seen: unknown[] = [];
    let depth = 0;
    let deepest = 0;
    def.operator.compile = (args, c, context) => {
      depth += 1;
      deepest = Math.max(deepest, depth);
      try {
        for (const x of args)
          if (isFunction(x, 'R')) seen.push(context.typeOf!(x));
        return own(args, c, context);
      } finally {
        depth -= 1;
      }
    };
    ce.declare('n0', 'integer');
    ce.assign(
      'R',
      ce.box([
        'Function',
        [
          'Which',
          ['Less', 'n', 1],
          ['List', 'n', 'n'],
          ['Less', 'n', 5],
          ['R', ['Subtract', 'n', 1]],
          'True',
          -1,
        ],
        ['Typed', 'n', 'integer'],
      ])
    );
    // While the signature of `R` is computed, the handler sees the type
    // that the engine gives the recursive call; that call has a result of
    // two arms, and the compilation declines.
    expect(() =>
      compile(ce.box(['R', 'n0']), { to: 'javascript', fallback: false })
    ).toThrow(/arms of two types/);
    // The handler is not asked about the body again while it answers.
    expect(deepest).toBe(1);
    expect(seen.length).toBeGreaterThan(0);
    for (const t of seen)
      expect(t).toEqual({
        kind: 'union',
        types: [
          'integer',
          { kind: 'list', elements: 'integer', dimensions: [2] },
        ],
      });
  });

  test('a call that can take a list at a parameter of no stated type keeps the engine type', () => {
    const ce = engine();
    const def = ce.lookupDefinition('At');
    if (!def || !('operator' in def)) throw new Error('missing At');
    const seen: unknown[] = [];
    def.operator.compile = ([base], _c, context) => {
      if (isFunction(base, 'C')) seen.push(context.typeOf!(base));
      return undefined;
    };
    ce.assign('C', ce.box(['Function', BODY, 'a', 'b']));
    ce.declare('L', 'list<real>');
    const call = ce.box(['C', 'L', 4]);
    compile(ce.box(['At', call, 1]), { to: 'javascript' });
    expect(seen.length).toBeGreaterThan(0);
    for (const t of seen) expect(t).toEqual(call.type.type);
  });
});

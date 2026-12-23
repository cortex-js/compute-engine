import { ComputeEngine } from '../../../../src/compute-engine';
import type { MathJsonExpression } from '../../../../src/math-json/types';
import type { IComputeEngine } from '../../../../src/compute-engine/global-types';
import { validateArguments } from '../../../../src/compute-engine/boxed-expression/validate';
import { checkEpsil } from '../../../../src/epsil/check-epsil';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';
import { parseType } from '../../../../src/common/type/parse';

/**
 * `validateArguments()` decides whether an operand fits its parameter in the
 * same way at a required, an optional and a repeated parameter
 * (`docs/plans/2026-12-22-one-argument-check.md`). Each type and each operand
 * are put at the three kinds of positions: the verdict, the error and the types
 * that the call gives to the symbols must be the same.
 */

const KINDS = ['required', 'optional', 'repeated'] as const;
type Kind = (typeof KINDS)[number];

const parameter = (kind: Kind, type: string): string =>
  kind === 'required'
    ? `(${type}) -> number`
    : kind === 'optional'
      ? `((${type})?) -> number`
      : `((${type})*) -> number`;

const TYPES = [
  ...['number', 'integer', 'complex', 'string', 'boolean', 'character'],
  ...['any', 'unknown', 'collection', 'indexed_collection', 'list'],
  ...['list<number>', 'list<string>', 'set<number>', 'tuple'],
  ...['tuple<number, number>', 'matrix', 'function', '(number) -> number'],
  ...['number | string', 'integer<0..10>', '0', 'symbol', 'expression'],
  ...['dictionary', 'record{a: number}', 'broadcastable<number>', 'quantity'],
];

const double: MathJsonExpression = ['Function', ['Multiply', 't', 2], 't'];

const OPERANDS: MathJsonExpression[] = [
  2,
  -3,
  0.5,
  'NaN',
  'Missing',
  "'abc'",
  "'a'",
  'True',
  ['List', 1, 2, 3],
  ['List', 1.5, 2],
  ['List'],
  ['List', "'a'", "'b'"],
  ['List', ['List', 1, 2], ['List', 3, 4]],
  ['List', 'p', 'q'],
  ['List', 'Missing', 1],
  ['Tuple', 1, 2],
  ['Set', 1, 2],
  ['Range', 1, 4],
  ['Map', double, ['Range', 1, 3]],
  double,
  ['Function', ['Add', 't', 'u'], 't', 'u'],
  'Sin',
  'N',
  'x',
  'xn',
  'xl',
  'xs',
  'xt',
  'xa',
  'xu',
  'xe',
  'xh',
  ['Error', "'boom'"],
  ['Quantity', 3, 'm'],
  ['Add', 'x', 1],
  ['Multiply', 2, 'xu'],
  ['h', 1],
  ['Dictionary', ['KeyValuePair', "'a'", 1]],
];

const SYMBOLS = ['x', 'xn', 'xl', 'xs', 'xt', 'xu', 'p', 'q'];

/** What a call of `F` with `operand` gives: the verdict, the operand after the
 * check, and the types of the symbols. The symbols are declared in a scope of
 * their own, so that a call writes nothing that the next one reads. */
function outcome(
  ce: ComputeEngine,
  operand: MathJsonExpression,
  check: (operand: MathJsonExpression) => string = (operand) => {
    const call = ce.box(['F', operand]);
    return `${call.isValid} ${JSON.stringify(call.json)}`;
  }
): string {
  ce.pushScope();
  try {
    for (const name of ['x', 'p', 'q']) ce.declare(name, 'unknown');
    ce.declare('xa', 'any');
    ce.declare('xe', 'error');
    ce.declare('xh', { inferred: true, value: ce.box(['Error', "'boom'"]) });
    ce.declare('xu', { inferred: true, type: 'number' });
    ce.declare('xn', { inferred: true, value: 3 });
    ce.declare('xl', { inferred: true, value: ce.box(['List', 1, 2, 3]) });
    ce.declare('xs', { inferred: true, value: ce.string('abc') });
    ce.declare('xt', { inferred: true, value: ce.box(['Tuple', 1, 2]) });
    const verdict = check(operand);
    const types = SYMBOLS.map((s) => `${s}: ${ce.box(s).type.toString()}`);
    return `${verdict} ${types.join('; ')}`;
  } finally {
    ce.popScope();
  }
}

function engineWith(signature: string): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('h', '(number) -> any');
  ce.declare('F', { signature, evaluate: () => undefined });
  return ce;
}

describe('an operand has the same verdict at the three kinds of parameters', () => {
  test.each(TYPES)('%s', (type) => {
    const [required, optional, repeated] = KINDS.map((kind) => {
      const ce = engineWith(parameter(kind, type));
      return OPERANDS.map((operand) => outcome(ce, operand));
    });
    expect(optional).toEqual(required);
    expect(repeated).toEqual(required);
  });

  // The arms of an overload set are tried before one is selected.
  test.each(TYPES)('%s, in an overload set', (type) => {
    const [required, optional, repeated] = KINDS.map((kind) => {
      const other = '(string, string, string) -> number';
      const ce = engineWith(`(${parameter(kind, type)}) & (${other})`);
      return OPERANDS.map((operand) => outcome(ce, operand));
    });
    expect(optional).toEqual(required);
    expect(repeated).toEqual(required);
  });

  // The rules for a function with a body. A function literal cannot have a
  // repeated parameter, so no call puts these rules at the three positions.
  test.each(TYPES)('%s, with the rules of a user function', (type) => {
    const [required, optional, repeated] = KINDS.map((kind) => {
      const ce = engineWith('(any) -> number');
      const signature = parseType(parameter(kind, type));
      return OPERANDS.map((operand) =>
        outcome(ce, operand, (x) => {
          const checked = validateArguments(
            ce as unknown as IComputeEngine,
            [ce.box(x)],
            signature,
            undefined,
            undefined,
            undefined,
            { userFunction: true, listElementCheck: true, operatorName: 'F' }
          );
          return JSON.stringify(checked?.map((op) => op.json) ?? 'unchanged');
        })
      );
    });
    expect(optional).toEqual(required);
    expect(repeated).toEqual(required);
  });

  test('the operands are not all accepted, and not all refused', () => {
    const ce = engineWith('(number) -> number');
    const verdicts = OPERANDS.map((x) => outcome(ce, x).startsWith('true'));
    expect(verdicts).toContain(true);
    expect(verdicts).toContain(false);
  });
});

describe('each operand is checked against the parameter at its position', () => {
  // A signature cannot have both optional and repeated parameters.
  test.each<[string, number, string, MathJsonExpression[]]>([
    ['(string, integer?, boolean?) -> number', -1, '', ["'ab'"]],
    ['(string, integer?, boolean?) -> number', -1, '', ["'ab'", 1, 'True']],
    ['(string, integer?, boolean?) -> number', 0, 'string', [1, 1, 'True']],
    ['(string, integer?, boolean?) -> number', 1, 'integer', ["'a'", "'b'"]],
    ['(string, integer?, boolean?) -> number', 2, 'boolean', ["'a'", 1, 1]],
    ['(string, integer, boolean*) -> number', -1, '', ["'ab'", 1]],
    ['(string, integer, boolean*) -> number', 1, 'integer', ["'a'", "'b'"]],
    ['(string, integer, boolean*) -> number', 2, 'boolean', ["'a'", 1, 1]],
    [
      '(string, integer, boolean*) -> number',
      3,
      'boolean',
      ["'a'", 1, 'True', 1],
    ],
  ])('%s: the refused operand is %i', (signature, refused, type, ops) => {
    const call = engineWith(signature).box(['F', ...ops]);
    expect(call.ops!.map((x) => x.isValid)).toEqual(
      ops.map((_, i) => i !== refused)
    );
    if (refused >= 0)
      expect(call.ops![refused].toString()).toContain(`"${type}"`);
  });

  test.each<[string, number, string[]]>([
    ['(number, number) -> number', 0, ['missing', 'missing']],
    ['(number, number) -> number', 1, ['1', 'missing']],
    ['(number, number) -> number', 3, ['1', '1', 'unexpected-argument']],
    ['(number, number?) -> number', 0, ['missing']],
    ['(number, number?) -> number', 3, ['1', '1', 'unexpected-argument']],
    ['(number, number+) -> number', 0, ['missing', 'missing']],
    ['(number, number+) -> number', 1, ['1', 'missing']],
    ['(number, number+) -> number', 2, ['1', '1']],
    ['(number*) -> number', 0, []],
  ])('%s with %i operands', (signature, count, expected) => {
    const ce = engineWith(signature);
    const call = ce.box(['F', ...Array<number>(count).fill(1)]);
    const shown = call.ops!.map(
      (x) =>
        /missing|unexpected-argument/.exec(x.toString())?.[0] ?? x.toString()
    );
    expect(shown).toEqual(expected);
  });
});

describe('checks that once depended on the kind of the parameter (CE-4264)', () => {
  test('a parameter typed by its index reads, at a collection parameter', () => {
    const types = KINDS.map((kind) => {
      const ce = engineWith(parameter(kind, 'indexed_collection'));
      return ce
        .box([
          'Function',
          ['Block', ['Add', ['At', 'p', 1], 1], ['F', 'p']],
          'p',
        ])
        .type.toString();
    });
    expect(types).toEqual(
      KINDS.map(() => '(p: indexed_collection<number>) -> number')
    );
  });

  test.each([
    ['zip(p, [7, 8])', '[(1, 7),(2, 8)]'],
    ['drop(p, 1)', '[2]'],
  ])('a parameter that is read at an index is given to %s', (use, value) => {
    const result = executeEpsil(
      new ComputeEngine(),
      `function f(p) { let a = p[1] + 1; ${use} }\nf([1, 2])`
    );
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual(
      []
    );
    expect(result.value.evaluate({ materialization: true }).toString()).toBe(
      value
    );
  });

  // `All`, `Sin` and `Integers` have a type of their own, and no value that the
  // evaluation puts in their place.
  test.each(['abc', 'All', 'Sin', 'Integers'])(
    'the literal symbol %s is accepted, and the handler receives it',
    (name) => {
      for (const kind of KINDS) {
        const ce = new ComputeEngine();
        const signature = parameter(kind, `symbol<${name}>`);
        ce.declare('F', {
          signature,
          evaluate: ([x]) => ce.string(JSON.stringify(x.json)),
        });
        expect(ce.box(['F', name]).isValid).toBe(true);
        expect(ce.box(['F', name]).evaluate().toString()).toContain(name);
      }
    }
  );

  // An argument is evaluated before the call, so the call receives the value.
  test('a symbol that has a value is not a literal symbol', () => {
    for (const kind of KINDS) {
      const ce = engineWith(parameter(kind, 'symbol<abc>'));
      ce.assign('abc', true);
      expect(ce.box(['F', 'abc']).isValid).toBe(false);
    }
  });

  test.each([
    'function f(p) { [p[1] + 1, decimalString(2, p)] }',
    'function f(p) { [p[1] + 1, round(2.5, p)] }',
    'let q = (1, 2)\nfunction g() { decimalString(2, q) }',
    'let q = (1, 2)\nfunction g() { round(2.5, -q) }',
  ])('the static check refuses the tuple at the control in %j', (source) => {
    const { diagnostics } = checkEpsil(new ComputeEngine(), source);
    expect(diagnostics.map((d) => d.message[0])).toContain('static-type-error');
  });
});

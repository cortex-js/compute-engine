import { ComputeEngine } from '../../../../src/compute-engine';
import type { MathJsonExpression } from '../../../../src/compute-engine';
import {
  kindsAdmittedBy,
  numericOperandRule,
} from '../../../../src/compute-engine/boxed-expression/kind-admission';
import { deriveApplicationType } from '../../../../src/compute-engine/boxed-expression/derive-application-type';
import { describeType } from '../../../../src/compute-engine/boxed-expression/operand-descriptor';
import { numericOperandTypeRefused } from '../../../../src/compute-engine/boxed-expression/validate';

// Which operands an arithmetic operator refuses when it is boxed
// (`checkNumericArgs()`), and that the type rule for a call that is not boxed
// (`numericOperandTypeRefused()`) gives the same answer.

/** The operators, by the values that they admit beside numbers: points and
 * residue classes, residue classes, or measurements. */
const GROUPS = {
  point: ['Add', 'Subtract', 'Multiply', 'Divide', 'Negate'],
  power: ['Square', 'Sqrt', 'Power', 'Root'],
  carrier: ['Ln', 'Log', 'Exp', 'Exp2', 'Lb', 'Log2', 'Lg', 'Log10'],
} as const;
type Group = keyof typeof GROUPS;
const ALL: Group[] = ['point', 'power', 'carrier'];

const newEngine = () => {
  const ce = new ComputeEngine();
  ce.declareType('Meters', 'number');
  ce.declareType('Pt', 'tuple<number, number>');
  return ce;
};

/** The call of `op` with `x` as its first operand. A point is added to a point. */
const call = (op: string, x: MathJsonExpression): MathJsonExpression => {
  if (['Add', 'Subtract'].includes(op)) return [op, x, x];
  return ['Multiply', 'Divide', 'Power', 'Root'].includes(op)
    ? [op, x, 3]
    : [op, x];
};

/** The groups that refuse a symbol of each type. */
const TYPES: [string, Group[]][] = [
  ['integer', []],
  ['real', []],
  ['complex', []],
  ['number', []],
  ['any', []],
  ['value', []],
  ['scalar', []],
  ['expression', []],
  ['string', ALL],
  ['boolean', ALL],
  ['symbol', ALL],
  ['color', ALL],
  ['nothing', ALL],
  ['function', ALL],
  ['(number) -> number', ALL],
  ['integer | string', []],
  ['boolean | string', ALL],
  // Collections: refused when no cell can be a number.
  ['list', []],
  ['list<number>', []],
  ['list<any>', []],
  ['list<integer | string>', []],
  ['list<list<number>>', []],
  ['list<string>', ALL],
  ['list<boolean>', ALL],
  ['list<list<string>>', ALL],
  ['vector<3>', []],
  ['matrix<2x2>', []],
  ['set<number>', []],
  ['set<string>', ALL],
  ['collection', []],
  ['indexed_collection<number>', []],
  ['number | list<number>', []],
  ['dictionary<number>', ALL],
  // Points: only the point arithmetic takes one.
  ['tuple<number, number>', ['power', 'carrier']],
  ['tuple<list<number>, number>', ['power', 'carrier']],
  ['list<tuple<number, number>>', ['power', 'carrier']],
  ['tuple<string, number>', ALL],
  // Values of a kind.
  ['residue', ['carrier']],
  ['list<residue>', ['carrier']],
  ['quantity', ['carrier']],
  ['integer | residue', []],
  ['string | residue', ALL],
  // A nominal type is not a number, whatever its values are.
  ['Meters', ALL],
  ['Meters | string', ALL],
  ['Meters | number', []],
  ['list<Meters>', ALL],
  ['tuple<Meters, number>', ALL],
  ['Pt', ALL],
  ['list<Pt>', ALL],
];

describe('the operand of an arithmetic operator, by its type', () => {
  test.each(TYPES)('%s', (type, refusedBy) => {
    const ce = newEngine();
    ce.declare('s', type);
    for (const group of ALL)
      for (const op of GROUPS[group]) {
        const errors = ce.expr(call(op, 's')).errors.map((e) => e.toString());
        const refused = refusedBy.includes(group);
        expect([op, errors.length > 0]).toEqual([op, refused]);
        if (refused)
          expect(errors[0]).toContain('"incompatible-type", "number"');
      }
  });
});

describe('the type rule agrees with the check of the operand', () => {
  // A tuple is decided by `tupleOperandRefused()` for the type rule.
  const isPoint = (type: string) =>
    /^(list<)?tuple<(number|list<number>), number>/.test(type);
  test.each(TYPES)('%s', (type, refusedBy) => {
    const ce = newEngine();
    const t = ce.type(type).type;
    for (const group of ALL)
      for (const op of GROUPS[group]) {
        const rule = numericOperandRule(op)!;
        if (rule.points !== true && isPoint(type)) continue;
        const refused = numericOperandTypeRefused(t, kindsAdmittedBy(ce, rule));
        expect([op, refused]).toEqual([op, refusedBy.includes(group)]);
      }
  });
});

describe('the operand of an arithmetic operator, by its expression', () => {
  const EXPRESSIONS: [string, MathJsonExpression, Group[]][] = [
    ['a symbol with no type', 'q', []],
    ['NaN', 'NaN', []],
    ['Missing', 'Missing', []],
    ['Nothing', 'Nothing', ALL],
    ['a list that may have no element', ['At', 'L', 'q'], []],
    ['a boolean or an absent value', ['At', 'B', 'q'], ALL],
    ['a list of numbers', ['List', 1, 2], []],
    ['the empty list', ['List'], []],
    ['a list with a string', ['List', 1, "'a'"], []],
    ['a list of strings', ['List', "'a'"], ALL],
    ['the empty string', "''", ALL],
    ['a list of symbols with no type', ['List', 'q'], []],
    ['a range with a symbol', ['Range', 1, 'q'], []],
    ['a held symbol', ['Hold', 'q'], []],
    ['a letter that is an operator', 'N', []],
    ['an operator', 'Sin', ALL],
    ['a function literal', ['Function', ['Add', 't', 1], 't'], ALL],
    ['a comparison', ['Equal', 'q', 1], ALL],
    ['a point', ['Tuple', 1, 2], ['power', 'carrier']],
    ['a residue class', ['ResidueClass', 2, 5], ['carrier']],
  ];
  test.each(EXPRESSIONS)('%s', (_, x, refusedBy) => {
    for (const group of ALL)
      for (const op of GROUPS[group]) {
        const ce = newEngine();
        ce.declare('L', 'list<number>');
        ce.declare('B', 'list<boolean>');
        const errors = ce.expr(call(op, x)).errors;
        expect([op, errors.length > 0]).toEqual([
          op,
          refusedBy.includes(group),
        ]);
      }
  });

  // The cells are not numbers: the type admits the operand, and its cells are
  // not read.
  test('a symbol that holds a list of values of a kind', () => {
    const value = (
      items: MathJsonExpression[],
      type: string | undefined,
      x: MathJsonExpression
    ) => {
      const ce = newEngine();
      if (type !== undefined) ce.declare('L', type);
      ce.assign('L', ce.expr(['List', ...items]));
      const e = ce.expr(x);
      expect([x, e.isValid]).toEqual([x, true]);
      return e.evaluate().toString();
    };
    const classes: MathJsonExpression[] = [1, 2].map((n) => [
      'ResidueClass',
      n,
      5,
    ]);
    for (const type of [undefined, 'list<residue>']) {
      expect(value(classes, type, ['Add', 'L', 2])).toBe(
        '[ResidueClass(3, 5),ResidueClass(4, 5)]'
      );
      expect(value(classes, type, ['Square', 'L'])).toBe(
        '[ResidueClass(1, 5),ResidueClass(4, 5)]'
      );
    }
    const lengths: MathJsonExpression[] = [2, 3].map((n) => [
      'Quantity',
      n,
      'm',
    ]);
    expect(value(lengths, undefined, ['Multiply', 2, 'L'])).toBe('[4 m,6 m]');
  });

  test('a tuple of residue classes is refused when it is evaluated', () => {
    const ce = newEngine();
    ce.declare('p', 'tuple<residue, residue>');
    for (const op of ['Square', 'Sqrt'])
      expect([op, ce.expr([op, 'p']).isValid]).toEqual([op, true]);
  });

  test('a list of strings that holds a `Hold` is refused', () => {
    const ce = newEngine();
    ce.declare('h', 'list<string>');
    ce.assign('h', ce.expr(['Hold', ['List', "'a'"]]));
    expect(ce.expr(['Sqrt', 'h']).isValid).toBe(false);
  });

  test('a missing operand, an extra one, and one that is an error', () => {
    const ce = newEngine();
    const errors = (x: MathJsonExpression) =>
      ce.expr(x).errors.map((e) => e.toString());
    expect(errors(['Power', 'q'])).toEqual(['Error("missing")']);
    expect(errors(['Sqrt', 'q', 2])).toHaveLength(1);
    expect(errors(['Add', ['Error', "'x'"], 1])).toHaveLength(1);
  });

  test('an engine that is not strict refuses no operand', () => {
    for (const [type] of TYPES) {
      const ce = newEngine();
      ce.strict = false;
      ce.declare('s', type);
      expect([type, ce.expr(['Sqrt', 's']).errors.length]).toEqual([type, 0]);
    }
  });
});

describe('a kind that is admitted as a number and has no `power` hook', () => {
  test('is refused by the operators that are rewritten to a power', () => {
    const ce = new ComputeEngine();
    ce.declareType('reading', 'value', { mint: false });
    ce.declare('Reading', {
      signature: '(real) -> reading',
      arithmetic: { admittedAs: 'number', apply: () => undefined },
    });
    ce.declare('s', 'reading');
    const t = ce.type('reading').type;
    for (const [op, refused] of [
      ['Ln', false],
      ['Lb', false],
      ['Exp', true],
      ['Exp2', true],
      ['Sqrt', true],
      ['Add', true],
    ] as const) {
      expect([op, ce.expr(call(op, 's')).isValid]).toEqual([op, !refused]);
      const kinds = kindsAdmittedBy(ce, numericOperandRule(op)!);
      expect([op, numericOperandTypeRefused(t, kinds)]).toEqual([op, refused]);
    }
  });
});

describe('the type of a call that is not boxed', () => {
  const derived = (ce: ComputeEngine, op: string, type: string) =>
    ce
      .type(deriveApplicationType(ce, op, [describeType(ce.type(type).type)])!)
      .toString();

  test.each(['Ln', 'Lb', 'Log2', 'Lg', 'Log10', 'Sqrt', 'Exp'])(
    '`%s` refuses a nominal type',
    (op) => {
      expect(derived(newEngine(), op, 'Meters')).toBe('error');
      expect(derived(newEngine(), op, 'real')).not.toBe('error');
    }
  );

  test.each(['Ln', 'Lb', 'Log2', 'Lg', 'Log10', 'Sqrt', 'Negate'])(
    'a definition that replaces `%s` checks its own signature',
    (op) => {
      const ce = newEngine();
      ce.declare(op, {
        signature: '(boolean) -> string',
        evaluate: (_ops, { engine }) => engine.string('a'),
      });
      expect(derived(ce, op, 'boolean')).toBe('string');
      expect(derived(ce, op, 'integer')).toBe('error');
    }
  );
});

import { Expression } from '../../../src/math-json/types.ts';
import { ComputeEngine } from '../../../src/compute-engine/index.ts';
import { engine } from '../../utils';

const ce = engine;

function parse(latex: string): Expression {
  return ce.parse(latex).json;
}

/** The parse mapping alone, without canonical validation of the operand. */
function rawParse(latex: string): Expression {
  return ce.parse(latex, { form: 'raw' }).json;
}

describe('Parser: component access', () => {
  describe('bare-letter members (x, y, z)', () => {
    test('p.x → PointX(p)', () => {
      ce.declare('p', 'tuple<number, number>');
      expect(parse('p.x')).toEqual(['PointX', 'p']);
    });

    test('p.y → PointY(p)', () => {
      expect(parse('p.y')).toEqual(['PointY', 'p']);
    });

    test('p.z → PointZ(p)', () => {
      // Probed on a 3-D point: since 2026-08-02 (item 138 clarified ask — a
      // statically-absent component is a type-level fact) `.z` of a symbol
      // declared `tuple<number, number>` canonicalizes to an
      // `incompatible-dimensions` error, which would hide the parse mapping
      // this test is about. (Single letter: `p3` would parse as `p·3`.)
      ce.declare('w', 'tuple<number, number, number>');
      expect(parse('w.z')).toEqual(['PointZ', 'w']);
    });

    test('chained: p.x.real → Real(PointX(p))', () => {
      expect(parse('p.x.\\operatorname{real}')).toEqual([
        'Real', ['PointX', 'p'],
      ]);
    });
  });

  describe('operator-name members', () => {
    test('L.\\operatorname{count} → Length(L)', () => {
      ce.declare('L', 'list<number>');
      expect(parse('L.\\operatorname{count}')).toEqual(['Length', 'L']);
    });

    test('L.\\operatorname{total} → Sum(L)', () => {
      expect(parse('L.\\operatorname{total}')).toEqual(['Sum', 'L']);
    });

    test('L.\\max → Max(L)', () => {
      expect(parse('L.\\max')).toEqual(['Max', 'L']);
    });

    test('L.\\operatorname{max} → Max(L)', () => {
      expect(parse('L.\\operatorname{max}')).toEqual(['Max', 'L']);
    });

    test('L.\\min → Min(L)', () => {
      expect(parse('L.\\min')).toEqual(['Min', 'L']);
    });

    test.each([
      ['mean', 'Mean'],
      ['median', 'Median'],
      ['stdev', 'StandardDeviation'],
      ['sort', 'Sort'],
      ['unique', 'Unique'],
    ])('L.\\operatorname{%s} → %s(L)', (member, head) => {
      expect(parse(`L.\\operatorname{${member}}`)).toEqual([head, 'L']);
    });

    test('a definition whose right side ends with .mean is an equation (Desmos state ifnnzttcqg)', () => {
      expect(
        rawParse('a=\\left[1,2,3\\right].\\operatorname{mean}')
      ).toEqual(['Equal', 'a', ['Mean', ['List', 1, 2, 3]]]);
      expect(
        rawParse('S\\left(p\\right)=\\left(p+1\\right).\\operatorname{mean}')
      ).toEqual(['Equal', ['S', 'p'], ['Mean', ['Delimiter', ['Add', 'p', 1]]]]);
    });

    test('the list members evaluate as Desmos does', () => {
      const L = '\\left[3,1,2,1\\right]';
      expect(ce.parse(`${L}.\\operatorname{mean}`).evaluate().json).toEqual([
        'Rational', 7, 4,
      ]);
      expect(ce.parse(`${L}.\\operatorname{median}`).evaluate().json).toEqual([
        'Rational', 3, 2,
      ]);
      expect(ce.parse(`${L}.\\operatorname{sort}`).evaluate().json).toEqual([
        'List', 1, 1, 2, 3,
      ]);
      expect(ce.parse(`${L}.\\operatorname{unique}`).evaluate().json).toEqual([
        'List', 3, 1, 2,
      ]);
      // The sample standard deviation (Desmos `stdev`), not the population one
      // (sqrt(2/3)).
      expect(
        ce.parse('\\left[1,2,3\\right].\\operatorname{stdev}').evaluate().json
      ).toEqual(1);
    });

    test('sort is an accessor: a following (...) is a factor, not an argument list', () => {
      expect(
        rawParse('L.\\operatorname{sort}\\left(x+1\\right)')
      ).toEqual(['InvisibleOperator', ['Sort', 'L'], ['Delimiter', ['Add', 'x', 1]]]);
    });

    test('z.\\operatorname{real} → Real(z)', () => {
      ce.declare('z', 'complex');
      expect(parse('z.\\operatorname{real}')).toEqual(['Real', 'z']);
    });

    test('z.\\operatorname{re} (alias) → Real(z)', () => {
      expect(parse('z.\\operatorname{re}')).toEqual(['Real', 'z']);
    });

    test('z.\\operatorname{imag} → Imaginary(z)', () => {
      expect(parse('z.\\operatorname{imag}')).toEqual(['Imaginary', 'z']);
    });

    test('z.\\operatorname{im} (alias) → Imaginary(z)', () => {
      expect(parse('z.\\operatorname{im}')).toEqual(['Imaginary', 'z']);
    });
  });

  describe('disambiguation from decimal', () => {
    // These two probe the LEXER: `1.x` is member access, not the number `1.`
    // followed by `x`. The receiver has to be a number for the ambiguity to
    // exist at all, so it cannot be re-based onto a point the way `p.z` above
    // was. Since 2026-08-10 a scalar receiver is an `incompatible-type` error
    // at canonicalization (`PointX` no longer declares `any` — Tycho item
    // 116), which would hide the parse mapping under test. `PointX(1)` was
    // never VALID; the rejection just moved from evaluate to canonicalization.
    // Read the raw parse, which is the mapping these tests are about.
    test('1.x → PointX(1) (integer terminator)', () => {
      expect(rawParse('1.x')).toEqual(['PointX', 1]);
    });

    test('1.5.x → PointX(1.5)', () => {
      expect(rawParse('1.5.x')).toEqual(['PointX', 1.5]);
    });

    test('1.5 alone stays as 1.5', () => {
      expect(parse('1.5')).toEqual(1.5);
    });

    test('1.\\operatorname{count} → Length(1)', () => {
      expect(parse('1.\\operatorname{count}')).toEqual(['Length', 1]);
    });
  });

  describe('worked corpus example', () => {
    test('[x,y]^{2}.\\max^{\\tau i}.\\operatorname{real} \\le 0', () => {
      ce.declare('x', 'number');
      ce.declare('y', 'number');
      const expr = '[x,y]^{2}.\\max^{\\tau i}.\\operatorname{real} \\le 0';
      const ast = parse(expr);
      expect(Array.isArray(ast) && (ast as any[])[0]).toBe('LessEqual');
    });
  });

  describe('rejection of unsupported wrappers', () => {
    test('\\mathrm{count} as member name → parse error (deliberately tight)', () => {
      const result = ce.parse('L.\\mathrm{count}');
      expect(result.isValid).toBe(false);
    });

    test('unknown bare-letter member → parse error', () => {
      const result = ce.parse('p.q');
      expect(result.isValid).toBe(false);
    });
  });

  describe('evaluation of degenerate cases', () => {
    test('PointX(1) evaluates to an Error expression', () => {
      const result = ce.parse('1.x').evaluate();
      expect(result.operator).toBe('Error');
    });
  });

  describe('member access on a tuple-typed symbol (no value)', () => {
    // Use a fresh engine so the tuple declaration does not leak into the
    // shared one (where `z` is already declared `complex`).
    const tupleEngine = () => {
      const e = new ComputeEngine();
      e.declare('z', 'tuple<number, number>');
      return e;
    };

    test('z.x stays symbolic PointX(z), valid, typed number', () => {
      const e = tupleEngine();
      const result = e.parse('z.x').evaluate();
      expect(result.operator).toBe('PointX');
      expect(result.op1.symbol).toBe('z');
      expect(result.isValid).toBe(true);
      expect(result.type.toString()).toBe('number');
    });

    test('z.y stays symbolic PointY(z), valid, typed number', () => {
      const e = tupleEngine();
      const result = e.parse('z.y').evaluate();
      expect(result.operator).toBe('PointY');
      expect(result.op1.symbol).toBe('z');
      expect(result.isValid).toBe(true);
      expect(result.type.toString()).toBe('number');
    });

    test('literal (10,20).x still evaluates to 10', () => {
      const e = tupleEngine();
      expect(e.parse('(10,20).x').evaluate().valueOf()).toBe(10);
    });

    test('1.x still evaluates to an Error (provably not a collection)', () => {
      const e = tupleEngine();
      expect(e.parse('1.x').evaluate().operator).toBe('Error');
    });

    test('(z.x, z.y) builds a tuple<number, number>', () => {
      const e = tupleEngine();
      const pair = e.function('Tuple', [e.parse('z.x'), e.parse('z.y')]);
      expect(pair.type.toString()).toBe('tuple<number, number>');
    });
  });

  // A subscript on a symbol whose type is a union of an indexed collection
  // and a tuple is an index, as it is on either arm alone. The postfix `_`
  // entry tested each arm separately, so such a base gave `Subscript` (and
  // the compound symbol `B_2` once canonical).
  describe('subscript on a symbol typed with a collection-or-tuple union', () => {
    for (const type of [
      'list<number> | tuple<number, number>',
      'broadcastable<tuple<number, number>>',
    ]) {
      test(`B_{2}, B_{1,2} and B_{2}^{3} with B: ${type}`, () => {
        const e = new ComputeEngine();
        e.declare('B', type);
        const raw = (latex: string) => e.parse(latex, { form: 'raw' }).json;
        expect(raw('B_{2}')).toEqual(['At', 'B', 2]);
        expect(raw('B_{1,2}')).toEqual(['At', 'B', 1, 2]);
        expect(raw('B_{2}^{3}')).toEqual(['Power', ['At', 'B', 2], 3]);
        expect(e.parse('B_{2}').json).toEqual(['At', 'B', 2]);
      });
    }
  });

  // Tycho item 15: `.x`/`.y`/`.z` on a LIST of points broadcast the coordinate
  // element-wise (Desmos semantics), unlike First/Second/Third which index the
  // list. On a single point they still return the scalar coordinate.
  describe('point-component broadcast over a list of points', () => {
    test('L.x / L.y broadcast to the list of coordinates', () => {
      const e = new ComputeEngine();
      e.assign('L', e.parse('[(1,2),(3,4),(5,6)]'));
      expect(e.parse('L.x').evaluate().json).toEqual(['List', 1, 3, 5]);
      expect(e.parse('L.y').evaluate().json).toEqual(['List', 2, 4, 6]);
    });

    test('a literal list of points broadcasts', () => {
      const e = new ComputeEngine();
      expect(e.parse('[(1,2),(3,4),(5,6)].x').evaluate().json).toEqual([
        'List', 1, 3, 5,
      ]);
    });

    test('a single point still returns the scalar coordinate', () => {
      const e = new ComputeEngine();
      expect(e.parse('(3,4).x').evaluate().json).toEqual(3);
      expect(e.parse('(3,4).y').evaluate().json).toEqual(4);
    });

    test('First still indexes the list (returns the first point)', () => {
      const e = new ComputeEngine();
      e.assign('L', e.parse('[(1,2),(3,4),(5,6)]'));
      expect(e.parse('L.x').evaluate().json).not.toEqual(
        e.box(['First', 'L']).evaluate().json
      );
      expect(e.box(['First', 'L']).evaluate().json).toEqual(['Tuple', 1, 2]);
    });
  });

  describe('dictionary key access via dot-notation', () => {
    // A symbol declared as a `dictionary` gets `.member` key access; the key
    // is an alphabetic, space-free run. Use a fresh engine so the dictionary
    // declaration does not leak into the shared one.
    const dictEngine = () => {
      const e = new ComputeEngine();
      const d = e.box({ dict: { height: 42, width: 7, x: 99, real: 5 } });
      e.declare('data', d.type);
      e.assign('data', d);
      return e;
    };

    test('reads a multi-letter key', () => {
      const e = dictEngine();
      const expr = e.parse('\\mathrm{data}.height');
      expect(expr.operator).toBe('At');
      expect(expr.op1.symbol).toBe('data');
      expect(expr.op2.string).toBe('height');
      expect(expr.evaluate().valueOf()).toBe(42);
    });

    test('a single-letter key is a key, not a PointX/PointY component', () => {
      const e = dictEngine();
      expect(e.parse('\\mathrm{data}.x').evaluate().valueOf()).toBe(99);
    });

    test('a key that shadows a component head is still a key', () => {
      const e = dictEngine();
      expect(e.parse('\\mathrm{data}.real').evaluate().valueOf()).toBe(5);
    });

    test('dot-access on a non-dictionary symbol is unchanged', () => {
      // `p` is not a dictionary, so the deliberately-tight component rules apply.
      expect(parse('p.x')).toEqual(['PointX', 'p']);
      expect(ce.parse('p.q').isValid).toBe(false);
    });
  });

  describe('member METHOD calls (receiver-first prefix call)', () => {
    // A postfix method call `receiver.\operatorname{name}(args)` parses as the
    // prefix call `Name(receiver, ...args)` — the receiver becomes the first
    // argument (Desmos list-method semantics). `join` is the only method in the
    // corpus that takes arguments.
    test('L.join(M) → Join(L, M), receiver first', () => {
      expect(rawParse('L.\\operatorname{join}\\left(M\\right)')).toEqual([
        'Join',
        'L',
        'M',
      ]);
    });

    test('a list literal receiver: [2].join(3) → Join([2], 3)', () => {
      expect(
        rawParse('\\left[2\\right].\\operatorname{join}\\left(3\\right)')
      ).toEqual(['Join', ['List', 2], 3]);
    });

    test('multiple arguments: [1].join(2, 3) → Join([1], 2, 3)', () => {
      expect(
        rawParse('\\left[1\\right].\\operatorname{join}\\left(2,3\\right)')
      ).toEqual(['Join', ['List', 1], 2, 3]);
    });

    test('the method call is valid inside a piecewise branch', () => {
      // The whole reason this matters: an unparsed postfix method poisons the
      // enclosing row. A piecewise whose branch joins a base case must parse.
      expect(
        parse(
          '\\left\\{n=1:\\left[1\\right], \\left[2\\right].\\operatorname{join}\\left(3\\right)\\right\\}'
        )
      ).toEqual(['Which', ['Equal', 'n', 1], ['List', 1], 'True', ['List', 2, 3]]);
    });

    test('a no-argument accessor still leaves a following (...) for implicit multiplication', () => {
      // `total` is an accessor (Sum), not a method: it must NOT swallow the
      // parentheses as an argument list. `[2,3].total(x+1)` is `Sum([2,3])·(x+1)`,
      // never `Sum([2,3], x+1)`.
      expect(
        rawParse('\\left[2,3\\right].\\operatorname{total}\\left(x+1\\right)')
      ).toEqual(['InvisibleOperator', ['Sum', ['List', 2, 3]], ['Delimiter', ['Add', 'x', 1]]]);
    });

    test('only a parenthesized group is the argument list — a bracket stays an index, bars stay a factor', () => {
      // `parseArguments('enclosure')` accepts any matchfix, so without the
      // parenthesis check `[3]` and `|3|` after `.join` would be swallowed as
      // arguments. They must be left for the caller: the bracket indexes the
      // receiver-only call, the bars are a juxtaposed absolute value.
      expect(rawParse('L.\\operatorname{join}\\left[3\\right]')).toEqual([
        'At',
        ['Join', 'L'],
        3,
      ]);
      expect(rawParse('L.\\operatorname{join}\\left|3\\right|')).toEqual([
        'InvisibleOperator',
        ['Join', 'L'],
        ['Abs', 3],
      ]);
      // Both parenthesis spellings still carry the arguments.
      expect(rawParse('L.\\operatorname{join}(M)')).toEqual(['Join', 'L', 'M']);
    });

    test('the prefix spelling join(L, M) is unchanged', () => {
      expect(
        rawParse('\\operatorname{join}\\left(\\left[2\\right],3\\right)')
      ).toEqual(['Join', ['List', 2], 3]);
    });
  });
});

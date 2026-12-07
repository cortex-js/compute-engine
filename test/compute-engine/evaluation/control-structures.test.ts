import { ComputeEngine } from '../../../src/compute-engine';
import { engine as ce } from '../../utils';
describe('CONTROL STRUCTURES', () => {
  describe('Block', () => {
    it('should evaluate a block with a single expression', () => {
      const expr = ce.expr(['Block', ['Multiply', 10, 2]]);
      const result = expr.evaluate();
      expect(result.latex).toMatchInlineSnapshot(`20`);
    });

    it('should evaluate a block with multiple expressions', () => {
      const expr = ce.expr(['Block', ['Add', 13, 15], ['Multiply', 10, 2]]);
      const result = expr.evaluate();
      expect(result.latex).toMatchInlineSnapshot(`20`);
    });

    it('should evaluate the block with a declaration', () => {
      const expr = ce.expr([
        'Block',
        ['Declare', 'c', "'unknown'", 5],
        ['Multiply', 'c', 2],
      ]);
      const result = expr.evaluate();
      expect(result.json).toMatchInlineSnapshot(`10`);
    });

    it('should evaluate the block with a return statement', () => {
      const expr = ce.expr([
        'Block',
        ['Add', 1, 1],
        ['Return', 3],
        ['Add', 2, 2],
      ]);
      const result = expr.evaluate();
      // The Return short-circuits the block, and the Block's value is the
      // Return expression itself: it propagates through nested blocks and
      // loops until a function application unwraps it.
      expect(result.json).toMatchInlineSnapshot(`
        [
          Return,
          3,
        ]
      `);
    });

    it('should short-circuit when a statement evaluates to a control-flow expression', () => {
      // The If statement is not literally a Return, but evaluates to one:
      // the block must stop, not run the following statements.
      const expr = ce.expr([
        'Block',
        ['If', 'True', ['Return', 3], 'Nothing'],
        ['Add', 2, 2],
      ]);
      const result = expr.evaluate();
      expect(result.json).toMatchInlineSnapshot(`
        [
          Return,
          3,
        ]
      `);
    });

    it('should short-circuit on a statement that evaluates to an Error value', () => {
      // A non-final statement's value is discarded, so a refusal that IS the
      // statement's value (a mistyped protocol write, an indexed assignment
      // the engine rejects) used to VANISH — execution continued past the
      // fault and the block answered 42. It now propagates like control
      // flow: the error is the block's value.
      const eng = new ComputeEngine();
      const expr = eng.box([
        'Block',
        ['Error', { str: 'test-fault' }],
        42,
      ] as any);
      const result = expr.evaluate();
      expect(result.operator).toBe('Error');
    });
  });

  describe('Loop faults and index typing', () => {
    it('a loop stops on a body Error value and surfaces it', () => {
      // The body's statement list short-circuits on the fault (above); the
      // loop must then STOP with the error as its value — before, each
      // iteration's error was discarded and the loop answered `Nothing`.
      const eng = new ComputeEngine();
      const expr = eng.box([
        'Loop',
        ['Block', ['Error', { str: 'test-fault' }], 1],
        ['Element', 'i', ['Range', 1, 5]],
      ] as any);
      const result = expr.evaluate();
      expect(result.operator).toBe('Error');
    });

    it('a bare infinite loop stops on a body Error value', () => {
      // Before, the fault was discarded every iteration and the loop ran to
      // the iteration limit (a CancellationError throw). Now the first
      // faulting iteration ends it with the error as the loop's value.
      const eng = new ComputeEngine();
      const expr = eng.box([
        'Loop',
        ['Block', ['Error', { str: 'test-fault' }], 1],
      ] as any);
      const result = expr.evaluate();
      expect(result.operator).toBe('Error');
    });

    it('a loop index over an integer Range is integer-typed', () => {
      // The binder hook declares the index `unknown` and arithmetic use then
      // widened it to `number` — so `10 * i` typed `number`, wide
      // enough to falsely refuse an `integer`-declared protocol-property
      // write. The Element clause now gives the fresh binding the
      // collection's element type.
      const eng = new ComputeEngine();
      const loop = eng.box([
        'Loop',
        ['Block', ['Declare', 'acc', "'unknown'", ['Multiply', 10, 'i']]],
        ['Element', 'i', ['Range', 1, 3]],
      ] as any);
      const index = loop.ops![1].ops![0];
      expect(index.type.matches('integer')).toBe(true);
      // The product inherits it.
      const product = loop.ops![0].ops![0].ops![2];
      expect(product.type.matches('integer')).toBe(true);
      // A float-element collection must NOT claim integer.
      const eng2 = new ComputeEngine();
      const loop2 = eng2.box([
        'Loop',
        ['Block', ['Declare', 'acc', "'unknown'", ['Multiply', 10, 'x']]],
        ['Element', 'x', ['List', 0.5, 1.5]],
      ] as any);
      expect(loop2.ops![1].ops![0].type.matches('integer')).toBe(false);
      expect(loop2.ops![1].ops![0].type.matches('real')).toBe(true);
      // An ALIAS collection type contributes its element type too (the
      // reference is resolved before the element type is read).
      const eng3 = new ComputeEngine();
      eng3.declareType('ints', 'list<integer>');
      eng3.declare('xs', 'ints');
      const loop3 = eng3.box([
        'Loop',
        ['Block', ['Declare', 'acc', "'unknown'", ['Multiply', 10, 'x']]],
        ['Element', 'x', 'xs'],
      ] as any);
      expect(loop3.ops![1].ops![0].type.matches('integer')).toBe(true);
    });

    it('a loop index over a Range with integer literal bounds has a ranged type', () => {
      // The index of `Element(j, Range(a, b))` is typed `integer<a..b>`, as
      // the index of `Sum(…, Limits(j, a, b))` is. The type is read on the
      // index inside the body.
      const indexType = (range: unknown, body: unknown = ['Mod', 'j', 3]) => {
        const eng = new ComputeEngine();
        eng.declare('n', 'integer');
        const loop = eng.box(['Loop', body, ['Element', 'j', range]] as any);
        return loop.op1.op1.type.toString();
      };
      expect(indexType(['Range', 1, 100])).toBe('integer<1..100>');
      // Every element of a range is between its two bounds, also with a
      // step and when the range counts down.
      expect(indexType(['Range', 1, 100, 2])).toBe('integer<1..100>');
      expect(indexType(['Range', 100, 1, -1])).toBe('integer<1..100>');
      expect(indexType(['Range', 5, 1])).toBe('integer<1..5>');
      expect(indexType(['Range', 1, 'PositiveInfinity'])).toBe('integer<1..>');
      // A symbolic bound can be reassigned later: the index stays `integer`.
      expect(indexType(['Range', 1, 'n'])).toBe('integer');
      // A step that goes away from the upper bound gives an empty range.
      expect(indexType(['Range', 1, 100, -1])).toBe('integer');
      // A bound that is not an integer gives non-integer elements, and the
      // index keeps the element type of the range (`real`), even when the
      // machine value of the bound is an integer: `(10^20 - 1)/10^20` reads
      // as the double 1, and the first element of that range is below 1.
      expect(indexType(['Range', ['Rational', 1, 2], 2])).toBe('real');
      expect(
        indexType([
          'Range',
          ['Rational', { num: '99999999999999999999' }, { num: '1e20' }],
          2,
        ])
      ).toBe('real');
      expect(indexType(['Range', 1, 10, ['Rational', 1, 2]])).toBe('real');
      // A body that assigns the index can move it outside the range.
      expect(
        indexType(
          ['Range', 1, 100],
          ['Block', ['Assign', 'j', ['Add', 'j', 200]], ['Mod', 'j', 3]]
        )
      ).toBe('integer');
      // A `Comprehension` index has the same ranged type. The list type does
      // not keep the range of its elements.
      const eng = new ComputeEngine();
      const comp = eng.box([
        'Comprehension',
        ['Mod', 'j', 3],
        ['Element', 'j', ['Range', 1, 100]],
      ] as any);
      expect(comp.op1.op1.type.toString()).toBe('integer<1..100>');
      expect(comp.type.toString()).toBe('list<integer>');
    });

    it('a nested binder that binds the same name hides the ranged comprehension index', () => {
      // The element type of a comprehension is its body type with each
      // ranged index typed `integer`. The inner `k` below is a real bound by
      // the inner comprehension, not the outer index, and keeps its type.
      const eng = new ComputeEngine();
      const typeOf = (json: unknown) => eng.box(json as any).type.toString();
      expect(
        typeOf([
          'Comprehension',
          ['Comprehension', 'k', ['Element', 'k', ['List', 0.5, 1.5]]],
          ['Element', 'k', ['Range', 1, 16]],
        ])
      ).toBe('list<list<real>>');
      // A nested comprehension that binds another name sees the outer `k`.
      expect(
        typeOf([
          'Comprehension',
          [
            'Comprehension',
            ['Add', 'k', 'j'],
            ['Element', 'j', ['List', 0.5, 1.5]],
          ],
          ['Element', 'k', ['Range', 1, 16]],
        ])
      ).toBe('list<list<real>>');
      expect(
        typeOf([
          'Comprehension',
          ['Comprehension', 'k', ['Element', 'j', ['List', 0.5]]],
          ['Element', 'k', ['Range', 1, 3]],
        ])
      ).toBe('list<list<integer>>');
      // A `Sum` binds its index too.
      expect(
        typeOf([
          'Comprehension',
          ['Sum', 'k', ['Element', 'k', ['List', 0.5, 1.5]]],
          ['Element', 'k', ['Range', 1, 16]],
        ])
      ).toBe('list<real>');
    });

    it('types a comprehension over a ranged index whose body shares operands', () => {
      // `List(t, t)` holds the same operand twice: 24 such levels are 25
      // nodes, but 2^24 paths from the root. The body type is derived once
      // for each node, not once for each path. A tower over the index `k`
      // itself is derived again at each node: before the memo, 20 levels
      // took about 19 seconds.
      const eng = new ComputeEngine();
      const typeOf = (leaf: string, levels: number) => {
        let tower = eng.symbol(leaf);
        for (let i = 0; i < levels; i++)
          tower = eng.function('List', [tower, tower]);
        return eng
          .function('Comprehension', [
            tower,
            eng.function('Element', [
              eng.symbol('k'),
              eng.function('Range', [eng.number(1), eng.number(3)]),
            ]),
          ])
          .type.toString();
      };
      const dims = (levels: number) => Array(levels).fill(2).join('x');
      expect(typeOf('t', 24)).toBe(`list<tensor<number^(${dims(24)})>>`);
      expect(typeOf('k', 20)).toBe(`list<tensor<integer^(${dims(20)})>>`);
    });
  });

  describe('If', () => {
    it('should execute the true branch', () => {
      const expr = ce.expr(['If', ['Equal', ['Subtract', 1, 1], 0], 42, 99]);
      const result = expr.evaluate();
      expect(result.latex).toMatchInlineSnapshot(`42`);
    });

    it('should execute the false branch', () => {
      const expr = ce.expr(['If', ['Equal', ['Subtract', 1, 2], 0], 42, 99]);
      const result = expr.evaluate();
      expect(result.latex).toMatchInlineSnapshot(`99`);
    });

    // Without an else branch a false condition evaluates to the absent value
    // of the domain of the arm (`NaN` for a number, `Missing` otherwise), and
    // the static type is the type of the arm, with no `nan` or `missing` arm
    // (decision of 2026-11-02, `docs/plans/2026-11-02-restriction-binding.md`).
    it('types an else-less If as its arm', () => {
      ce.declare('ifCond57', 'boolean');
      const expr = ce.expr(['If', 'ifCond57', 42]);
      expect(expr.type.matches('integer | missing')).toBe(true);
      expect(expr.type.matches('integer')).toBe(true);
      const both = ce.expr(['If', 'ifCond57', 42, 99]);
      expect(both.type.matches('integer')).toBe(true);
    });

    // The condition and the then branch are required. A missing one is an
    // `Error("missing")` operand in its place. Before, `If()` threw a
    // TypeError on evaluation, and `If(True)` was valid and evaluated to
    // Missing.
    it('replaces a missing required operand with an error', () => {
      const none = ce.box(['If']);
      expect(none.json).toEqual([
        'If',
        ['Error', "'missing'"],
        ['Error', "'missing'"],
      ]);
      expect(none.isValid).toBe(false);
      expect(none.evaluate().operator).toBe('Error');

      const conditionOnly = ce.box(['If', 'True']);
      expect(conditionOnly.json).toEqual([
        'If',
        'True',
        ['Error', "'missing'"],
      ]);
      expect(conditionOnly.isValid).toBe(false);
      expect(conditionOnly.evaluate().operator).toBe('Error');
      expect(conditionOnly.N().operator).toBe('Error');

      // With a condition and a then branch, the call is valid, as before.
      const noElse = ce.box(['If', 'False', 1]);
      expect(noElse.isValid).toBe(true);
      expect(noElse.evaluate().isNaN).toBe(true);
    });

    // An operand after the else branch is refused when the call is
    // evaluated, as for `Numerator(a/b, x)`: the whole call is the
    // `unexpected-argument` error that names the surplus operand, with the
    // frame `(If, 4)`, whatever the condition. Before, it was ignored and
    // `If(True, 1, 2, 3)` evaluated to 1.
    it('refuses an operand after the else branch', async () => {
      for (const cond of ['True', 'False', 'ifCond58']) {
        const expr = ce.box(['If', cond, 1, 2, 3]);
        for (const result of [
          expr.evaluate(),
          expr.N(),
          await expr.evaluateAsync(),
        ]) {
          // One frame only: `If` is a selecting operator, and its evaluation
          // must not add a second frame for operand 1.
          expect(result.json).toEqual([
            'Error',
            "'unexpected-argument'",
            "'3'",
            ['ErrorTrace', ['ErrorFrame', "'If'", 4]],
          ]);
        }
      }
      // An error that an inner `If` gives for its condition keeps the frame
      // of the inner and of the outer `If`. (An absent condition is not an
      // error since the user decision of 2026-11-02, two-valued comparisons:
      // the condition here is an error expression.)
      const nested = ce
        .box(['If', ['If', ['Error', "'oops'"], 'True'], 'a', 'b'])
        .evaluate();
      expect(nested.operator).toBe('Error');
      const nestedJson = nested.json as any[];
      expect(nestedJson[nestedJson.length - 1]).toEqual([
        'ErrorTrace',
        ['ErrorFrame', "'If'", 1],
        ['ErrorFrame', "'If'", 1],
      ]);
      // With an else branch and no more, the call is unchanged.
      expect(ce.box(['If', 'True', 1, 2]).evaluate().json).toBe(1);
      expect(ce.box(['If', 'False', 1, 2]).evaluate().json).toBe(2);
    });
  });
});

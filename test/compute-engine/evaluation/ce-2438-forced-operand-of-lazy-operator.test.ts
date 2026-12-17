import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';
import type { Expression } from '../../../src/compute-engine/global-types';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

//
// CE-2438: an operand of `IsSame` whose operator is `ReleaseHold` or
// `Evaluate` is forced: it is evaluated in the current scope before the
// handler runs (`holdMap()`, `boxed-expression/hold.ts`), so `IsSame`, which
// compares its operands as written, compares its value. The operands of the
// other lazy operators are not forced: such an operator evaluates the operand
// itself, in a context that it sets up first.
//

/** A symbol by its name (`True`, not the quoted `"True"` of `toString()`),
 * any other value as `toString()` writes it. */
function show(x: Expression): string {
  const json = x.json;
  return typeof json === 'string' ? json : x.toString();
}

function evaluateBoth(expr: MathJsonExpression): Promise<[string, string]> {
  const ce = new ComputeEngine();
  ce.assign('a', 0);
  const sync = show(ce.box(expr).evaluate());
  return ce
    .box(expr)
    .evaluateAsync()
    .then((x) => [sync, show(x)]);
}

describe('CE-3373 ReleaseHold as a value operand', () => {
  test('a tuple can pair a quotation with its released value', () => {
    const source = 'let h = Hold(2 + 3)\n(h, ReleaseHold(h))';
    expect(executeEpsil(new ComputeEngine(), source).value?.toString()).toBe(
      '(Hold(2 + 3), 5)'
    );
  });

  test('release one layer before comparison, sync and async', async () => {
    const held = ['Hold', ['Add', 2, 3]] as MathJsonExpression;
    for (const expr of [
      ['Same', ['ReleaseHold', held], 5],
      ['Same', ['ReleaseHold', ['Hold', held]], held],
    ] as MathJsonExpression[])
      expect(await evaluateBoth(expr)).toEqual(['True', 'True']);
  });

  test('value identity evaluates each operand once, raw identity runs none', () => {
    const source = `let n = 0
function tick() scope { n = n + 1; n }
let identical = isSame(tick(), tick())
let equal = tick() === tick() === tick()
(identical, equal, n)`;
    expect(executeEpsil(new ComputeEngine(), source).value?.json).toEqual([
      'Tuple', 'True', 'False', 3,
    ]);
  });
});

describe('A forced operand of a lazy operator', () => {
  test.each([
    [['IsSame', ['ReleaseHold', 'a'], 0], 'True'],
    [['IsSame', ['Evaluate', 'a'], 0], 'True'],
    [['IsSame', ['ReleaseHold', ['Add', 1, 1]], 2], 'True'],
    [['IsSame', ['Evaluate', ['Add', 1, 1]], 2], 'True'],
    [['IsSame', ['ReleaseHold', ['Hold', ['Add', 1, 1]]], 2], 'False'],
    [['IsSame', ['ReleaseHold', ['Hold', ['Add', 1, 1]]], ['Add', 1, 1]], 'True'],
    [['IsSame', 2, ['Evaluate', ['Add', 1, 1]]], 'True'],
    [['IsSame', ['Evaluate', ['Add', 1, 1]], 3], 'False'],
  ] as [MathJsonExpression, string][])(
    '%j is %s, sync and async',
    async (expr, expected) => {
      expect(await evaluateBoth(expr)).toEqual([expected, expected]);
    }
  );

  test('through ce.parse and ce.function', () => {
    const ce = new ComputeEngine();
    expect(
      show(
        ce
          .parse(
            String.raw`\operatorname{IsSame}(\operatorname{Evaluate}(1+1), 2)`
          )
          .evaluate()
      )
    ).toBe('True');
    expect(
      show(ce.parse(String.raw`\operatorname{IsSame}(1+1, 2)`).evaluate())
    ).toBe('False');
    expect(
      show(
        ce
          .function('IsSame', [
            ce.function('Evaluate', [ce.box(['Add', 1, 1])]),
            ce.box(2),
          ])
          .evaluate()
      )
    ).toBe('True');
  });

  test('a forced operand reads a parameter or a local, sync and async', async () => {
    // The asynchronous walk binds the forced operand in the scope of the
    // evaluation, not in the scope that is current after an `await`.
    expect(
      await evaluateBoth([
        'Apply',
        ['Function', ['IsSame', ['Evaluate', 't'], 0], 't'],
        0,
      ])
    ).toEqual(['True', 'True']);
    expect(
      await evaluateBoth([
        'Block',
        ['Declare', 'u', "'integer'"],
        ['Assign', 'u', 0],
        ['IsSame', ['Evaluate', 'u'], 0],
      ])
    ).toEqual(['True', 'True']);
  });

  test('a user definition of Evaluate does not force an operand', async () => {
    const ce = new ComputeEngine();
    ce.declare('Evaluate', {
      signature: '(any) -> integer',
      evaluate: () => ce.box(0),
    } as never);
    const e = ce.box(['IsSame', ['Evaluate', 1], 0]);
    expect(show(e.evaluate())).toBe('False');
    expect(show(await e.evaluateAsync())).toBe('False');
  });

  test('an operand that is not forced is compared as written', async () => {
    expect(await evaluateBoth(['IsSame', 'a', 0])).toEqual(['False', 'False']);
    expect(await evaluateBoth(['IsSame', ['Add', 1, 1], 2])).toEqual([
      'False',
      'False',
    ]);
  });

  test('an expression nested in an operand is not forced', async () => {
    expect(
      await evaluateBoth(['IsSame', ['Add', ['Evaluate', 'a'], 1], 1])
    ).toEqual(['False', 'False']);
  });

  test('Hold constructs a quotation with an explicit value', async () => {
    const [sync, async] = await evaluateBoth(['Hold', ['Evaluate', 'a']]);
    expect(sync).toBe('Hold(0)');
    expect(async).toBe('Hold(0)');
  });

  test('an Evaluate operand of a Block runs after the statements before it', async () => {
    const [sync, async] = await evaluateBoth([
      'Block',
      ['Declare', 'b', "'integer'"],
      ['Assign', 'b', 5],
      ['Evaluate', 'b'],
    ]);
    expect([sync, async]).toEqual(['5', '5']);
  });

  test('a ReleaseHold operand of a Sum is evaluated for each index', async () => {
    expect(
      await evaluateBoth([
        'Sum',
        ['ReleaseHold', ['Hold', ['Multiply', 2, 'j']]],
        ['Limits', 'j', 1, 3],
      ])
    ).toEqual(['12', '12']);
  });

  test('ReleaseHold of a Hold still releases one layer', async () => {
    expect(
      await evaluateBoth(['ReleaseHold', ['Hold', ['Add', 1, 1]]])
    ).toEqual(['2', '2']);
  });
});

describe('Epsil: evaluate() forces an operand of isSame', () => {
  function run(source: string): { value: string; diagnostics: string[] } {
    const r = executeEpsil(new ComputeEngine(), source);
    return {
      value: show(r.value),
      diagnostics: r.diagnostics.map((d) =>
        Array.isArray(d.message) ? d.message.join(' ') : String(d.message)
      ),
    };
  }

  test('isSame(evaluate(a), 0) compares the value of a', () => {
    expect(run('let a = 0\nisSame(evaluate(a), 0)')).toEqual({
      value: 'True',
      diagnostics: [],
    });
  });

  test('a filter drops the pairs whose second element is 0 (CE-2064)', () => {
    const all = 'let all = [[1, 0], [2, 1], [3, 0]]\n';
    expect(run(all + 'filter(all, t => !isSame(evaluate(t[2]), 0))')).toEqual({
      value: '[[2,1]]',
      diagnostics: [],
    });
    // Without `evaluate`, `t[2]` is compared as written.
    expect(run(all + 'filter(all, t => !isSame(t[2], 0))').value).toBe(
      '[[1,0],[2,1],[3,0]]'
    );
  });
});

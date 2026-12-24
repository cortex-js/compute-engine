import { programName } from '../../../src/common/program-names';
import { CancellationError, ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import {
  executeEpsil,
  executeEpsilAsync,
} from '../../../src/epsil/execute-epsil';
import type { MathJsonExpression } from '../../../src/math-json/types';

describe.each(['sync', 'async'])('Quotation construction (%s)', (mode) => {
  const evaluate = (expr: Expression) =>
    mode === 'async' ? expr.evaluateAsync() : expr.evaluate();

  async function epsil(source: string) {
    const ce = new ComputeEngine();
    const result =
      mode === 'async'
        ? await executeEpsilAsync(ce, source)
        : executeEpsil(ce, source);
    return result.value?.json;
  }

  function counter() {
    const ce = new ComputeEngine();
    const calls: number[] = [];
    const tick = ([arg]: readonly Expression[]) => {
      calls.push(arg.re);
      return arg.re < 0 ? ce.error('failed-escape') : arg;
    };
    ce.declare('Tick', {
      signature: '(integer) -> integer',
      pure: false,
      ...(mode === 'async'
        ? { evaluateAsync: async (args: readonly Expression[]) => tick(args) }
        : { evaluate: tick }),
    });
    return { ce, calls };
  }

  const read = (n: number): MathJsonExpression => ['Evaluate', ['Tick', n]];

  test('boxing and inspection leave escapes for each execution', async () => {
    const { ce, calls } = counter();
    const source = ce.box(['Hold', ['Add', read(3), read(1), read(3)]]);
    expect(source.isValid).toBe(true);
    expect(source.json).toEqual(['Hold', ['Add', read(3), read(1), read(3)]]);
    expect(calls).toEqual([]);
    const value = await evaluate(source);
    expect(value.json).toEqual(['Hold', ['Add', 3, 1, 3]]);
    expect((await evaluate(value)).json).toEqual(value.json);
    expect(calls).toEqual([3, 1, 3]);
    await evaluate(source);
    expect(calls).toEqual([3, 1, 3, 3, 1, 3]);
  });

  test('an escaped shared node is executed at each written position', async () => {
    const { ce, calls } = counter();
    const shared = ce.box(read(4), { form: 'raw' });
    const expr = ce.box(['Hold', ['Add', shared, shared]]);
    expect((await evaluate(expr)).json).toEqual(['Hold', ['Add', 4, 4]]);
    expect(calls).toEqual([4, 4]);
  });

  test('loading quotation data is distinct from executing its source', async () => {
    const { ce, calls } = counter();
    const saved = JSON.parse(JSON.stringify(ce.hold(read(2)).json));
    const data = ce.hold(saved[1]);
    for (const copy of [
      data,
      data.structural,
      ce.rebind(data),
      ce.rebind(data, { form: 'raw' }),
      data.subs({ x: 7 }),
    ]) {
      expect((await evaluate(copy)).json).toEqual(saved);
      expect(copy.isPure).toBe(true);
    }
    expect(calls).toEqual([]);
    expect((await evaluate(ce.box(saved))).json).toEqual(['Hold', 2]);
    expect(calls).toEqual([2]);
  });

  test('a branch controls demand only outside the quotation', async () => {
    const { ce, calls } = counter();
    const skipped = ce.box(['If', 'False', ['Hold', read(1)], 0]);
    expect((await evaluate(skipped)).json).toBe(0);
    expect(calls).toEqual([]);
    const quoted = ce.box([
      'Hold',
      ['If', 'False', ['Multiply', 0, read(2)], 0],
    ]);
    expect((await evaluate(quoted)).json).toEqual([
      'Hold',
      ['If', 'False', ['Multiply', 0, 2], 0],
    ]);
    expect(calls).toEqual([2]);
  });

  test('a nested quotation owns its escapes until release', async () => {
    const { ce, calls } = counter();
    const outer = ce.box(['Hold', ['Hold', read(1)]]);
    expect((await evaluate(outer)).json).toEqual(['Hold', ['Hold', read(1)]]);
    expect(calls).toEqual([]);
    expect((await evaluate(ce.box(['ReleaseHold', outer]))).json).toEqual([
      'Hold',
      1,
    ]);
    expect(calls).toEqual([1]);
  });

  test('IsSame prepares both raw trees from left to right', async () => {
    const { ce, calls } = counter();
    const same = ce.box(['IsSame', ['Add', read(2), 1], ['Add', 2, read(1)]]);
    expect((await evaluate(same)).json).toBe('True');
    expect(calls).toEqual([2, 1]);
    const raw = ce.box(['IsSame', ['Add', read(1), 2], 3]);
    expect((await evaluate(raw)).json).toBe('False');
    expect(calls).toEqual([2, 1, 1]);
  });

  test('LaTeX preserves the addition around a computed value', async () => {
    const ce = new ComputeEngine();
    const source = ce.parse(
      String.raw`\operatorname{Hold}(1+\operatorname{Evaluate}(2+3))`
    );
    expect((await evaluate(source)).json).toEqual(['Hold', ['Add', 1, 5]]);
  });

  test('the outer walk defers quoted positions and unknown calls', async () => {
    const { ce, calls } = counter();
    for (const inner of [
      ['IsSame', read(1), 1],
      ['UnknownCallee', read(2)],
    ] as const) {
      expect((await evaluate(ce.box(['Hold', inner]))).json).toEqual([
        'Hold',
        inner,
      ]);
    }
    const comparison = ce.box(['IsSame', ['Hold', read(3)], ['Hold', 3]]);
    expect((await evaluate(comparison)).json).toBe('False');
    expect(calls).toEqual([]);
  });

  test('canonicalization follows construction even for erased terms', async () => {
    const { ce, calls } = counter();
    const form = ce.box(['CanonicalForm', ['Hold', ['Multiply', 0, read(1)]]]);
    expect(calls).toEqual([]);
    expect((await evaluate(form)).json).toEqual(['Hold', 0]);
    expect(calls).toEqual([1]);
    const nested = ce.box(['CanonicalForm', ['Hold', ['Hold', read(2)]]]);
    expect((await evaluate(nested)).json).toEqual(['Hold', ['Hold', read(2)]]);
    expect(calls).toEqual([1]);
  });

  test('inserted syntax is never scanned for more escapes', async () => {
    const { ce, calls } = counter();
    ce.declare('Syntax', {
      signature: '() -> any',
      pure: false,
      evaluate: () => ce.hold(read(1)),
    });
    const expr = ce.box(['Hold', ['Add', ['ReleaseHold', ['Syntax']], 2]]);
    const value = await evaluate(expr);
    expect(value.json).toEqual(['Hold', ['Add', read(1), 2]]);
    expect((await evaluate(value)).json).toEqual(value.json);
    expect(calls).toEqual([]);
  });

  test('a failed escape stops construction without retry', async () => {
    for (const input of [
      ['Hold', ['Add', read(-1), read(2)]],
      ['IsSame', ['ReleaseHold', ['Tick', -1]], read(2)],
      ['CanonicalForm', ['Hold', ['Multiply', 0, read(-1)]]],
    ] as const) {
      const { ce, calls } = counter();
      expect((await evaluate(ce.box(input))).json).toEqual(
        ce.error('failed-escape').json
      );
      expect(calls).toEqual([-1]);
    }
  });

  test('Epsil distinguishes a quotation, its syntax and its value', async () => {
    const run = (body: string) => epsil('let p=Hold(1+2)\n' + body);
    expect(await run('Hold(evaluate(p))')).toEqual([
      'Hold',
      ['Hold', ['Add', 1, 2]],
    ]);
    expect(await run('Hold(ReleaseHold(p)*x)')).toEqual([
      'Hold',
      ['Multiply', ['Add', 1, 2], 'x'],
    ]);
    expect(await run('Hold(evaluate(ReleaseHold(p))*x)')).toEqual([
      'Hold',
      ['Multiply', 3, 'x'],
    ]);
    expect(await run('isSame(ReleaseHold(p),1+2)')).toBe('True');
    expect(await run('isSame(1+ReleaseHold(p),1+3)')).toBe('False');
  });

  test.each([
    'isSame(evaluate(x), x)',
    'isSame(evaluate(2x), 2x)',
    'isSame(evaluate(sin(x)), sin(x))',
    'isSame(evaluate(pi), pi)',
    'isSame(x, evaluate(x))',
    'isSame(1 + evaluate(x), 1 + x)',
    'isSame(evaluate([x, y]), [x, y])',
    'let p = Hold(x + 2)\nisSame(evaluate(p), Hold(x + 2))',
  ])('CE-4379: an inserted value is compared by name: %s', async (source) => {
    expect(await epsil(source)).toBe('True');
  });

  test('CE-4379: IsSame in MathJSON compares an inserted symbol by name', async () => {
    const same = new ComputeEngine().box(['IsSame', ['Evaluate', 'x'], 'x']);
    expect((await evaluate(same)).json).toBe('True');
  });

  test.each([
    'isSame(evaluate(x), y)',
    'isSame(evaluate(sin(x)), cos(x))',
    'let a = 1\nisSame(evaluate(a), a)',
    // Two values of one literal that read different locals.
    'let f = (k) => do { let y = k; x => x + y }\nisSame(evaluate(f(1)), evaluate(f(2)))',
  ])('CE-4379: different operands stay different: %s', async (source) => {
    expect(await epsil(source)).toBe('False');
  });

  test.each([
    'isSame(evaluate(t => t + 1), t => t + 1)',
    'isSame(evaluate({a: 1}), {a: 1})',
    'isSame(evaluate(5 cm), 5 cm)',
    'isSame(t => t + 1, evaluate(t => t + 1))',
    'isSame({a: 1}, evaluate({a: 1}))',
    'isSame(5 cm, evaluate(5 cm))',
    'let f = t => t + 1\nisSame(evaluate(f), t => t + 1)',
    'isSame(evaluate(() => 1), () => 1)',
    'isSame(evaluate((t: real, u = 2) => t + u), (t: real, u = 2) => t + u)',
    'isSame(evaluate(t => (u => t + u)), t => (u => t + u))',
    'isSame(evaluate(t => do { let y = t; y + 1 }), t => do { let y = t; y + 1 })',
    'isSame(evaluate({}), {})',
    'isSame(evaluate({a: 1, b: 2}), {b: 2, a: 1})',
    'isSame(evaluate({a: {b: 1}, c: [t => t, 3 kg]}), {a: {b: 1}, c: [t => t, 3 kg]})',
    'isSame(evaluate(-5 cm), -5 cm)',
    'isSame(evaluate(5 kg*m/s^2), 5 kg*m/s^2)',
    'isSame(evaluate(quantity(x, "cm")), quantity(x, "cm"))',
    'isSame(evaluate(set(5 cm, {a: 1})), set({a: 1}, 5 cm))',
    'isSame(evaluate(std::sin(x)), std::sin(x))',
    'isSame(evaluate(std::pi), std::pi)',
    'isSame(evaluate(set(std::pi, 1)), set(std::pi, 1))',
    'isSame(evaluate(set(std::pi, 1)), set(1, std::pi))',
    'isSame(evaluate(std::set(2, 1)), std::set(2, 1))',
    'isSame(evaluate(std::set(2, 1)), std::set(1, 2))',
    // The value matches both literals: the pairing must not depend on order.
    'isSame(set(evaluate(t => t + 1), t => t + 1), set(t => t + 1, t => do { t + 1 }))',
    'isSame(set(evaluate(t => t + 1), t => t + 1), set(t => do { t + 1 }, t => t + 1))',
    'isSame(set([evaluate(t => t)], [t => t], 1), set(1, [t => t], [t => do { t }]))',
    'isSame(set([evaluate(t => t)], [t => t], 1), set(1, [t => do { t }], [t => t]))',
    // The unit literal is a call of the library `Quantity`.
    'function quantity(a, b) { a }\nisSame(evaluate(5 cm), 5 cm)',
  ])('CE-4491: a literal is the same as its value: %s', async (source) => {
    expect(await epsil(source)).toBe('True');
  });

  test.each([
    'isSame(evaluate(t => t + 1), t => t + 2)',
    'isSame(evaluate(t => t + 1), u => u + 1)',
    'isSame(evaluate(t => t + 1), (t, u) => t + 1)',
    'isSame(evaluate(t => t + 1), (t: real) => t + 1)',
    'isSame(evaluate({a: 1}), {a: 2})',
    'isSame(evaluate({a: 1}), {b: 1})',
    'isSame(evaluate({a: 1}), {a: 1, b: 2})',
    'isSame(evaluate({a: 1, b: 2}), {a: 1})',
    'isSame(evaluate(5 cm), 6 cm)',
    'isSame(evaluate(5 cm), 5 m)',
    'isSame(evaluate(5 cm), -5 cm)',
    'isSame(evaluate(100 cm), 1 m)',
    // The body of the value reads a local; the literal reads no local.
    'let g = (k) => do { let y = k; x => x + y }\nisSame(evaluate(g(1)), x => x + y)',
    // The value is a call of the user function.
    'function sin(x) { x }\nisSame(evaluate(sin(y)), std::sin(y))',
    // Two expressions as written.
    'isSame(t => t + 1, t => do { t + 1 })',
    'isSame(set(evaluate(t => t), 1, 5 cm), set(5 cm, t => t, 2))',
    // One value matches one literal only.
    'isSame(set(evaluate(t => t), u => u), set(t => t, t => do { t }))',
  ])('CE-4491: a literal and another value differ: %s', async (source) => {
    expect(await epsil(source)).toBe('False');
  });

  test('CE-4491: the search of a match in a large set does not recurse', async () => {
    const ones = Array<MathJsonExpression>(12_000).fill(1);
    const expr = new ComputeEngine().box([
      'IsSame',
      ['Set', ...ones, 1],
      ['Set', 2, ...ones],
    ]);
    expect((await evaluate(expr)).json).toBe('False');
  });

  test('only library escape calls read the enclosing scope', async () => {
    expect(await epsil('function f(v) { Hold(evaluate(v)+x) }\nf(7)')).toEqual([
      'Hold',
      ['Add', 7, 'x'],
    ]);
    expect(
      await epsil(
        'function Evaluate(x) { x+1 }\nHold(Evaluate(2)+std::evaluate(2+3))'
      )
    ).toEqual(['Hold', ['Add', [programName('Evaluate'), 2], 5]]);
    expect(
      await epsil('function ReleaseHold(x) { x+1 }\nHold(ReleaseHold(2))')
    ).toEqual(['Hold', [programName('ReleaseHold'), 2]]);
  });

  test('Epsil prepares escapes once for raw and canonical comparison', async () => {
    const setup = 'let n=0\nfunction tick() scope { n=n+1; n }\n';
    expect(await epsil(setup + '(isSame(1+evaluate(tick()),1+1),n)')).toEqual([
      'Tuple',
      'True',
      1,
    ]);
    expect(
      await epsil(setup + '(canonicalForm(Hold(evaluate(tick())+0)),n)')
    ).toEqual(['Tuple', ['Hold', 1], 1]);
  });

  test('a splice leaves the quoted call for a value release', async () => {
    const { ce, calls } = counter();
    const release: MathJsonExpression = ['ReleaseHold', ['Hold', ['Tick', 1]]];
    const syntax = await evaluate(ce.box(['Hold', release]));
    expect(syntax.json).toEqual(['Hold', ['Tick', 1]]);
    expect(calls).toEqual([]);
    const value = await evaluate(ce.box(['Hold', ['Evaluate', release]]));
    expect(value.json).toEqual(['Hold', 1]);
    expect(calls).toEqual([1]);
  });

  test('CE-3379: a user function named Hold has ordinary value arguments', async () => {
    expect(
      await epsil('function Hold(x) { x+2 }\nlet t=Hold\n(Hold(1),t(1))')
    ).toEqual(['Tuple', 3, 3]);
  });

  test('a qualified library Hold survives a local function named Hold', async () => {
    const run = (body: string) => epsil('function Hold(x) { x+1 }\n' + body);
    expect(await run('isSame(ReleaseHold(std::Hold(1+2)),1+2)')).toBe('True');
    expect(
      await run('std::Hold(ReleaseHold(std::Hold(1+2))) === std::Hold(1+2)')
    ).toBe('True');
    expect(
      await run('canonicalForm(std::Hold(1+evaluate(2+3))) === std::Hold(6)')
    ).toBe('True');
  });
});

test('cancellation while awaiting an escape prevents later calls', async () => {
  const ce = new ComputeEngine();
  const controller = new AbortController();
  const calls: number[] = [];
  ce.declare('Stop', {
    signature: '(integer) -> integer',
    pure: false,
    evaluateAsync: async ([arg]) => {
      calls.push(arg.re);
      await Promise.resolve();
      controller.abort();
      return arg;
    },
  });
  const expr = ce.box([
    'Hold',
    ['Add', ['Evaluate', ['Stop', 1]], ['Evaluate', ['Stop', 2]]],
  ]);
  await expect(
    expr.evaluateAsync({ signal: controller.signal })
  ).rejects.toBeInstanceOf(CancellationError);
  expect(calls).toEqual([1]);
});

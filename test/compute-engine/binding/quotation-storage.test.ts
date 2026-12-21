import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import {
  executeEpsil,
  executeEpsilAsync,
} from '../../../src/epsil/execute-epsil';

describe.each(['sync', 'async'])('Quotations across scopes (%s)', (mode) => {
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

  test('MathJSON names resolve on release, including a nested quote', async () => {
    const ce = new ComputeEngine();
    ce.assign('x', 3);
    const outer = ce.symbol('x');
    const f = ce.box(['Function', ['Add', 'x', 'u'], 'u']);
    const p = await evaluate(ce.box(['Hold', ['Add', 'x', ['Evaluate', 'x']]]));
    const q = await evaluate(ce.box(['Hold', ['Hold', ['Evaluate', 'x']]]));
    ce.pushScope();
    try {
      ce.declare('x', 'integer');
      ce.assign('x', 7);
      const quoted = await evaluate(ce.box(['Hold', f]));
      const released = await evaluate(ce.box(['ReleaseHold', quoted]));
      expect((await evaluate(ce.box(['Apply', released, 1]))).json).toBe(4);
      const capture = ce.box(['Hold', ['Evaluate', outer]]);
      expect((await evaluate(capture)).json).toEqual(['Hold', 3]);
      expect((await evaluate(ce.box(['ReleaseHold', p]))).json).toBe(10);
      expect((await evaluate(ce.box(['ReleaseHold', q]))).json).toEqual(['Hold', 7]);
    } finally {
      ce.popScope();
    }
  });

  test('a quoted write cannot prevent closing over another read', async () => {
    expect(await epsil(`
      function f(a) { let k = a^2; (Hold(k += 2), if m > 0 { k+1 } else { 0 }) }
      f(5)
    `)).toContainEqual(['If', ['Less', 0, 'm'], ['Block', 26], ['Block', 0]]);
  });

  test('a rule captures locals in its replacement and leaves wildcards for matching', async () => {
    expect(await epsil(`
      function f(v) { let n = v + 1; Rule(n, n + 3) }
      let r = f(4)
      replaceAll(n, r)
    `)).toBe(8);
    expect(await epsil(`
      let _x = 7
      let r = Rule(sin(_x), _x + 1)
      replaceAll(sin(2), r)
    `)).toBe(3);
  });

  test('storage and return preserve syntax beside an explicit value', async () => {
    expect(
      await epsil(`
        function make(v) {
          let p = Hold([v, evaluate(v)])
          p
        }
        make(3)
      `)
    ).toEqual(['Hold', ['List', 'v', 3]]);
  });

  test('release reads the parameter in the consuming scope', async () => {
    expect(
      await epsil(`
        function make(v) { Hold(v + evaluate(v)) }
        let p = make(3)
        function use(v) { ReleaseHold(p) }
        use(8)
      `)
    ).toBe(11);
  });

  test('a local name survives exit from the block that declared it', async () => {
    expect(
      await epsil(`
        function make(v) { let t = v + 1; Hold([t, evaluate(t)]) }
        let p = make(3)
        function use(t) { ReleaseHold(p) }
        use(8)
      `)
    ).toEqual(['List', 8, 4]);
  });

  test('a nested constructor reads its escape only when released', async () => {
    expect(
      await epsil(`
        function make(v) { Hold(Hold(evaluate(v))) }
        let p = make(3)
        function use(v) { ReleaseHold(p) }
        use(8)
      `)
    ).toEqual(['Hold', 8]);
  });

  test('a returned closure captures the active read in isSame', async () => {
    expect(
      await epsil(`
        function make(v) { u => (isSame(v, 3), isSame(evaluate(v), 3)) }
        let compare = make(3)
        compare(1)
      `)
    ).toEqual(['Tuple', 'False', 'True']);
  });

  test('a function value inserted in a quotation retains its environment', async () => {
    expect(
      await epsil(`
        function make(v) {
          let c = v
          let capture = u => c + u
          let p = Hold(evaluate(capture))
          c = c + 4
          p
        }
        let g = ReleaseHold(make(3))
        function use(c) { g(c) }
        use(8)
      `)
    ).toBe(15);
  });

  test('a quoted call resolves its name at release', async () => {
    expect(
      await epsil(`
        function f(x) { x + 10 }
        function make(v) {
          function f(x) { x + v }
          Hold([f(4), evaluate(f(4))])
        }
        let p = make(3)
        ReleaseHold(p)
      `)
    ).toEqual(['List', 14, 7]);
  });

  test('a mutable local stays live across calls of a returned closure', async () => {
    expect(
      await epsil(`
        function make(v) {
          let c = v
          function inc() scope { c = c + 1; c }
          inc
        }
        let g = make(3)
        (g(), g())
      `)
    ).toEqual(['Tuple', 4, 5]);
  });

  test('a stored rule still matches its original pattern', async () => {
    expect(
      await epsil(`
        function make(v) { Rule(v, 9) }
        let p = make(3)
        (replaceAll(v, p), replaceAll(3, p))
      `)
    ).toEqual(['Tuple', 9, 3]);
  });

  test('a delayed branch retains the read needed to construct a quotation', async () => {
    const ce = new ComputeEngine();
    const pending = await evaluate(
      ce.box([
        'Apply',
        [
          'Function',
          ['If', 'b', ['Hold', 'v'], ['Hold', ['Add', 'v', ['Evaluate', 'v']]]],
          'v',
        ],
        3,
      ])
    );
    expect(pending.operator).toBe('If');
    ce.assign('b', false);
    ce.assign('v', 100);
    expect((await evaluate(pending)).json).toEqual(['Hold', ['Add', 'v', 3]]);
  });

  test('a map callback can read both frames after its creator returns', async () => {
    const ce = new ComputeEngine();
    const mapped = await evaluate(
      ce.box([
        'Apply',
        [
          'Function',
          [
            'Map',
            [
              'Function',
              ['Hold', ['List', 'v', ['Evaluate', 'v'], ['Evaluate', 'u']]],
              'u',
            ],
            ['List', 1, 2],
          ],
          'v',
        ],
        3,
      ])
    );
    ce.assign('v', 100);
    expect([...mapped.each()].map((x) => x.json)).toEqual([
      ['Hold', ['List', 'v', 3, 1]],
      ['Hold', ['List', 'v', 3, 2]],
    ]);
  });
});

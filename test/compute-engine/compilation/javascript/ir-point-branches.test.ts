import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';
import { isFunction } from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';

function engine(source: string) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const result = executeEpsil(ce, source);
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return ce;
}

function application(name: string, ...sections: [string, string][]) {
  const text = readFileSync(
    'test/epsil/applications/' + name + '.epsil',
    'utf8'
  );
  return sections
    .map(([a, b]) => {
      const start = text.indexOf(a);
      const end = text.indexOf(b, start);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeGreaterThan(start);
      return text.slice(start, end);
    })
    .join('\n');
}

function numbers(x: Expression): unknown {
  if (isFunction(x, 'Tuple') || isFunction(x, 'List'))
    return x.ops.map(numbers);
  return x.re;
}

test.each([true, false])(
  'circleFrom keeps point widths across cases, fold=%s',
  (constantFold) => {
    const ce = engine(
      application(
        'computational-geometry',
        ['type alias P =', '// +1 when'],
        ['function circumcenter(', 'check('],
        ['type alias circle =', 'covers(c: circle']
      )
    );
    const points = [
      [18, 18],
      [5, 3],
      [3, 18],
    ];
    for (const n of [1, 2, 3]) {
      const call = ce.expr([
        'circleFrom',
        ['List', ...points.slice(0, n).map((p) => ['Tuple', ...p])],
      ]);
      const expected = numbers(call.evaluate()) as [number[], number];
      const f = compile(call, { fallback: false, constantFold });
      expect(f.freeSymbols).toEqual([]);
      expect(f.run!()).toEqual([
        expected[0].map((x) => expect.closeTo(x, 11)),
        expect.closeTo(expected[1], 11),
      ]);
    }
  }
);

test.each([true, false])(
  'isolate grows a list of intervals, fold=%s',
  (constantFold) => {
    const ce = engine(
      application(
        'polynomial-algebra',
        ['type alias poly =', '// Euclid'],
        ['function sturmSequence(', '// Shrink an isolating']
      )
    );
    for (const coefficients of [
      [2, -4, 0, 0, 0, 1],
      [1, 0, 1],
    ]) {
      const call = ce.expr(['isolate', ['List', ...coefficients]]);
      const expected = numbers(call.evaluate());
      expect(expected).toEqual(
        coefficients.length === 3
          ? []
          : [
              [-5, 0],
              [0, 0.625],
              [0.625, 1.25],
            ]
      );
      const f = compile(call, { fallback: false, constantFold });
      expect(f.freeSymbols).toEqual([]);
      expect(f.run!()).toEqual(expected);
    }
  }
);

function typed(body: string) {
  const ce = engine('function f(n: integer) { ' + body + ' }');
  const literal = ce.box(['Function', ['f', 'n'], ['Typed', 'n', "'integer'"]]);
  return compile(literal, { fallback: false });
}

const collect = 'let ps = []; for k in 1..n { ps = [...ps, (k, k/2)] }; ';

test('the empty seed and both arms keep their numeric tuples', () => {
  const pairs = typed(collect + 'ps');
  expect(pairs.run!(3)).toEqual([
    [1, 0.5],
    [2, 1],
    [3, 1.5],
  ]);
  expect(pairs.run!(0)).toEqual([]);
  const choose = typed(
    'let (p,r) = ((1, 2), 0.5) if n == 1 else ((n/2, 3), 4); p[1]+r'
  );
  expect(choose.run!(1)).toBe(1.5);
  expect(choose.run!(3)).toBe(5.5);
});

test('a changed point width or a flat list replacement declines', () => {
  expect(() => typed('((1, 2), 0.5) if n == 1 else ((n/2, 3, 4), 4)')).toThrow(
    /arms of two types/
  );
  expect(() => typed(collect + 'ps = [...ps, (1,2,3)]; ps')).toThrow(
    /arms of two types/
  );
  expect(() => typed(collect + 'ps = [1,2]; ps')).toThrow(
    /written to a list local/
  );
});

test('the inferred width does not admit complex coordinates or list elements', () => {
  expect(() =>
    typed('let ps = []; for k in 1..n { ps = [...ps, (k, i)] }; ps')
  ).toThrow(/complex.*written to a list local/);
  expect(() => typed(collect + 'ps = [[1,2]]; ps')).toThrow(
    /written to a list local/
  );
});

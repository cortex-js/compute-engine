import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

const ce = new ComputeEngine();
ce.jit = 'off';
beforeAll(() => {
  const { diagnostics } = executeEpsil(
    ce,
    `
function scaled(x: integer) -> integer {
  if x < 0 { RuntimeError("negative") } else { 2*x }
}
function fee(x: integer) -> real {
  if x > 0 { 1/x } else { RuntimeError("bad input") }
}
`
  );
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  ce.declare('amount', 'integer');
  ce.declare('grp', 'list<integer^1>');
});
describe.each([{}, { constantFold: false }, { cse: false }])(
  'a terminal error %j',
  (opts) => {
    const options = { fallback: false, ...opts };
    test('only a selected failing arm throws', () => {
      const f = compile(ce.box(['scaled', 'amount']), options);
      expect(f.run!({ amount: 4 })).toBe(8);
      expect(ce.box(['scaled', -1]).evaluate().operator).toBe('Error');
      expect(() => f.run!({ amount: -1 })).toThrow('negative');
      const g = compile(ce.box(['fee', 'amount']), options);
      expect(g.run!({ amount: 4 })).toBe(0.25);
      expect(() => g.run!({ amount: 0 })).toThrow('bad input');
    });
    test('a call in an untaken branch stays there', () => {
      const f = compile(
        ce.box(['If', ['Equal', 'amount', -1], 0, ['scaled', 'amount']]),
        options
      );
      expect(f.run!({ amount: -1 })).toBe(0);
      expect(() => f.run!({ amount: -2 })).toThrow('negative');
    });
    test('a caller cannot inspect an error or store it in a list', () => {
      const call = ce.box(['scaled', 'amount']);
      for (const op of ['List', 'Add'])
        expect(() => compile(ce.box([op, call, 2]), options)).toThrow(
          /runtime error inside another computation/
        );
      expect(() => compile(ce.box(['IsError', call]), options)).toThrow(
        /IsError/
      );
      expect(() =>
        compile(
          ce.box([
            'If',
            ['Less', 'amount', 0],
            ['Error', "'negative'"],
            'amount',
          ]),
          options
        )
      ).toThrow();
    });
  }
);

test('a known length can select either failure arm', () => {
  const error = ce.box(['RuntimeError', "'too short'"]);
  for (const test of ['Less', 'GreaterEqual']) {
    const cond = ce.box([test, ['Length', 'grp'], 2]);
    const call =
      test === 'Less'
        ? ce.box(['If', cond, error, 0])
        : ce.box(['If', cond, 0, error]);
    const f = compile(call, { fallback: false, constantFold: false });
    expect(() => f.run!({ grp: [1] })).toThrow('too short');
  }
});

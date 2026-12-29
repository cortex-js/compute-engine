import { ComputeEngine } from '../../src/compute-engine';
import { UnitEnvironment } from '../../src/compute-engine/binding-unit';
import { EngineBoxingState } from '../../src/compute-engine/engine-boxing-state';

// A stack overflow that interrupts a root boxing construction must not leave
// the engine inside that construction (ce-cix).

// The expression of the report: its `simplify()` overflows the stack.
const T: any = [
  'Multiply',
  [
    'Add',
    ['Rational', -1, 2],
    ['Multiply', ['Divide', ['Sqrt', 3], 2], 'ImaginaryUnit'],
  ],
  [
    'Negate',
    [
      'Power',
      ['Negate', ['Sin', ['Multiply', ['Rational', 10, 9], 'Pi']]],
      ['Rational', 1, 3],
    ],
  ],
];

/** Recurse to the stack limit, then call `fn` once, `k` frames below that
 * limit. Returns true when `fn` overflowed and did not swallow the error. */
function runNearLimit(k: number, fn: () => unknown): boolean {
  let level = 0;
  let overflowed = false;
  const dive = (): void => {
    try {
      dive();
    } catch {
      // The bottom of the stack
    }
    if (level++ === k) {
      try {
        fn();
      } catch (e) {
        if (e instanceof RangeError) overflowed = true;
      }
    }
  };
  dive();
  return overflowed;
}

function expectClean(state: EngineBoxingState<object>): void {
  expect(state.isRootActive).toBe(false);
  expect(state.journalMarks().size).toBe(0);
  expect(state.unitEnvironment()).toBeUndefined();
}

describe('STACK OVERFLOW RECOVERY', () => {
  test('solve() gives the same result after simplify() overflowed', () => {
    const ce = new ComputeEngine();
    const check = () => {
      ce.pushScope();
      try {
        const roots = ce
          .expr(['Equal', ['Add', 'x', 1], ['foo', 1]], { form: 'raw' })
          .canonical.solve('x');
        return roots === null ? 'null' : String(roots);
      } finally {
        ce.popScope();
      }
    };
    const overflow = () => {
      try {
        ce.expr(T).simplify();
      } catch (e) {
        if (!(e instanceof RangeError)) throw e;
      }
    };

    const before = check();
    expect(['null', '']).toContain(before);

    overflow();
    expect(check()).toBe(before);
    expectClean(ce._boxingState);

    for (let i = 0; i < 3; i++) overflow();
    expect(check()).toBe(before);
    expectClean(ce._boxingState);
  });

  // A journaled environment whose cleanup overflows, as it does near the
  // stack limit
  const brokenEnvironment = (...broken: ('undoJournal' | 'endJournal')[]) => {
    const fail = (name: 'undoJournal' | 'endJournal') => () => {
      if (broken.includes(name))
        throw new RangeError('Maximum call stack size exceeded');
    };
    return {
      beginJournal: () => {},
      journalLength: () => 0,
      undoJournal: fail('undoJournal'),
      endJournal: fail('endJournal'),
    } as unknown as UnitEnvironment;
  };

  test.each([
    ['undoJournal() throws after a failed pass', ['undoJournal'], true],
    ['endJournal() throws after a failed pass', ['endJournal'], true],
    ['both throw after a failed pass', ['undoJournal', 'endJournal'], true],
    ['endJournal() throws after a successful pass', ['endJournal'], false],
  ] as const)('cleanup: %s', (_, broken, fails) => {
    const state = new EngineBoxingState<object>();
    expect(() =>
      state.withRootRepair(() => {
        state.unitEnvironment();
        state.noteDefinitionMade(state);
        state.noteUnitWrite(brokenEnvironment(...broken));
        state.noteUnitWrite(brokenEnvironment(...broken));
        if (fails) throw new RangeError('the original error');
      })
    ).toThrow(RangeError);
    expectClean(state);
    expect(state.isDefinitionMade(state)).toBe(false);

    // The next construction starts fresh
    const env = new UnitEnvironment();
    const scope = {};
    const type = new ComputeEngine().type('integer');
    expect(() =>
      state.withRootRepair(() => {
        state.noteUnitWrite(env);
        env.set(scope, 'x', type);
        throw new Error('fail');
      })
    ).toThrow('fail');
    expect(env.get(scope, 'x')).toBeUndefined();
  });

  test('a root construction keeps or undoes its writes, nested ones join', () => {
    const state = new EngineBoxingState<object>();
    const env = new UnitEnvironment();
    const scope = {};
    const type = new ComputeEngine().type('integer');
    const write = (name: string) => {
      state.noteUnitWrite(env);
      env.set(scope, name, type);
    };

    state.withRootRepair(() => write('kept'));
    expect(env.get(scope, 'kept')).toBeDefined();

    expect(() =>
      state.withRootRepair(() => {
        write('outer');
        state.withRootRepair(() => write('inner'));
        // The nested construction did not end the enclosing one
        expect(state.isRootActive).toBe(true);
        throw new Error('fail');
      })
    ).toThrow('fail');
    expect(env.get(scope, 'outer')).toBeUndefined();
    expect(env.get(scope, 'inner')).toBeUndefined();
    expect(env.get(scope, 'kept')).toBeDefined();
    expectClean(state);
  });

  test.each([
    ['expr', (ce: ComputeEngine) => ce.expr(['Add', 'x', ['Sin', 'y'], 1])],
    ['parse', (ce: ComputeEngine) => ce.parse('\\sum_{k=1}^{3} k x + \\sin y')],
    [
      'simplify',
      (ce: ComputeEngine) => ce.expr(['Add', 'x', 'x', 1]).simplify(),
    ],
    [
      'evaluate',
      (ce: ComputeEngine) =>
        ce
          .expr(['Sum', ['Multiply', 'k', 'x'], ['Limits', 'k', 1, 3]])
          .evaluate(),
    ],
    [
      'solve',
      (ce: ComputeEngine) => ce.expr(['Equal', ['Add', 'x', 1], 3]).solve('x'),
    ],
    ['assume', (ce: ComputeEngine) => ce.assume(ce.parse('z > 1'))],
  ])(
    '%s() interrupted at many stack depths leaves a clean engine',
    (_, op) => {
      const ce = new ComputeEngine();
      // Load what is loaded on first use, away from the stack limit
      ce.pushScope();
      op(ce);
      ce.popScope();

      let overflows = 0;
      for (let k = 0; k < 5000; k += Math.max(1, k >> 5)) {
        ce.pushScope();
        const depth = ce._evalContextStack.length;
        if (runNearLimit(k, () => op(ce))) overflows += 1;
        expect({
          k,
          isRootActive: ce._boxingState.isRootActive,
          journals: ce._boxingState.journalMarks().size,
          depth: ce._evalContextStack.length,
        }).toEqual({ k, isRootActive: false, journals: 0, depth });
        ce.popScope();
      }
      expect(overflows).toBeGreaterThan(0);
    },
    60000
  );
});

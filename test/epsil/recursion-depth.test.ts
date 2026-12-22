import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

// A recursion ends with "Recursion limit exceeded" when its depth reaches
// `ce.recursionLimit` (256 calls), or when the JavaScript stack is nearly full
// (`EngineRuntimeState.enterRecursion()`). A level of `cnt` used about 10 KB of
// the stack in code that V8 has not optimized, so the first call of `cnt` in a
// process failed at a depth of about 85, with a stack of about 1 MB (the
// default of Node). A level now uses about 6.5 KB (CE-3786).

const CNT = 'cnt(n: integer) = if n == 0 { 0 } else { 1 + cnt(n - 1) }\n';

function run(source: string, ce = new ComputeEngine()) {
  const printed: string[] = [];
  ce.effects = {
    console: {
      log: (line) => void printed.push(line),
      readLine: () => undefined,
    },
  };
  const { value, diagnostics } = executeEpsil(ce, source);
  return { value: value.toString(), diagnostics, printed };
}

describe('THE DEPTH THAT A RECURSION REACHES', () => {
  // The first test of the file: V8 optimizes the code of the evaluation while
  // the tests run, and optimized code uses less stack.
  test('print(cnt(100)) as the first call', () => {
    const { printed, diagnostics } = run(`${CNT}print(cnt(100))`);
    expect(diagnostics).toEqual([]);
    expect(printed).toEqual(['100']);
  });

  test('cnt(80) as the last statement', () => {
    const { value, diagnostics } = run(`${CNT}cnt(80)`);
    expect(diagnostics).toEqual([]);
    expect(value).toBe('80');
  });

  test('print(cnt(80))', () => {
    expect(run(`${CNT}print(cnt(80))`).printed).toEqual(['80']);
  });

  test('print(cnt(100)) after print(cnt(75))', () => {
    expect(run(`${CNT}print(cnt(75))\nprint(cnt(100))`).printed).toEqual([
      '75',
      '100',
    ]);
  });

  test('a recursion with no base case still ends with the error', () => {
    const { value } = run('down(n: integer) = 1 + down(n - 1)\ndown(1)');
    expect(value).toContain('Recursion limit exceeded');
  });
});

describe('THE JAVASCRIPT FRAMES OF A LEVEL OF A RECURSION', () => {
  // The number of frames does not depend on the machine, on the size of the
  // stack or on the optimization of the code. It was 48 before CE-3786 and is
  // 34. A new frame on the route of a recursion makes the reachable
  // depth smaller for every program: the bound leaves room for two.
  test('a level of cnt uses at most 36 frames', () => {
    // A new engine for each depth: the application memo of one engine would
    // answer the calls that two depths share.
    const framesAt = (depth: number): number => {
      const ce = new ComputeEngine();
      let frames = 0;
      ce.declare('Probe', {
        signature: '(integer) -> integer',
        evaluate: ([x]) => {
          const saved = Error.stackTraceLimit;
          Error.stackTraceLimit = Infinity;
          frames = new Error().stack!.split('\n').length;
          Error.stackTraceLimit = saved;
          return x;
        },
      });
      run(
        `cnt(n: integer) = if n == 0 { Probe(0) } else { 1 + cnt(n - 1) }
cnt(${depth})`,
        ce
      );
      return frames;
    };
    const perLevel = (framesAt(30) - framesAt(10)) / 20;
    expect(perLevel).toBeGreaterThan(0);
    expect(perLevel).toBeLessThanOrEqual(36);
  });
});

// CE-314.1 (c): while `executeEpsilAsync()` waits for the evaluation of a
// statement, other work can run on the engine. The state of the run (its
// batch, the hooks of its statements, its debug hooks, the seals of
// `containWrites`) is on the engine only during the parts of the run
// (`src/compute-engine/epsil-run-fields.ts`).

import { ComputeEngine } from '../../src/compute-engine';
import {
  applyEpsilAsync,
  executeEpsil,
  executeEpsilAsync,
  type ExecuteEpsilAsyncOptions,
} from '../../src/epsil/execute-epsil';

/**
 * Start `source` with debug hooks, pause it before the statement whose text
 * is `at`, run `work` during the pause, then let the run go on. Returns the
 * result of the run, and the text of each statement for which the run's
 * `beforeStatement` hook was called.
 */
async function withWorkDuringPause(
  ce: ComputeEngine,
  source: string,
  at: string,
  work: () => Promise<void> | void,
  options?: ExecuteEpsilAsyncOptions
) {
  let reached!: () => void;
  const paused = new Promise<void>((resolve) => (reached = resolve));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const seen: string[] = [];
  const run = executeEpsilAsync(ce, source, {
    ...options,
    debug: {
      beforeStatement: (s) => {
        const text = s.sourceContent?.slice(s.range[0], s.range[1]) ?? '';
        seen.push(text);
        if (text !== at) return;
        reached();
        return gate;
      },
    },
  });
  await paused;
  try {
    await work();
  } finally {
    release();
  }
  return { result: await run, seen };
}

/** The source text under each diagnostic of `result`. */
function diagnosticTexts(
  source: string,
  result: Awaited<ReturnType<typeof executeEpsilAsync>>
): string[] {
  return result.diagnostics.map((d) => source.slice(d.range[0], d.range[1]));
}

describe('CE-314.1 (c): work on the engine while a run waits', () => {
  test('during a wait, the engine holds none of the fields of the run', async () => {
    const ce = new ComputeEngine();
    let during: unknown[] = [];
    const { result } = await withWorkDuringPause(
      ce,
      'let a = 2\nlet b = a + 1\nb * 10',
      'let b = a + 1',
      () => {
        during = [
          ce._epsilBatchId,
          ce._epsilDebugHooks,
          ce._epsilDebugRun,
          ce._epsilStatementResultHook,
          ce._epsilStatementRunner,
          ce._epsilStatementCheck,
        ];
      }
    );
    expect(during).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(result.value.json).toBe(30);
    expect(ce._epsilBatchId).toBeUndefined();
    expect(ce._epsilDebugHooks).toBeUndefined();
  });

  test('a second program during a pause calls no hook of the paused run, and each run reports its own errors', async () => {
    const ce = new ComputeEngine();
    const first =
      'function g(x) { 1/x }\nlet fs = []\nlet p = 1\nfor i in [1] { fs = [...fs, g("a")] }\nfs';
    const second =
      'function h(x) { 1/x }\nlet bs = []\nfor j in [1] { bs = [...bs, h("b")] }\nbs';
    let other: Awaited<ReturnType<typeof executeEpsilAsync>> | undefined;
    const { result, seen } = await withWorkDuringPause(
      ce,
      first,
      'let p = 1',
      async () => {
        other = await executeEpsilAsync(ce, second);
      }
    );
    // The statements of the second program did not call the hooks of the
    // first run.
    expect(seen.some((t) => t.includes('bs') || t.includes('h('))).toBe(false);
    // The nested error of each program is reported by its own run only:
    // the first run's hook is not on the engine while the second runs, and
    // is back in place when the first resumes.
    expect(diagnosticTexts(first, result)).toEqual(['fs = [...fs, g("a")]']);
    expect(diagnosticTexts(second, other!)).toEqual(['bs = [...bs, h("b")]']);
    expect(result.value.errors.length).toBe(1);
    expect(other!.value.errors.length).toBe(1);
  });

  test('a synchronous program during a pause runs as on an idle engine', async () => {
    const ce = new ComputeEngine();
    let inner: ReturnType<typeof executeEpsil> | undefined;
    const { result } = await withWorkDuringPause(
      ce,
      'let a = 1\nlet b = 2\na + b',
      'let b = 2',
      () => {
        inner = executeEpsil(ce, 'function sq(k) { k * k }\nsq(3)');
      }
    );
    expect(inner!.diagnostics).toEqual([]);
    expect(inner!.value.json).toBe(9);
    expect(result.diagnostics).toEqual([]);
    expect(result.value.json).toBe(3);
  });

  test('a run that a host handler starts in a part of another run has its own state', async () => {
    const ce = new ComputeEngine();
    const inner =
      'function h(x) { 1/x }\nlet bs = []\nfor j in [1] { bs = [...bs, h("b")] }\nlength(bs) + 5';
    let innerResult: Awaited<ReturnType<typeof executeEpsilAsync>> | undefined;
    const innerSeen: string[] = [];
    ce.declare('Inner', {
      signature: '() -> number',
      evaluateAsync: async () => {
        innerResult = await executeEpsilAsync(ce, inner, {
          debug: {
            beforeStatement: (s) =>
              void innerSeen.push(
                s.sourceContent?.slice(s.range[0], s.range[1]) ?? ''
              ),
          },
        });
        return innerResult.value;
      },
    });
    const outer = 'let a = 1\nlet b = Inner()\na + b';
    const { result, seen } = await withWorkDuringPause(
      ce,
      outer,
      'let a = 1',
      () => {}
    );
    expect(result.value.json).toBe(7);
    expect(innerResult!.value.json).toBe(6);
    // Each run called its own hooks only.
    expect(seen).toEqual(['let a = 1', 'let b = Inner()', 'a + b']);
    expect(innerSeen).toContain('bs = [...bs, h("b")]');
    expect(innerSeen.some((t) => t.includes('Inner') || t === 'a + b')).toBe(
      false
    );
    // The error of the inner run is in its own diagnostics only.
    expect(diagnosticTexts(outer, result)).toEqual([]);
    expect(diagnosticTexts(inner, innerResult!)).toEqual([
      'bs = [...bs, h("b")]',
    ]);
  });

  test('an application that a host handler makes in a run does not end the run', async () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'function one() { 1 }');
    ce.declare('CallOne', {
      signature: '() -> number',
      evaluateAsync: async () =>
        (await applyEpsilAsync(ce, ce.box('one'), [], { debug: {} })).value,
    });
    const source =
      'let a = CallOne()\nfunction h(x) { 1/x }\nlet bs = []\nfor j in [1] { bs = [...bs, h("b")] }\nlength(bs) + a';
    const result = await executeEpsilAsync(ce, source);
    expect(result.value.json).toBe(2);
    // The statements after the application are still reported by the run.
    expect(diagnosticTexts(source, result)).toEqual(['bs = [...bs, h("b")]']);
  });

  test('a nested run that outlives the run that started it keeps its own state', async () => {
    const ce = new ComputeEngine();
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    ce.declare('Wait', {
      signature: '() -> number',
      evaluateAsync: async () => {
        await gate;
        return ce.number(10);
      },
    });
    const inner =
      'let w = Wait()\nfunction h(x) { 1/x }\nlet bs = []\nfor j in [1] { bs = [...bs, h("b")] }\nlength(bs) + w';
    let nested: ReturnType<typeof executeEpsilAsync> | undefined;
    ce.declare('Spawn', {
      signature: '() -> number',
      evaluateAsync: async () => {
        // Started, and not awaited: it outlives the run that started it.
        nested = executeEpsilAsync(ce, inner);
        return ce.number(1);
      },
    });
    const outer = await executeEpsilAsync(ce, 'let s = Spawn()\ns + 1', {
      debug: {},
    });
    expect(outer.value.json).toBe(2);
    open();
    const result = await nested!;
    expect(result.value.json).toBe(11);
    expect(diagnosticTexts(inner, result)).toEqual(['bs = [...bs, h("b")]']);
  });

  test('the seals of a contained run are off the engine during its wait, and back when it resumes', async () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let x = 1');
    ce.pushScope();
    let during: unknown;
    const { result } = await withWorkDuringPause(
      ce,
      'let p = 1\nx = 7',
      'let p = 1',
      () => {
        // Other work, in the scope that the host pushed: the run does not
        // refuse its write of `x`.
        during = executeEpsil(ce, 'x = 5\nx').value.json;
      },
      { containWrites: true }
    );
    ce.popScope();
    expect(during).toBe(5);
    // The write of the run itself is still refused.
    expect(result.value.json).toEqual([
      'Error',
      ['ErrorCode', `'write-outside-run'`, `'x'`],
    ]);
    expect(executeEpsil(ce, 'x').value.json).toBe(5);
  });

  test('an array that other work makes during the wait of a contained run is outside the run', async () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let L = arrayFrom([1, 2, 3], "integer")');
    ce.pushScope();
    const { result } = await withWorkDuringPause(
      ce,
      'let p = 1\nL[1] = 9',
      'L[1] = 9',
      () => {
        executeEpsil(ce, 'L = arrayFrom([4, 5, 6], "integer")');
      },
      { containWrites: true }
    );
    ce.popScope();
    expect(result.value.json).toEqual([
      'Error',
      ['ErrorCode', `'write-outside-run'`, `'array'`],
    ]);
    expect(executeEpsil(ce, 'L[1]').value.json).toBe(4);
  });
});

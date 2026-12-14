import {
  ComputeEngine,
  executeEpsil,
  executeEpsilAsync,
} from '../../src/epsil';
import { ERROR_EXPLANATIONS } from '../../src/epsil/error-explanations';
import {
  assertStoreContained,
  enterContainedRun,
} from '../../src/compute-engine/contained-writes';

// `ExecuteEpsilOptions.containWrites` (CE-2488): a run in a scope that the
// host pushed reads the scopes around it and does not write them.

/** Run `root` in the global scope, then `program` contained in a pushed
 * scope; return the value of the program and the value of `read` in the
 * global scope after the pop. */
function contained(
  root: string,
  program: string,
  read: string
): { value: unknown; after: unknown; codes: unknown[] } {
  const ce = new ComputeEngine();
  executeEpsil(ce, root);
  ce.pushScope();
  const result = executeEpsil(ce, program, { containWrites: true });
  ce.popScope();
  return {
    value: result.value.json,
    after: executeEpsil(ce, read).value.json,
    codes: result.diagnostics.map((d) => d.message[3]),
  };
}

const refused = (name: string) => [
  'Error',
  ['ErrorCode', `'write-outside-run'`, `'${name}'`],
];

describe('CONTAINED RUN — writes outside the run are refused', () => {
  test('a definition built at run time does not write the root', () => {
    const r = contained(
      'let draw = 1',
      String.raw`Evaluate(Parse(#"\mathrm{draw} := 43"#))`,
      'draw'
    );
    expect(r.value).toEqual(refused('draw'));
    expect(r.after).toBe(1);
  });

  test('an element write of a root list', () => {
    const r = contained('let L = [1, 2, 3]', 'L[1] = 9', 'L');
    expect(r.value).toEqual(refused('L'));
    expect(r.after).toEqual(['List', 1, 2, 3]);
  });

  test('an entry write of a root dictionary', () => {
    const r = contained('let D = {"a" -> 1}', 'D["a"] = 7', 'D["a"]');
    expect(r.value).toEqual(refused('D'));
    expect(r.after).toBe(1);
  });

  test.each([['x = 5'], ['x += 5'], ['Evaluate(Parse("x := 3"))']])(
    '%s',
    (program) => {
      const r = contained('let x = 1', program, 'x');
      expect(r.value).toEqual(refused('x'));
      expect(r.after).toBe(1);
    }
  );

  test('a function of the run that writes the root', () => {
    const r = contained('let x = 1', 'function f() scope { x = 9 }\nf()', 'x');
    expect(r.value).toEqual(refused('x'));
    expect(r.after).toBe(1);
  });

  test('a function of the root that writes the root', () => {
    const r = contained('let x = 1\nfunction h() scope { x = 4 }', 'h()', 'x');
    expect(r.value).toEqual(refused('x'));
    expect(r.after).toBe(1);
  });

  test('a refused statement that is not the last one is a diagnostic', () => {
    const r = contained('let x = 1', 'x = 2\nlet z = 5\nz', 'x');
    expect(r.value).toBe(5);
    expect(r.codes).toEqual(['write-outside-run']);
    expect(r.after).toBe(1);
  });

  test('a store into an array of the root', () => {
    const r = contained(
      'let A = arrayFrom([1, 2, 3], "integer")',
      'A[1] = 9',
      'A[1]'
    );
    expect(r.value).toEqual(refused('array'));
    expect(r.after).toBe(1);
  });

  test('a swap with an array of the root', () => {
    const r = contained(
      'let A = arrayFrom([1, 2, 3], "integer")',
      'let B = arrayFrom([4, 5, 6], "integer")\nswap(A, B)',
      'A[1]'
    );
    expect(r.value).toEqual(refused('array'));
    expect(r.after).toBe(1);
  });

  test('a store into a field of an object of the root', () => {
    const r = contained(
      'type Acc = object{b: real}\nlet acc = Acc(b: 1)',
      'acc.b = 5',
      'acc.b'
    );
    expect(r.value).toEqual(refused('object'));
    expect(r.after).toBe(1);
  });

  test('a conformance whose edge a record of the root would hold', () => {
    // The run owns neither `Pt` nor `Q`, both of the root (SR4 lets a
    // program conform them, but the edge is written outside the run).
    expect(
      contained(
        'protocol Q { function q(self: Self) -> real }\ntype Pt = tuple<x: real>',
        'type Pt is Q { function q(self: Pt) -> real { self.x } }\n1',
        'Pt(2)'
      ).codes
    ).toEqual(['write-outside-run']);
  });

  test('a conformance that the list of a protocol of the root would hold', () => {
    // `string` is a library type: the edge goes on the own list of `Q`.
    const ce = new ComputeEngine();
    executeEpsil(ce, 'protocol Q { function q(self: Self) -> real }');
    ce.pushScope();
    const result = executeEpsil(
      ce,
      'type string is Q { function q(self: string) -> real { 1 } }\n1',
      { containWrites: true }
    );
    ce.popScope();
    expect(result.diagnostics.map((d) => d.message[3])).toEqual([
      'write-outside-run',
    ]);
    // The root is unchanged: `string` does not conform to `Q`.
    expect(executeEpsil(ce, 'q("a")').value.operator).toBe('Error');
  });

  test('the asynchronous route', async () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let x = 1');
    ce.pushScope();
    const r = await executeEpsilAsync(ce, 'x = 7', { containWrites: true });
    ce.popScope();
    expect(r.value.json).toEqual(refused('x'));
    expect(executeEpsil(ce, 'x').value.json).toBe(1);
  });

  test('the error code has an explanation', () => {
    expect(ERROR_EXPLANATIONS['write-outside-run']).toBeDefined();
  });

  test('a closure of the root does not change the local it keeps', () => {
    const r = contained(
      'function counter() { let count = 0; () => do { count = count + 1; count } }\nlet c = counter()',
      'c()',
      'c()'
    );
    expect(r.value).toEqual(refused('count'));
    expect(r.after).toBe(1);
  });

  test('a constant of the library is a constant-assignment', () => {
    expect(contained('let x = 1', 'Pi = 3', 'x').value).toEqual([
      'Error',
      ['ErrorCode', `'constant-assignment'`, `'Pi'`],
    ]);
  });

  test('a run in a run does not store into a value of the outer run', () => {
    const ce = new ComputeEngine();
    const scope = ce.context.lexicalScope;
    const endOuter = enterContainedRun(ce, scope, 0);
    const endInner = enterContainedRun(ce, scope, 5);
    expect(() => assertStoreContained(ce, 3, 'array')).toThrow(
      /Cannot write `array`/
    );
    endInner();
    expect(() => assertStoreContained(ce, 3, 'array')).not.toThrow();
    endOuter();
  });

  test('two runs that end in the order they started', () => {
    const ce = new ComputeEngine();
    const scope = ce.context.lexicalScope;
    const endFirst = enterContainedRun(ce, scope, 5);
    const endSecond = enterContainedRun(ce, scope, 5);
    endFirst();
    expect(() => assertStoreContained(ce, 3, 'object')).toThrow();
    endSecond();
    expect(() => assertStoreContained(ce, 3, 'object')).not.toThrow();
  });
});

describe('CONTAINED RUN — what the run may do', () => {
  test('declare a type, a protocol and a conformance of its scope', () => {
    // A record of the scope of the run is read by no other scope
    // (CE-2178.2, section 4.1).
    const { value, after } = contained(
      'protocol Q { function q(self: Self) -> real }\ntype Pt = tuple<x: real>',
      [
        'type Pt = tuple<x: real, y: real>',
        'protocol R { function r(self: Self) -> real }',
        'type Pt is R { function r(self: Pt) -> real { self.y } }',
        'type Pt is Q { function q(self: Pt) -> real { self.x } }',
        'r(Pt(1, 2)) + q(Pt(3, 4))',
      ].join('\n'),
      'Pt(5)'
    );
    expect(value).toBe(5);
    // The root keeps its own `Pt`.
    expect(after).toEqual(['Pt', 5]);
  });

  test('conform a type of the root to a protocol of the run', () => {
    // The edge is held by the run's protocol (SR4, `conformanceHolders()`).
    const { value } = contained(
      'type Pt = tuple<x: real>',
      [
        'protocol R { function r(self: Self) -> real }',
        'type string is R { function r(self: string) -> real { 2 } }',
        'type Pt is R { function r(self: Pt) -> real { self.x } }',
        'r("a") + r(Pt(3))',
      ].join('\n'),
      'Pt(1)'
    );
    expect(value).toBe(5);
  });

  test('a contained run that declares a type, while other work runs', async () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let reached!: () => void;
    const paused = new Promise<void>((resolve) => (reached = resolve));
    const run = executeEpsilAsync(
      ce,
      'type Pt = tuple<x: real>\nconst p = Pt(1)\np.x',
      {
        containWrites: true,
        debug: {
          beforeStatement: (s) => {
            if (s.sourceContent?.slice(s.range[0], s.range[1]) !== 'p.x')
              return;
            reached();
            return gate;
          },
        },
      }
    );
    await paused;
    // The seals are off while the run waits: the other work declares in
    // the scope of the run's parent, and is not refused.
    ce.popScope();
    const outside = executeEpsil(ce, 'type Pt = tuple<a: string>\nPt("s").a');
    expect(outside.diagnostics).toEqual([]);
    expect(outside.value.json).toEqual("'s'");
    release();
    const result = await run;
    expect(result.diagnostics).toEqual([]);
    expect(result.value.json).toBe(1);
  });

  test('read the root', () => {
    expect(contained('let x = 1', 'let y = x + 1\ny = y * 10\ny', 'x')).toEqual(
      { value: 20, after: 1, codes: [] }
    );
    expect(
      contained('let x = 1', 'function g(a) { a + x }\ng(2)', 'x').value
    ).toBe(3);
  });

  test('declare a name that shadows a root name, and write it', () => {
    const r = contained('let x = 1', 'let x = 7\nx = 8\nx', 'x');
    expect(r.value).toBe(8);
    expect(r.after).toBe(1);
  });

  test('call a root function that writes its own locals', () => {
    expect(
      contained('function k() { let t = 1; t = t + 5; t }', 'k()', '1').value
    ).toBe(6);
    expect(
      contained(
        'function outer(n) { function sq(x) { x * x }; sq(n) }',
        'outer(3)',
        '1'
      ).value
    ).toBe(9);
    expect(
      contained(
        'function outer2(n) { let f = (x) => x + 1; f = (x) => x + 2; f(n) }',
        'outer2(3)',
        '1'
      ).value
    ).toBe(5);
  });

  test('a loop over a local', () => {
    expect(
      contained('let x = 1', 'let s = 0\nfor i in 1..3 { s = s + i }\ns', 'x')
        .value
    ).toBe(6);
  });

  test('store into an array and an object that the run makes', () => {
    expect(
      contained(
        'let x = 1',
        'let B = arrayFrom([1, 2, 3], "integer")\nB[1] = 9\nB[1]',
        'x'
      ).value
    ).toBe(9);
    expect(
      contained(
        'type Acc = object{b: real}',
        'let a = Acc(b: 1)\na.b = 5\na.b',
        '1'
      ).value
    ).toBe(5);
  });

  test('the seals end with the run', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let x = 1');
    ce.pushScope();
    executeEpsil(ce, 'x = 2', { containWrites: true });
    expect(executeEpsil(ce, 'x = 3\nx').value.json).toBe(3);
    ce.popScope();
  });

  test('a run with no pushed scope writes the global scope', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let x = 1');
    const r = executeEpsil(ce, 'x = 3\nx', { containWrites: true });
    expect(r.value.json).toBe(3);
  });

  test('the option requires the interpret mode', () => {
    expect(() =>
      executeEpsil(new ComputeEngine(), '1', {
        containWrites: true,
        mode: 'compile',
      })
    ).toThrow(/containWrites/);
  });
});

import { ComputeEngine } from '../../src/compute-engine';
import type { MathJsonExpression } from '../../src/math-json/types';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';

//
// The Epsil `print` and `input` commands — lowercase library aliases that
// canonicalize to the `Print`/`Input` operators. Lowercase is the Epsil
// convention for commands; because the aliases are ordinary library
// definitions (not keywords), a user declaration of `print` shadows them by
// scope like any other name.
//
// `input` with the DEFAULT console handler is tested through the browser
// `prompt()` path only: its Node path does a BLOCKING synchronous stdin read,
// which would deadlock a jest worker. See
// test/compute-engine/print-input.test.ts for the mechanics. The last block
// replaces and denies the handler through the engine's capability registry
// (`ce.effects`), which needs no global patching.
//

function run(source: string): ReturnType<typeof executeEpsil> {
  const ce = new ComputeEngine();
  const parseLatex = (latex: string): MathJsonExpression =>
    ce.parse(latex).json;
  return executeEpsil(ce, source, { parseLatex });
}

describe('EPSIL print', () => {
  let logged: string[];
  let spy: jest.SpyInstance;
  beforeEach(() => {
    logged = [];
    spy = jest
      .spyOn(console, 'log')
      .mockImplementation((...args: unknown[]) => {
        logged.push(args.join(' '));
      });
  });
  afterEach(() => spy.mockRestore());

  test('CE-2772: print follows the engine imaginary unit and local names', () => {
    const ce = new ComputeEngine({ latexOptions: { imaginaryUnit: 'j' } });
    const source = 'let i = 4\nprint(3 + 2*j, sqrt(-1), i)';
    const { diagnostics } = executeEpsil(ce, source, {
      parseLatex: (latex) => ce.parse(latex).json,
    });
    expect(diagnostics).toEqual([]);
    expect(logged).toEqual(['(3 + 2j) j 4']);
  });

  test('prints evaluated operands, strings unquoted', () => {
    const { diagnostics } = run('let x = 6\nprint("x is", x * 7)');
    expect(diagnostics).toEqual([]);
    expect(logged).toEqual(['x is 42']);
  });

  test('prints a boolean and an absence marker as the Epsil words, not as strings (CE-2072)', () => {
    const { diagnostics } = run(
      [
        'print("legal?", 1 < 2)',
        'print("legal?", 2 < 1)',
        'print("state:", missing)',
        'print("value:", nothing)',
        'print([true, nothing], (1, false), "True")',
        'print(map(u => u > 2, [1, 5]))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(logged).toEqual([
      'legal? true',
      'legal? false',
      'state: missing',
      'value: nothing',
      '[true,nothing] (1, false) True',
      '[false,true]',
    ]);
  });

  test('CE-3100: prints a name with no value without quotes, also in a collection', () => {
    const { diagnostics } = run(
      [
        'print(zz, zz + 1, [zz])',
        'print({a: zz}, ["s", zz], x_1, sin(ab))',
        'print(head(zz))',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(logged).toEqual([
      'zz zz + 1 [zz]',
      '{"a" -> zz} ["s",zz] x_1 sin(ab)',
      'Symbol',
    ]);
  });

  test('CE-3100: a string built from a name or a boolean holds no quotes', () => {
    const { diagnostics } = run(
      [
        'let t = 1 > 0',
        'print(length(String(mass)), String(mass) == "mass")',
        'print(length(String(t)), "v: {mass} {t} {nothing}" == "v: mass true nothing")',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(logged).toEqual(['4 true', '4 true']);
  });

  test('CE-3356: prints the elements of a map whose function writes a variable', () => {
    const { diagnostics } = run(`let c = 0
function bump(x: integer) scope -> integer { c = c + x; c }
print(map(bump, [1, 6, 12]))`);
    expect(diagnostics).toEqual([]);
    expect(logged).toEqual(['[1,7,19]']);
  });

  test('CE-3471: prints the elements of a repeated map', () => {
    const { diagnostics } = run('print(repeat(map(x => x + 1, [1, 6]), 2))');
    expect(diagnostics).toEqual([]);
    expect(logged).toEqual(['[[2,7],[2,7]]']);
  });

  test('CE-3471: the effects of a repeated map happen once for each copy', () => {
    const { diagnostics } = run(`let c = 0
function bump(x: integer) scope -> integer { c = c + x; c }
print(repeat(map(bump, [1, 6]), 2))
print(c)`);
    expect(diagnostics).toEqual([]);
    // The list literal `[map(bump, [1, 6]), map(bump, [1, 6])]` gives the same.
    expect(logged).toEqual(['[[1,7],[8,14]]', '14']);
  });

  test.each([
    ['print(insert([[1],[2]], 2, reverse(1..3)))', ['[[1],[3,2,1],[2]]']],
    [
      'print(replaceAt([[1],[2]], 2, map(x => x + 1, 1..12)))',
      ['[[1],[2,3,4,5,6,7,8,9,10,11,12,13]]'],
    ],
    [
      'let xs = [[1],[2]]\nprint(append(xs, reverse(1..3)))',
      ['[[1],[2],[3,2,1]]'],
    ],
    [
      'print(replaceAt({a: 1}, "b", reverse(1..3)))',
      ['{"a" -> 1, "b" -> [3,2,1]}'],
    ],
    [
      `let n = 0
function t(k) scope { n = n + 1; n }
print(insert([[0]], 1, map(t, [1, 2])))
print(n)`,
      ['[[1,2],[0]]', '2'],
    ],
    [
      `let n = 0
function t(k) scope { n = n + 1; n }
let xs = [[0]]
print(append(xs, map(t, [1, 2])))
print(replaceAt({a: 1}, "b", map(t, [1, 2])))
print(n)`,
      ['[[0],[1,2]]', '{"a" -> 1, "b" -> [3,4]}', '4'],
    ],
  ])(
    'CE-4547: prints the elements of a stored view: %s',
    (source, expected) => {
      const { diagnostics } = run(source);
      expect(diagnostics).toEqual([]);
      expect(logged).toEqual(expected);
    }
  );

  test('CE-3356: the effects of a printed collection happen once, in order', () => {
    const { diagnostics } = run(`let c = 0
function bump(x: integer) scope -> integer { c = c + x; c }
print(map(bump, [1, 6]), [bump(k) for k in [1, 6]])
print(c)
print(filter([1, 6], k => bump(k) > 15), c)
print(c)`);
    expect(diagnostics).toEqual([]);
    // The operand `c` is evaluated before the elements are computed.
    expect(logged).toEqual(['[1,7] [8,14]', '14', '[6] 14', '21']);
  });

  test.each([
    ['zip([1, 2], map(bump, [1, 6, 12]))', '[(1, 1),(2, 7)]', '7'],
    ['zip([1, 2], map(bump, 1..oo))', '[(1, 1),(2, 3)]', '3'],
    ['slice(map(bump, [1, 6, 12]), 1, 2)', '[1,7]', '7'],
    ['slice(map(bump, 1..oo), 1, 3)', '[1,3,6]', '6'],
    ['slice(map(bump, 1..oo), 1..3)', '[1,3,6]', '6'],
    ['slice(map(bump, 1..5), -2, -1)', '[4,9]', '9'],
    ['slice(map(bump, 1..5), 2, -1)', '[2,5,9,14]', '14'],
    ['rotateLeft(map(bump, [1, 6, 12]))', '[6,18,19]', '19'],
    ['rotateRight(map(bump, [1, 6, 12]))', '[12,13,19]', '19'],
    ['differences(map(bump, [1, 6, 12]))', '[6,12]', '19'],
    ['map(bump, rotateLeft([1, 6, 12]))', '[6,18,19]', '19'],
    ['map(p => bump(p[1]), zip([1, 6], [2, 3]))', '[1,7]', '7'],
  ])('CE-3356: print(%s)', (source, text, count) => {
    const { diagnostics } = run(`let c = 0
function bump(x: integer) scope -> integer { c = c + x; c }
print(${source})
print(c)`);
    expect(diagnostics).toEqual([]);
    expect(logged).toEqual([text, count]);
  });

  test('CE-3356: a function that prints writes its lines first', () => {
    const { diagnostics } = run(`function shout(x) { print(x); x }
print(map(shout, 1..3))`);
    expect(diagnostics).toEqual([]);
    expect(logged).toEqual(['1', '2', '3', '[1,2,3]']);
  });

  test('CE-3356: a collection with an effect and no last element is not computed', () => {
    const { diagnostics } = run(`let c = 0
function bump(x: integer) scope -> integer { c = c + x; c }
print(map(bump, 1..oo))
print(c)`);
    expect(diagnostics).toEqual([]);
    expect(logged).toEqual(['Map(bump, 1..oo)', '0']);
  });

  test('CE-3356: the asynchronous route', async () => {
    const { diagnostics } = await executeEpsilAsync(
      new ComputeEngine(),
      `let c = 0
function bump(x: integer) scope -> integer { c = c + x; c }
print(map(bump, [1, 6, 12]))
print(c)`
    );
    expect(diagnostics).toEqual([]);
    expect(logged).toEqual(['[1,7,19]', '19']);
  });

  test('the capitalized operator spelling works too', () => {
    const { diagnostics } = run('Print("caps")');
    expect(diagnostics).toEqual([]);
    expect(logged).toEqual(['caps']);
  });

  test('prints from inside a function body at call time', () => {
    const { value, diagnostics } = run(
      'f(x) = do { print("got", x); x + 1 }\nf(9)'
    );
    expect(diagnostics).toEqual([]);
    expect(logged).toEqual(['got 9']);
    expect(value.re).toBe(10);
  });

  test('a user definition of print shadows the command', () => {
    const { value, diagnostics } = run('print(x) = x^2\nprint(3)');
    expect(diagnostics).toEqual([]);
    expect(logged).toEqual([]);
    expect(value.re).toBe(9);
  });
});

describe('EPSIL input', () => {
  const proc = globalThis.process as unknown as Record<string, unknown>;
  let savedGetBuiltin: unknown;
  beforeEach(() => {
    savedGetBuiltin = proc.getBuiltinModule;
    delete proc.getBuiltinModule;
  });
  afterEach(() => {
    if (savedGetBuiltin !== undefined) proc.getBuiltinModule = savedGetBuiltin;
    delete (globalThis as Record<string, unknown>).prompt;
  });

  test('reads a line and uses it as a string value', () => {
    (globalThis as Record<string, unknown>).prompt = () => 'Arno';
    const { value, diagnostics } = run('let name = input("Who? ")\nname');
    expect(diagnostics).toEqual([]);
    expect(value.string).toBe('Arno');
  });

  test('canceled input evaluates to Nothing', () => {
    (globalThis as Record<string, unknown>).prompt = () => null;
    const { value, diagnostics } = run('input()');
    expect(diagnostics).toEqual([]);
    expect(value.symbol).toBe('Nothing');
  });
});

describe('EPSIL print/input and the host capability registry', () => {
  function runWith(
    ce: ComputeEngine,
    source: string
  ): ReturnType<typeof executeEpsil> {
    const parseLatex = (latex: string): MathJsonExpression =>
      ce.parse(latex).json;
    return executeEpsil(ce, source, { parseLatex });
  }

  test('a host-supplied console handler receives print and answers input', () => {
    const ce = new ComputeEngine();
    const lines: string[] = [];
    ce.effects = {
      console: {
        log: (line) => {
          lines.push(line);
        },
        readLine: () => 'Arno',
      },
    };
    const result = runWith(
      ce,
      'let name = input("who? ")\nfor k in 1..3 { print("hi", name, k) }\n0'
    );
    expect(result.diagnostics).toEqual([]);
    expect(lines).toEqual(['hi Arno 1', 'hi Arno 2', 'hi Arno 3']);
  });

  test('a denied console is a `capability-denied` runtime error, and the program continues', () => {
    const ce = new ComputeEngine();
    ce.effects = { console: null };
    const result = runWith(ce, 'print("a")\n1 + 1');
    expect(result.value?.re).toBe(2);
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0].severity).toBe('error');
    expect(result.diagnostics[0].message).toEqual(
      expect.arrayContaining(['runtime-error', 'capability-denied'])
    );
  });
});

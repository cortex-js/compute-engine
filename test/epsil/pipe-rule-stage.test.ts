import { compile } from '../../src/compile';
import { ComputeEngine } from '../../src/compute-engine';
import { epsilCompletions } from '../../src/epsil/completion';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';
import { epsilHover } from '../../src/epsil/hover';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { epsilSignatureHelp } from '../../src/epsil/signature-help';
import { serializeEpsil } from '../../src/epsil/serialize-epsil';

const setup = 'let x = 5\nlet r = Rule(x, 3)\n';
const parts = 'let k = [h^2, 3h]\n';

async function check(source: string, expected: string): Promise<void> {
  for (const run of [executeEpsil, executeEpsilAsync]) {
    const result = await run(new ComputeEngine(), source);
    expect(result.diagnostics).toEqual([]);
    expect(result.value.toString()).toBe(expected);
  }
}

describe('Rule stages', () => {
  test.each([
    ['x^2 + 2x + 1 |> x -> 1', '4'],
    ['a*x + b |> [a -> 2, b -> 3] |> expand', '2x + 3'],
    [
      'let sines = sin(1) + sin(2) + sin(3)\nsines |> Rule(sin(_x), 0, x => x > 1)',
      'sin(1)',
    ],
    [
      'let trig = sin(t)^2 + cos(t)^2\nlet identities = [Rule(sin(_x)^2, 1 - cos(_x)^2)]\ntrig |> identities |> simplify',
      '1',
    ],
    ['let expr = x^2\n(expr) |> (x -> 3)', '9'],
    ['x |> x -> 3', '3'],
    ['x |> x -> 1 |> sqrt', '1'],
    [parts + '(k[2] |> identity) |> h -> 2', '6'],
    [parts + 'k[2] |> h -> 2', '3h'],
    [parts + 'Evaluate(k[2]) |> h -> 2', '6'],
    [setup + 'x^2 + 1 |> x -> 3', '10'],
    [setup + '(x^2 + 1) |> (r)', '10'],
    [setup + 'Evaluate(x^2 + 1) |> r', '26'],
    [setup + 'Hold(x^2) |> r', 'Hold(3^2)'],
    [setup + 'let p = Hold(x^2)\nReleaseHold(p) |> r', '9'],
    [setup + 'x |> r', '5'],
    [setup + 'function f() { y |> y -> x^2 + 1 |> r }\nf()', '26'],
    [
      setup +
        'function f() { x^2 + 1 |> chooseStage() }\nfunction chooseStage() -> expression<Rule> { r }\nf()',
      '10',
    ],
    ['[] |> Rule(x, 1)', '[]'],
    ['let xs=[1,2,3]\nxs = [x,2,3]\nxs |> x -> x^2', '[x^2,2,3]'],
    [setup + 'replaceAll(x, r)', '5'],
    [setup + 'replaceAll(x+0, r)', '3'],
    [setup + '(x+0) |> r', '3'],
    [setup + 'replaceAll(ReleaseHold(Hold(x)), r)', '3'],
    [setup + 'function f() { x^2 + y |> [r, y -> 1] }\nf()', '10'],
    [
      'function f(x: integer, r: expression<Rule>) { x^2 + 1 |> r }\nf(5, Rule(x, 3))',
      '10',
    ],
    ['function f(x: integer) { x^2 + 1 |> x -> 3 }\nf(5)', '10'],
    ['function f(e) { e |> x -> 3 }\nf(x^2)', '9'],
    ['[x,y] |> [x -> y, y -> 2]', '[y,2]'],
    ['[x,y] |> x -> y |> y -> 2', '[2,2]'],
    ['x |> [x -> 1, x -> 2]', '1'],
    ['let rs: list<expression<Rule>> = []\nx |> rs', 'x'],
    ['let rs = [Rule(evaluate(s), 1) for s in [x,y]]\nx+y |> rs', '2'],
    ['sin(3) |> sin(_x) -> _x', '3'],
    ['[1,2] |> Rule(_, 3)', '3'],
    ['function Rule(a,b) { a+b }\n1 |> Rule(3)', '4'],
    ['function Rule(a,b) { a+b }\nx |> x -> 3', '3'],
    ['[1,2,3] |> take(_,2)', '[1,2]'],
    ['function f(s) { [1,2,3] |> s }\nf(x => x > 1)', '[2,3]'],
    ['function f(s) { [1,2,3] |> s }\nf(isPrime)', '[2,3]'],
    ['let r = Rule(x,2)\nfunction f(s) { x |> s }\nf([r])', '2'],
    [
      'let x=5\nfunction chooseStage() { Rule(x,3) }\nx^2+1 |> chooseStage()',
      '10',
    ],
    ['let x=5\nlet r=Rule(x,3)\nfunction f() { x^2+1 |> r }\nf()', '10'],
    ['let x=5\nlet rs=set(Rule(x,3))\nx^2 |> rs', '9'],
    [
      'let x=5\nlet s: expression<Rule> | function = Rule(x,3)\nx^2+1 |> s',
      '26',
    ],
    ['let pair = "a" -> 2\npair', '("a", 2)'],
    [setup + 'function f(s) { x^2 + 1 |> s }\nf(r)', '26'],
    [
      setup +
        'function f(s: expression<Rule> | function) { x^2 + 1 |> s }\nf(r)',
      '26',
    ],
    [
      setup +
        'function chooseStage() -> expression<Rule> | function { r }\nx^2 + 1 |> chooseStage()',
      '26',
    ],
    [
      setup +
        'function chooseStage() -> expression<Rule> { r }\nx^2 + 1 |> chooseStage()',
      '10',
    ],
  ])('%s', check);

  test.each([
    ['', 'x^2 + 2x + 1 |> x -> 1', 'replaceAll(x^2 + 2x + 1, Rule(x,1))'],
    [
      'let expr = x^2\n',
      'expr |> x -> 3',
      'replaceAll(Evaluate(expr), Rule(x,3))',
    ],
    [setup, 'x^2 + 1 |> r', 'replaceAll(x^2 + 1, r)'],
    [
      'let sines = sin(1) + sin(2) + sin(3)\n',
      'sines |> Rule(sin(_x), 0, x => x > 1)',
      'replaceAll(Evaluate(sines), Rule(sin(_x), 0, x => x > 1))',
    ],
    [
      '',
      '[x,y] |> x -> y |> y -> 2',
      'replaceAll(Evaluate(replaceAll([x,y], Rule(x,y))), Rule(y,2))',
    ],
  ])(
    '%s%s agrees with %s before and after formatting',
    (prefix, pipe, explicit) => {
      const run = (src: string) => {
        const result = executeEpsil(new ComputeEngine(), prefix + src);
        expect(result.diagnostics).toEqual([]);
        return result.value.json;
      };
      const expected = run(explicit);
      expect(run(pipe)).toEqual(expected);
      expect(run(serializeEpsil(parseEpsil(pipe)[0]))).toEqual(expected);
    }
  );

  test.each([
    ['Rule(x, 3)', '(5, 10)'],
    ['(u => u + 1)', '(x + 3, 10)'],
  ])('evaluate the input exactly once before %s', async (stage, expected) => {
    await check(
      `let a = 0
      function tick() scope { a = a + 1; 2 }
      function chooseStage() scope -> expression<Rule> | function {
        a = a * 10
        ${stage}
      }
      let z = tick() + x |> chooseStage()
      (z, a)`,
      expected
    );
  });

  test.each([
    ['expression<Rule>', ['stage', 'input']],
    ['expression<Rule> | function', ['input', 'stage']],
  ] as const)('async-only producer returning %s', async (type, order) => {
    const ce = new ComputeEngine();
    const calls: string[] = [];
    ce.declare('Tick', {
      signature: '() -> number',
      evaluateAsync: async () => {
        calls.push('input');
        return ce.number(2);
      },
    });
    ce.declare('Stage', {
      signature: `() -> ${type}`,
      evaluateAsync: async () => {
        calls.push('stage');
        return ce.box(['Rule', 'x', 3]).evaluate();
      },
    });
    const expr = ce.box(['Pipe', ['Add', ['Tick'], 'x'], ['Stage']]);
    expect(calls).toEqual([]);
    expect((await expr.evaluateAsync()).json).toBe(5);
    expect(calls).toEqual(order);
  });

  test('opaque rules keep the effects of explicit replacement', () => {
    const ce = new ComputeEngine();
    ce.declare('r', 'expression<Rule>');
    expect(ce.box(['Pipe', 'x', 'r']).effects).toBe('any');
    ce.declare('s', 'expression<Rule> | function');
    expect(ce.box(['Pipe', 'x', 's']).effects).toBe('any');
    expect(() =>
      compile(ce.box(['Pipe', 'x', 's']), { fallback: false })
    ).toThrow();
    const literal = ce.box(['Pipe', 'x', ['Rule', 'x', 3]]);
    expect(literal.evaluate().json).toBe(3);
    expect(ce.parse('x^2 |> r').operator).toBe('ReplaceAll');
    expect(() => compile(literal, { fallback: false })).toThrow(/ReplaceAll/);
  });

  test('a literal binding supports the same warning as a literal topic', () => {
    const src = 'let xs = [1,2,3]\nxs |> x -> x^2';
    const { diagnostics, value } = executeEpsil(new ComputeEngine(), src);
    expect(diagnostics.map((d) => d.message[0])).toEqual([
      'unmatched-pipe-rule',
    ]);
    expect(diagnostics[0].fixits).toEqual([
      [src.indexOf('->'), src.indexOf('->') + 2, '=>'],
    ]);
    expect(value.toString()).toBe('[1,2,3]');
  });

  // The list is not a list of rules, so it is read as a function. Known limitation: a
  // rule is a value, and its names (`t`) are not counted as names of the function, so
  // this is a function of `identities`, and not the error of two names.
  test('a rule list cannot contain another rule list', () => {
    const src = 'let identities = [Rule(x,3)]\nx |> [identities, t -> 0]';
    expect(executeEpsil(new ComputeEngine(), src).value.toString()).toBe(
      '[x,Rule(t, 0)]'
    );
  });

  test('stored pairs require explicit conversion', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      'let p = "x" -> 1\nx |> p'
    );
    expect(result.value.operator).toBe('Error');
  });

  test('indexing still binds tighter than a range', () => {
    const [ast, diagnostics] = parseEpsil('1..xs[i]');
    expect(diagnostics).toEqual([]);
    expect(serializeEpsil(ast)).toBe('1 .. xs[i]');
  });

  test.each([
    'xs |> (x,y) -> x+y',
    'xs |> (x: integer) -> x',
    'xs |> (x -> 1, y -> 2)',
    'xs |> (x -> x^2) + 1',
    'let r = x -> 1',
  ])('preserve the wrong-arrow error in %s', (src) => {
    expect(parseEpsil(src)[1].map((d) => d.message)).toEqual([
      ['mapsto-arrow-expected'],
    ]);
  });

  test.each([
    'x^2 |> (x -> 3)',
    'x+y |> [x -> 1, (y -> 2)]',
    'x |> x -> y |> y -> 2',
  ])('format and parse %s', (src) => {
    const formatted = serializeEpsil(parseEpsil(src)[0]);
    expect(formatted).toContain(' -> ');
    expect(serializeEpsil(parseEpsil(formatted)[0])).toBe(formatted);
    const run = (text: string) =>
      executeEpsil(new ComputeEngine(), text).value.json;
    expect(run(formatted)).toEqual(run(src));
  });

  test('completion keeps both constructor slots and hover identifies the rule', () => {
    const ce = new ComputeEngine();
    const src = 'x |> Ru';
    const item = epsilCompletions(ce, src, src.length).items.find(
      (i) => i.label === 'Rule'
    );
    expect(item?.snippet).toBe('Rule(${1:match}, ${2:replace})${0}');
    expect(epsilHover(ce, 'x |> Rule(x, 3)', 6)?.detail).toContain(
      'expression<Rule>'
    );
    expect(epsilHover(ce, 'x |> x -> 3', 7)?.reference).toContain('#rule');
    expect(epsilHover(ce, '"key" -> 3', 6)).toBeNull();
    expect(epsilSignatureHelp(ce, 'x |> Rule(', 10)?.activeParameter).toBe(0);
    const stored = 'let r: expression<Rule> = Rule(x, 3)\nx |> r';
    expect(
      epsilCompletions(ce, stored, stored.length).items.find(
        (i) => i.label === 'r'
      )?.fit
    ).toBe('match');
  });
});

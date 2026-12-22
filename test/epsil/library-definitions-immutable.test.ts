import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { compileEpsil } from '../../src/epsil/compile-program';
import { epsilCompletions } from '../../src/epsil/completion';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { epsilHover } from '../../src/epsil/hover';
import { epsilSignatureHelp } from '../../src/epsil/signature-help';

// The standard-library definitions are immutable for a program. A program can
// bind the name of a library function; the operator notation, a qualified name
// and the calls that the engine builds keep the library definition.

function run(source: string, ce = new ComputeEngine()): string {
  const { value, diagnostics } = executeEpsil(ce, source);
  expect(diagnostics).toEqual([]);
  return value.toString();
}

const ADD = 'function Add(a, b) { a * b }\n';
const LIST = 'function List(x) { 42 }\n';

describe('a program that binds a library name', () => {
  test.each([
    ['the written name is the function of the program', 'Add(2, 3)', '6'],
    ['the notation', '2 + 3', '5'],
    ['a sum that starts with the name', 'Add(2, 3) + 1', '7'],
    ['a longer one', 'Add(2, 3) * 10 + (2 + 3)', '65'],
    ['a sum in an argument', 'Add(Add(2, 3) + 1, 2)', '14'],
    ['a pipe', '2 |> Add(_, 3)', '6'],
    ['the function as a value', 'reduce([2, 3, 4], Add, 1)', '24'],
    ['a qualified name', 'std::Add(2, 3)', '5'],
    ['a library function that adds', 'mean([1, 2, 3])', '2'],
    ['a sum', 'sum([1, 2, 3])', '6'],
    ['a derivative', 'D(x^2 + x, x)', '2x + 1'],
    ['a derivative through the function', 'D(Add(x, x^2), x)', '3x^2'],
  ])('%s: %s', (_, source, value) => {
    expect(run(ADD + source)).toBe(value);
  });

  test.each([
    ['a list literal', '[3, 4]', '[3,4]'],
    ['the written name', 'List(1)', '42'],
    ['an element of a list', '[[3, 4], 5][1]', '[3,4]'],
    ['a library function that builds a list', 'sort([3, 1, 2])', '[1,2,3]'],
  ])('%s: %s', (_, source, value) => {
    expect(run(LIST + source)).toBe(value);
  });

  test('a lowercase spelling and LaTeX read the library', () => {
    const ce = new ComputeEngine();
    const source = 'function Sin(x) { 5 }\n[Sin(0), sin(0), std::Sin(0)]';
    expect(run(source, ce)).toBe('[5,0,0]');
    expect(ce.parse('\\sin(0)').evaluate().json).toBe(0);
    expect(ce.parse('1+2').evaluate().json).toBe(3);
  });

  test('a local function, a parameter, a loop variable and a capture', () => {
    expect(
      run(
        'function f() {\n  function Add(a, b) { a * b }\n  [Add(2, 3), 2 + 3]\n}\nf()'
      )
    ).toBe('[6,5]');
    expect(run('function f(List) { [List, 1] }\nf(7)')).toBe('[7,1]');
    expect(run('function f(List) { List + 1 }\nf(List: 2)')).toBe('3');
    expect(run('match 5 { List => List + 1 }')).toBe('6');
  });

  test('a constant that a function binds', () => {
    expect(
      run('function f() { let Pi = 3; [Pi, pi, std::pi, arccos(-1)] }\nf()')
    ).toBe('[3,pi,pi,pi]');
    const { value } = executeEpsil(
      new ComputeEngine(),
      'function f(True) { [True, 1 == 1] }\nf(5)'
    );
    expect(value.toString()).toBe('[5,"True"]');
  });

  test('a construct of the language keeps its meaning', () => {
    expect(
      run(
        'function If(a, b, c) { 0 }\n[If(true, 1, 2), if true { 1 } else { 2 }]'
      )
    ).toBe('[0,1]');
  });

  test('a later program reads the function of an earlier one', () => {
    const ce = new ComputeEngine();
    run(ADD + '1', ce);
    expect(run('[Add(2, 3), 2 + 3]', ce)).toBe('[6,5]');
    expect(run('function Add(a, b) { a - b }\nAdd(2, 3)', ce)).toBe('-1');
  });
});

test.each(['interpret', 'compile'] as const)(
  'the values and the functions of the result have the written names (%s)',
  (mode) => {
    const source =
      'let List = 5\nList = List + 1\nfunction Add(a, b) { a * b }\nAdd(List, 2)';
    const result = executeEpsil(new ComputeEngine(), source, { mode });
    expect(result.value.json).toBe(12);
    expect(result.values.map((v) => [v.name, v.expression.json])).toEqual([
      ['List', 6],
    ]);
    expect(result.functions.map((f) => f.name)).toEqual(['Add']);
    expect(result.statements[0].names).toEqual(['List']);
  }
);

test('the compiled program calls the function of the program', () => {
  const source = ADD + 'Add(2, 3) * 10 + (2 + 3)';
  for (const structured of [true, false]) {
    const result = structured
      ? compileEpsil(source, { structured: true })
      : compileEpsil(source);
    if (result.kind !== 'compiled') throw Error(result.message);
    expect(result.program.link().run()).toBe(65);
  }
});

describe('the engine name of the binding is not shown', () => {
  const shown = (x: unknown) =>
    expect(JSON.stringify(x)).not.toContain('\u02B9');

  test.each([
    'function Add(a: real, b: real) { a }\nAdd("x", 2)',
    'function Add(a, b) { a }\nfunction Add(a, b) { b }',
    'let List = 5\nlet List = 6',
    'const Max = 2\nMax = 3',
    'function f(List: string) { List }\nf(List: 3)',
    'function Add(a, b) { a }\nAdd',
  ])('in the value and in the messages: %s', (source) => {
    const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
    shown([value.toString(), value.latex, diagnostics]);
    shown(checkEpsil(new ComputeEngine(), source).diagnostics);
  });

  test('in the editor, for a function of an earlier program', () => {
    const ce = new ComputeEngine();
    run('/// Mine.\nfunction Add(a: real, b: real) -> real { a * b }\n1', ce);
    const hover = epsilHover(ce, 'Add(1, 2)', 1);
    expect(hover).toMatchObject({ kind: 'function', description: ['Mine.'] });
    const help = epsilSignatureHelp(ce, 'Add(1, ', 7);
    expect(help?.signatures[0].label).toBe('Add(a: real, b: real) -> real');
    const items = epsilCompletions(ce, 'Ad', 2).items;
    expect(items.filter((i) => i.label === 'Add')).toHaveLength(1);
    shown([hover, help, items]);
  });
});

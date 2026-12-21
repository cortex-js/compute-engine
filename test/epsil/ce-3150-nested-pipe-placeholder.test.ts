import { ComputeEngine } from '../../src/compute-engine';
import { operand } from '../../src/math-json/utils';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3150: the placeholder `_` of a pipeline inside one function took the
// piped value of the function that called it. The closure
// `n => [2, 3] |> map(d => f(d), _)` holds the literal of `f`, and its stage
// is lifted to a literal whose parameter replaced every `_` of the stage,
// also the `_` of the pipeline inside `f`: the rename of `_` to `_1` and the
// substitution of the parameter entered the stage of the inner `Pipe`.
//

function run(source: string): { value: string; codes: string[] } {
  const r = executeEpsil(new ComputeEngine(), source);
  return {
    value: r.value.toString(),
    codes: r.diagnostics.map((d) => String(d.message[3] ?? d.message[0])),
  };
}

describe('the placeholder of a pipeline in a function that another pipeline calls', () => {
  test('the witness', () => {
    expect(
      run(
        [
          'let twice = m => [m, m] |> map(x => 2 * x, _)',
          'apply(f) = n => [2, 3] |> map(d => f(d), _)',
          'apply(twice)(0)',
        ].join('\n')
      )
    ).toEqual({ value: '[[4,4],[6,6]]', codes: [] });
  });

  test('the inner stage is a call of a library function', () => {
    expect(
      run(
        [
          'let g = m => [m, 1] |> sum(_)',
          'apply(f) = n => [10, 20] |> map(d => f(d), _)',
          'apply(g)(0)',
        ].join('\n')
      )
    ).toEqual({ value: '[11,21]', codes: [] });
  });

  test('the inner stage names its slot `_1`', () => {
    expect(
      run(
        [
          'let twice = m => [m, m] |> map(x => 2 * x, _1)',
          'apply(f) = n => [2, 3] |> map(d => f(d), _)',
          'apply(twice)(0)',
        ].join('\n')
      )
    ).toEqual({ value: '[[4,4],[6,6]]', codes: [] });
  });

  test('the outer stage names its slot `_1`', () => {
    expect(
      run(
        [
          'let twice = m => [m, m] |> map(x => 2 * x, _)',
          'apply(f) = n => [2, 3] |> map(d => f(d), _1)',
          'apply(twice)(0)',
        ].join('\n')
      )
    ).toEqual({ value: '[[4,4],[6,6]]', codes: [] });
  });
});

describe('the substitution of a parameter does not enter the stage of a pipe', () => {
  const ce = new ComputeEngine();

  // A lazy operand can still need substitution after its caller returns.
  // Hold would instead make every unescaped name literal.
  ce.declare('Deferred', { signature: '(any) -> any', lazy: true });

  test('a parameter `_1` and a held pipe whose stage reads `_1`', () => {
    expect(
      ce
        .box([
          'Apply',
          ['Function', ['Deferred', ['Pipe', 100, ['Add', '_1', 1]]], '_1'],
          5,
        ])
        .evaluate()
        .toString()
    ).toBe('Deferred(Pipe(100, _1 + 1))');
  });

  test('the piped value of the held pipe is the parameter', () => {
    expect(
      ce
        .box([
          'Apply',
          ['Function', ['Deferred', ['Pipe', '_1', ['Add', '_1', 1]]], '_1'],
          5,
        ])
        .evaluate()
        .toString()
    ).toBe('Deferred(Pipe(5, _1 + 1))');
  });

  test.each([
    ['a literal', ['Function', ['Add', 'x', '_1'], 'x']],
    [
      'a parenthesized literal',
      ['Delimiter', ['Function', ['Add', 'x', '_1'], 'x']],
    ],
  ])(
    'a stage that is %s is applied as it is: its `_1` is the parameter',
    (_name, stage) => {
      const body = ['Pipe', 5, stage];
      const direct = ce
        .box(['Apply', ['Function', body, '_1'], 10])
        .evaluate()
        .toString();
      const lazy = ce
        .box(['Apply', ['Function', ['Deferred', body], '_1'], 10])
        .evaluate();
      const held = ce.box(operand(lazy.json, 1)!).evaluate().toString();
      expect([direct, held]).toEqual(['15', '15']);
    }
  );

  // The same pipe without `Deferred` gives `_1 + 5` (CE-3277).
  test('a held stage that is a literal in explicit parentheses: its `_1` is the parameter', () => {
    const stage = ['Delimiter', ['Function', ['Add', 'x', '_1'], 'x'], "'()'"];
    const lazy = ce
      .box(['Apply', ['Function', ['Deferred', ['Pipe', 5, stage]], '_1'], 10])
      .evaluate();
    expect(ce.box(operand(lazy.json, 1)!).evaluate().toString()).toBe('15');
  });

  test('a user function named `Pipe` binds no slot', () => {
    const engine = new ComputeEngine();
    engine.declare('Deferred', { signature: '(any) -> any', lazy: true });
    engine.declare('Pipe', 'function');
    engine.assign(
      'Pipe',
      engine.box(['Function', ['Add', 'a', ['Multiply', 10, 'b']], 'a', 'b'])
    );
    expect(
      engine
        .box(['Apply', ['Function', ['Deferred', ['Pipe', 100, '_1']], '_1'], 5])
        .evaluate()
        .toString()
    ).toBe('Deferred(Pipe(100, 5))');
  });
});

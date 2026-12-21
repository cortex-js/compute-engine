import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// A piped value with no `_` takes the last slot that its type fits
// (`implicitTopicSlot`, `src/compute-engine/library/core.ts`). The rules of
// `ReplaceAll` and the parameters of `FindRoot` were typed `any`, so the
// piped expression fitted there, and `e |> replaceAll(r)` was
// `replaceAll(r, e)`, which stays unevaluated.
//

function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

describe('PIPE INTO REPLACEALL', () => {
  test.each([
    ['an expression', 'x^2 + x |> replaceAll(Rule(x, 3))', '12'],
    ['a name', 'qq |> replaceAll(Rule(qq, 3))', '3'],
    ['a list', '[x, x^2] |> replaceAll(Rule(x, 3))', '[3,9]'],
    ['a list of rules', 'x + y |> replaceAll([Rule(x, 3), Rule(y, 4)])', '7'],
    ['a rule in a variable', 'let r = Rule(x, 3)\nx^2 |> replaceAll(r)', '9'],
    ['a `to` rule', 'x^2 |> replaceAll(to(x, 3))', '9'],
  ])('%s is the target', (_name, source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a pipe slot supplies a value while a lambda names a parameter', () => {
    const setup = 'let e = x^2\n';
    expect(run(setup + 'e |> replaceAll(_1, Rule(x, 3))')).toBe('9');
    expect(run(setup + 'e |> (v => replaceAll(v, Rule(x, 3)))')).toBe('x^2');
  });

  test('a piped rule is the rule', () => {
    expect(run('Rule(x, 3) |> replaceAll(x^2)')).toBe('9');
    expect(run('[Rule(x, 3)] |> replaceAll(x^2)')).toBe('9');
  });

  test('either direct isSame slot takes the value, even for a qualified call', () => {
    const setup = 'let a = 1\n';
    expect(run(setup + 'a |> isSame(1, _)')).toBe('"True"');
    expect(run(setup + 'a |> std::isSame(1, _1)')).toBe('"True"');
    expect(run(setup + 'a |> (v => isSame(v, 1))')).toBe('"False"');
  });

  // The implicit argument is the value of the piped expression, as `_` is.
  test.each([
    ['let e = x^2', 'e', 'replaceAll', 'Rule(x, 3)', '9'],
    ['let x = 7', 'x^2', 'replaceAll', 'Rule(x, 3)', '49'],
    ['let k = [h^2, 3h]', 'k[2]', 'replaceAll', 'Rule(h, 2)', '6'],
    ['let g = t^3', 'D(evaluate(g), t)', 'replaceAll', 'Rule(t, 2)', '12'],
    ['let e = x^2', 'e', 'std::replaceAll', 'Rule(x, 3)', '9'],
    ['let a = 1', 'a', 'isSame', '1', '"True"'],
    ['let a = 1', 'a', 'std::isSame', '1', '"True"'],
  ])('%s; %s |> %s(%s) is the form with `_`', (decl, topic, f, arg, value) => {
    expect(run(`${decl}\n${topic} |> ${f}(_, ${arg})`)).toBe(value);
    expect(run(`${decl}\n${topic} |> ${f}(${arg})`)).toBe(value);
  });
});

describe('PIPE INTO FINDROOT', () => {
  test('the piped equation is the first argument', () => {
    const direct = run('findRoot(x^2 - 4, [(x, 1)])');
    expect(direct).toMatch(/^\{"parameters" -> \{"x" -> 2\.0/);
    expect(run('x^2 - 4 |> findRoot([(x, 1)])')).toBe(direct);
  });

  test('a piped system', () => {
    expect(run('[x + y == 3, x - y == 1] |> findRoot([(x, 1), (y, 1)])')).toBe(
      run('findRoot([x + y == 3, x - y == 1], [(x, 1), (y, 1)])')
    );
  });
});

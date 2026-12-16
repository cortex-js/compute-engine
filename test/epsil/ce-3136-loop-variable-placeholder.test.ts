import { ComputeEngine } from '../../src/compute-engine';
import { freeAnonymousSlots } from '../../src/compute-engine/boxed-expression/function-literal';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';

//
// CE-3136: the loop variable `_` of a comprehension or of a `for` loop is
// not a placeholder. It was read as a free `_`, so a function whose body
// held `[0 for _ in 1..2]` was typed as a function of one argument, and a
// call of it had the static type `(unknown) -> any`.
//

function run(source: string): { value: string; codes: string[] } {
  const r = executeEpsil(new ComputeEngine(), source);
  return {
    value: r.value.toString(),
    codes: r.diagnostics.map((d) => String(d.message[3] ?? d.message[0])),
  };
}

describe('a loop variable `_` in the body of a function', () => {
  test('the witness: a field filled by a comprehension', () => {
    expect(
      run(
        [
          'type Box = object{n: integer}',
          'function newBox() { Box(n: [0 for _ in 1..2][1]) }',
          'function f(x: Box) { x.n }',
          'let b = newBox()',
          'f(b)',
        ].join('\n')
      )
    ).toEqual({ value: '0', codes: [] });
  });

  test('a comprehension result assigned to a declared type', () => {
    expect(
      run('function h() { [0 for _ in 1..2] }\nlet b: list = h()\nb')
    ).toEqual({ value: '[0,0]', codes: [] });
  });

  test('the body and the condition read the loop variable', () => {
    expect(
      run(
        'function h() { [_ * 2 for _ in 1..3 if _ > 1] }\nlet b: list = h()\nb'
      )
    ).toEqual({ value: '[4,6]', codes: [] });
  });

  test('a `for` loop', () => {
    expect(
      run(
        'function h() { let s = 0; for _ in 1..3 { s += 1 }; s }\nlet b: integer = h()\nb'
      )
    ).toEqual({ value: '3', codes: [] });
  });
});

describe('a loop variable `_` inside a shorthand callback', () => {
  test('a free `_` next to a comprehension is the parameter', () => {
    expect(run('map(_ + length([0 for _ in 1..2]), [1, 2])')).toEqual({
      value: '[3,4]',
      codes: [],
    });
  });

  test('the collection reads the free `_`, the body the loop variable', () => {
    expect(run('map(length([_ for _ in 1.._]), [1, 2])')).toEqual({
      value: '[1,2]',
      codes: [],
    });
  });

  test('a free `_` in the body of a loop over `_1` is the parameter', () => {
    expect(run('map([_ + _1 for _1 in 1..2], [10, 20])')).toEqual({
      value: '[[11,12],[21,22]]',
      codes: [],
    });
  });
});

describe('freeAnonymousSlots', () => {
  const ce = new ComputeEngine();
  const slots = (json: unknown) =>
    [...freeAnonymousSlots(ce.box(json as never, { form: 'raw' }))].sort();

  test('a loop binds a symbol index in its body and condition', () => {
    expect(
      slots([
        'Comprehension',
        '_',
        ['Element', '_', ['Range', 1, 2], ['Greater', '_', 0]],
      ])
    ).toEqual([]);
    expect(slots(['Loop', ['Add', '_', 1], ['Element', '_', 'xs']])).toEqual(
      []
    );
    expect(
      slots(['ParallelComprehension', '_1', ['Element', '_1', 'xs']])
    ).toEqual([]);
  });

  test('the collection of a clause is read before its index is bound', () => {
    expect(
      slots(['Comprehension', '_', ['Element', '_', ['Range', 1, '_']]])
    ).toEqual(['_']);
  });

  test('a later clause sees the index of an earlier clause', () => {
    expect(
      slots([
        'Comprehension',
        ['Add', '_', '_2'],
        ['Element', '_', 'xs'],
        ['Element', '_2', ['Range', 1, '_']],
      ])
    ).toEqual([]);
  });

  test('another slot in the body is free', () => {
    expect(
      slots(['Comprehension', ['Add', '_', '_2'], ['Element', '_', 'xs']])
    ).toEqual(['_2']);
  });
});

describe('the lowering of a function with no parameter', () => {
  const literal = (source: string) =>
    JSON.stringify(parseEpsil(source)[0]).includes('() -> unknown');

  test('a loop variable `_` is not a placeholder', () => {
    expect(literal('function f() { [0 for _ in 1..2] }')).toBe(false);
    expect(literal('function f() { for _ in 1..2 { g() } }')).toBe(false);
    expect(literal('function f() { [_ for _ in 1..2] }')).toBe(false);
    expect(
      literal('function f() { let s = 0; parallel for _ in 1..2 { g() } }')
    ).toBe(false);
  });

  test('a `_` of a destructuring loop index is not a placeholder', () => {
    expect(literal('function f() { [k for (k, _) in [(1, 2)]] }')).toBe(false);
  });

  test('a placeholder in the collection is', () => {
    expect(literal('function f() { [0 for k in 1.._] }')).toBe(true);
  });
});

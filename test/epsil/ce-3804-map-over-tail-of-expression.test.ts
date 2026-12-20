import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

//
// CE-3804: `map(w => w * 2, [tail(u)])` gave one element, the product of the
// operands of `u`. `Map` reads its source without an evaluation, and the
// operands of the list literal `[Tail(u)]` are the one call `Tail(u)`, which
// gives its operands as a `Sequence` only when it is evaluated. The handlers
// of a list read the spliced operands of such an element now.
//
// `map(w => w * 2, [tail(x^2 + sin(y) + 3)])` gave two elements: `Tail`
// reads its operand as written, and Epsil writes `a + b + c` as
// `Add(Add(a, b), c)`. `Tail` of an associative operator splices the nested
// calls of the same operator now.
//

function printed(ce: ComputeEngine, source: string): string[] {
  const lines: string[] = [];
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  executeEpsil(ce, source);
  return lines;
}

describe('CE-3804: MAP OVER THE OPERANDS OF AN EXPRESSION', () => {
  test('the witness', () => {
    const ce = new ComputeEngine();
    expect(
      printed(
        ce,
        `let u = x^2 + sin(y) + 3
let ops = [tail(u)]
print(map(w => w * 2, ops))
print(map(w => w * 2, [tail(u)]))
print(map(w => w * 2, [tail(x^2 + sin(y) + 3)]))`
      )
    ).toEqual(['[2x^2,2sin(y),6]', '[2x^2,2sin(y),6]', '[2x^2,2sin(y),6]']);
  });

  test('other lazy readers of a list with a `Tail` element', () => {
    const ce = new ComputeEngine();
    expect(
      printed(
        ce,
        `let u = x^2 + sin(y) + 3
print(filter([tail(u)], w => true))
print(sum([tail(u)]))
print(map(w => w * 2, [1, tail(u)]))
print(map(w => w * 2, [tail(u), tail(u)]))
let m = map(w => w * 2, [tail(u)])
print(m[-1])
print(m[1])
print(contains([tail(u)], 3))
let m2 = map(w => w, [tail(u), 9])
print(m2[3])
print(m2[4])
print(m2[-4])`
      )
    ).toEqual([
      '[x^2,sin(y),3]',
      'x^2 + sin(y) + 3',
      '[2,2x^2,2sin(y),6]',
      '[2x^2,2sin(y),6,2x^2,2sin(y),6]',
      '6',
      '2x^2',
      'true',
      '3',
      '9',
      'x^2',
    ]);
  });

  test('a `Tail` with no operands is one `Nothing` element, as in the evaluated list', () => {
    const ce = new ComputeEngine();
    expect(
      printed(
        ce,
        `print([tail(v)])
let ops = [tail(v)]
print(length(map(w => w, ops)))
print(length(map(w => w, [tail(v)])))
print(isEmpty(map(w => w, [tail(v)])))`
      )
    ).toEqual(['[nothing]', '1', '1', 'false']);
  });

  test('a set or a tuple with a `Tail` element', () => {
    const ce = new ComputeEngine();
    ce.assign('u', ce.box(['f', 1, 2, 1]));
    const double = ['Function', ['Multiply', 'w', 2], 'w'];
    const set = ce.box(['Set', ['Tail', 'u']]);
    // The set removes the repeated `1`.
    expect(set.count).toBe(2);
    expect([...set.each()].map((x) => x.json)).toEqual([1, 2]);
    // The elements are in the canonical order, as in `Set(3, 1, 2)`.
    ce.assign('v', ce.box(['f', 3, 1, 2]));
    expect(
      [...ce.box(['Set', ['Tail', 'v']]).each()].map((x) => x.json)
    ).toEqual([...ce.box(['Set', 3, 1, 2]).each()].map((x) => x.json));
    // Only the `Tail` element is evaluated by a read: an impure element is
    // read as written, as in any other set literal.
    const impure = ce.box(['Set', ['Tail', 'u'], ['Random']]);
    expect(impure.count).toBe(3);
    // Two draws are two elements, as in the canonical set.
    expect(ce.box(['Set', ['Tail', 'u'], ['Random'], ['Random']]).count).toBe(
      4
    );
    // In a comprehension, `Tail` is the body: it is substituted, not spliced.
    expect(
      ce.box(['Set', ['Tail', 'k'], ['Element', 'k', ['Range', 1, 3]]]).count
    ).toBe(1);
    expect([...impure.each()].map((x) => x.json)).toEqual([1, 2, ['Random']]);
    expect(
      ce
        .box(['Map', double, ['Set', ['Tail', 'u']]])
        .evaluate({ materialization: true }).json
    ).toEqual(['Set', 2, 4]);
    expect(ce.box(['Tuple', 0, ['Tail', 'u']]).count).toBe(4);
  });

  test('a function body reads the operands of its argument', () => {
    const ce = new ComputeEngine();
    expect(
      printed(
        ce,
        `let g = (e) => sum(map(w => 2 * w, [tail(e)]))
print(g(p + q + r))
let h = (e) => length(map(w => w, [tail(e)]))
print(h(p + q + r))`
      )
    ).toEqual(['2p + 2q + 2r', '3']);
  });

  test('`Tail` of a chain of an associative operator', () => {
    const ce = new ComputeEngine();
    expect(
      printed(
        ce,
        `print([tail(x * y * z)])
print([tail(f(f(1, 2), 3))])`
      )
    ).toEqual(['[x,y,z]', '[f(1, 2),3]']);
    // The operands keep the order as written.
    expect(ce.box(['Tail', ['Add', ['Add', 3, 'y'], 'x']]).json).toEqual([
      'Sequence',
      3,
      'y',
      'x',
    ]);
  });

  test('the MathJSON route', () => {
    const ce = new ComputeEngine();
    ce.assign('u', ce.box(['Add', 'a', 'b', 'c']));
    expect(
      ce
        .box([
          'Map',
          ['Function', ['Multiply', 'w', 2], 'w'],
          ['List', ['Tail', 'u']],
        ])
        .evaluate({ materialization: true }).json
    ).toEqual([
      'List',
      ['Multiply', 2, 'a'],
      ['Multiply', 2, 'b'],
      ['Multiply', 2, 'c'],
    ]);
  });
});

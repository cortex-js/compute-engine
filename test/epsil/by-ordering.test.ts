import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compile';
import { epsilHover } from '../../src/epsil/hover';
import { epsilCompletions } from '../../src/epsil/completion';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { serializeEpsil } from '../../src/epsil/serialize-epsil';

const people = `let people = [
  {firstName: "Grace", lastName: "Hopper", age: 85},
  {firstName: "Alan", lastName: "Turing", age: 41},
  {firstName: "Ada", lastName: "Lovelace", age: 36},
  {firstName: "Dana", lastName: "Hopper", age: 50}
]
let alphabetic = by(_.lastName, _.firstName)
`;
const employees = `let employees = [
  {name: "Ada", department: "Eng", salary: 120},
  {name: "Bo", department: "Ops", salary: 90},
  {name: "Cy", department: "Eng", salary: 150},
  {name: "Di", department: "Eng", salary: 130},
  {name: "Ed", department: "Ops", salary: 95}
]
`;
const rows = 'let rows = [("Alice", 2), ("Bob", 1), ("Carol", 2)]\n';

describe('By orderings', () => {
  test.each([
    [
      people + 'people[alphabetic] |> map(x => x.firstName)',
      '["Dana","Grace","Ada","Alan"]',
    ],
    [
      people + 'people |> reverse(alphabetic) |> map(x => x.firstName)',
      '["Alan","Ada","Grace","Dana"]',
    ],
    [
      employees +
        'employees |> by(_.department, reverse(by(_.name))) |> map(x => x.name)',
      '["Di","Cy","Ada","Ed","Bo"]',
    ],
    [
      employees +
        'employees |> by(_.department, -_.salary) |> map(x => x.name)',
      '["Cy","Di","Ada","Ed","Bo"]',
    ],
    [
      '["pear","fig","apple","kiwi"] |> by((a,b) => length(a) > length(b))',
      '["apple","pear","kiwi","fig"]',
    ],
    [
      rows + 'rows |> reverse(by(_[2]))',
      '[("Alice", 2),("Carol", 2),("Bob", 1)]',
    ],
    [
      rows + 'rows |> by(_[2]) |> reverse',
      '[("Carol", 2),("Alice", 2),("Bob", 1)]',
    ],
    [
      rows + 'rows |> by(by((a,b) => a[2] < b[2]), reverse(by(_[1])))',
      '[("Bob", 1),("Carol", 2),("Alice", 2)]',
    ],
    ['[3, NaN, 1] |> reverse(by(_))', '[3,1,NaN]'],
    ['[3, missing, 1] |> reverse(by(_))', '[3,1,"Missing"]'],
    ['[3, NaN, 1] |> reverse(by((a,b) => a-b))', '[3,1,NaN]'],
    ['[3,2,1] |> by((a,b) => NaN)', '[3,2,1]'],
    ['[1,3,2] |> reverse(reverse(by(_)))', '[1,2,3]'],
    ['[1,3,2] |> sort(_,by(-_))', '[3,2,1]'],
    ['[1,3,2][reverse(by(_))]', '[3,2,1]'],
    ['"banana"[by(_)]', '"aaabnn"'],
    ['sort("banana", reverse(by(_)))', '"nnbaaa"'],
    ['ordering([3,1,2], by(_))', '[2,3,1]'],
    ['[[3,1],[4,2]][1..2,by(_)]', '[[1,3],[2,4]]'],
    ['let by = x => x + 1\n3 |> by(_)', '4'],
    ['let by = x => x > 1\n[2,1,3][by(_)]', '[2,3]'],
    ['let reverse = x => x + 1\n3 |> reverse(_)', '4'],
    ['function f(o: expression<By>) { [3,1,2] |> o }\nf(by(_))', '[1,2,3]'],
    ['function f(o) { [3,1,2] |> o }\nf(reverse(by(_)))', '[3,2,1]'],
    ['let f = x => -x\nlet o = by(f)\nf = x => x\n[3,1,2] |> o', '[3,2,1]'],
    [
      'let n = 0\nfunction key() scope { n += 1; x => -x }\nlet o = by(key())\n([1,2,3] |> o, n)',
      '([3,2,1], 1)',
    ],
  ])('%s', async (source, expected) => {
    const [ast, diagnostics] = parseEpsil(source);
    expect(diagnostics).toEqual([]);
    for (const text of new Set([source, serializeEpsil(ast)]))
      for (const run of [executeEpsil, executeEpsilAsync]) {
        const r = await run(new ComputeEngine(), text);
        expect(r.diagnostics).toEqual([]);
        expect(r.value.toString()).toBe(expected);
      }
  });

  test.each([
    'by()',
    'by((a,b) => "bad")',
    'by(1)',
    'by((x,y,z) => x+y+z)',
    'by((x,y) => x < y,_)',
    '(1,2)[by(_)]',
    'set(1,2)[by(_)]',
  ])('reject %s', (code) => {
    const r = executeEpsil(new ComputeEngine(), code);
    expect(r.diagnostics.some((d) => d.severity === 'error')).toBe(true);
  });

  test.each(['(1..oo)[by(_)]', '(1..oo) |> by(_)', 'ordering(1..oo, by(_))'])(
    'reject a provably infinite input in %s',
    (source) => {
      const result = executeEpsil(new ComputeEngine(), source);
      expect(result.value.operator).toBe('Error');
      expect(result.value.toString()).toContain('out-of-range');
    }
  );

  test('asynchronous keys are called once in row and component order', async () => {
    const ce = new ComputeEngine();
    const calls: string[] = [];
    for (const name of ['KeyA', 'KeyB'])
      ce.declare(name, {
        signature: '(number) -> number',
        evaluateAsync: async ([n]) => {
          calls.push(name + n.re);
          return n;
        },
      });
    const r = await executeEpsilAsync(ce, '[3,1,2] |> by(KeyA, KeyB)');
    expect(r.value.toString()).toBe('[1,2,3]');
    expect(calls).toEqual([
      'KeyA3',
      'KeyB3',
      'KeyA1',
      'KeyB1',
      'KeyA2',
      'KeyB2',
    ]);
  });

  test('box, type, evaluate and compile a numeric ordering', () => {
    const ce = new ComputeEngine();
    const o = ce.box(['By', ['Function', ['Negate', '_']]]);
    expect(o.type.toString()).toBe('expression<By>');
    const sorted = ce.box(['Sort', ['List', 1, 3, 2], o]);
    expect(sorted.evaluate().toString()).toBe('[3,2,1]');
    expect(compile(sorted, { fallback: false }).run!({})).toEqual([3, 2, 1]);
    const positions = ce.box(['Ordering', ['List', 1, 3, 2], o]);
    expect(compile(positions, { fallback: false }).run!({})).toEqual([2, 3, 1]);
  });

  test('the editor describes the key and proposes the constructor', () => {
    const ce = new ComputeEngine();
    const src = '[1,2,3][by';
    expect(
      epsilCompletions(ce, src, src.length).items.some((i) => i.label === 'by')
    ).toBe(true);
    expect(epsilHover(ce, 'by(_)', 3)?.detail).toContain('key');
  });
});

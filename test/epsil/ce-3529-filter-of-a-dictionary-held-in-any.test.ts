import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

//
// CE-3529: a `Filter` or a `Dedup` keeps the kind of its source. When the
// source is a variable declared `any` (or `collection`), the type of the
// view says nothing about that kind, and the kind is the kind of the value
// the source holds: a dictionary of the kept entries, or a set. A key read
// of a lazy view that is a dictionary (`u["b"]`, `u.b`) lists the view and
// reads the key there.
//

function run(source: string, ce = new ComputeEngine()): string {
  const result = executeEpsil(ce, source);
  expect(result.diagnostics ?? []).toEqual([]);
  return result.value.toString();
}

const KEEP = `let c = 0
function keep(v: integer) scope -> boolean { c = c + 1; v > 3 }
`;

describe('CE-3529: A FILTER OF A DICTIONARY HELD IN A VARIABLE DECLARED ANY', () => {
  test('the witness: the value is a dictionary', () => {
    expect(
      run(`let d: any = {a: 1, b: 6}
filter(d, e => e[2] > 3)`)
    ).toBe('{"b" -> 6}');
  });

  test('the witness: a key read of the assigned filter', () => {
    expect(
      run(`let d: any = {a: 1, b: 6}
let u = filter(d, e => e[2] > 3)
u["b"]`)
    ).toBe('6');
  });

  test('the same read with no declared type, and with a dictionary type', () => {
    expect(
      run(`let d = {a: 1, b: 6}
let u = filter(d, e => e[2] > 3)
u["b"]`)
    ).toBe('6');
    expect(
      run(`let d: dictionary<integer> = {a: 1, b: 6}
let u = filter(d, e => e[2] > 3)
u["b"]`)
    ).toBe('6');
  });

  test('a key that the filter leaves out reads as in a dictionary', () => {
    const literal = run(`let d = {b: 6}
d["a"]`);
    expect(
      run(`let d: any = {a: 1, b: 6}
let u = filter(d, e => e[2] > 3)
u["a"]`)
    ).toBe(literal);
    expect(
      run(`let d: any = {a: "x", b: "yy"}
let u = filter(d, e => length(e[2]) > 1)
(u["a"], u["b"])`)
    ).toBe('("Missing", "yy")');
  });

  test('a field read, a read of the call, a chained read', () => {
    expect(
      run(`let d: any = {a: 1, b: 6}
let u = filter(d, e => e[2] > 3)
u.b`)
    ).toBe('6');
    expect(
      run(`let d: any = {a: 1, b: 6}
filter(d, e => e[2] > 3)["b"]`)
    ).toBe('6');
    expect(
      run(`let d: any = {a: {x: 1}, b: {x: 6}}
let u = filter(d, e => e[2].x > 3)
(u["b"]["x"], u["b"].x)`)
    ).toBe('(6, 6)');
  });

  test('a filter of a filter, a dedup, a source declared collection', () => {
    expect(
      run(`let d: any = {a: 1, b: 6}
let u = filter(filter(d, e => e[2] > 0), e => e[2] > 3)
u["b"]`)
    ).toBe('6');
    expect(
      run(`let d: any = {a: 1, b: 6}
dedup(d)`)
    ).toBe('{"a" -> 1, "b" -> 6}');
    expect(
      run(`let d: any = {a: 1, b: 6}
let u = dedup(d)
u["b"]`)
    ).toBe('6');
    expect(
      run(`let d: collection = {a: 1, b: 6}
let u = filter(d, e => e[2] > 3)
u["b"]`)
    ).toBe('6');
  });

  test('a join of dictionaries read by key', () => {
    expect(
      run(`let a = {a: 1}
let b = {b: 2}
let j = join(a, b)
j["b"]`)
    ).toBe('2');
  });

  test('the MathJSON route', () => {
    const ce = new ComputeEngine();
    ce.declare('d', 'any');
    ce.assign(
      'd',
      ce.box([
        'Dictionary',
        ['KeyValuePair', "'a'", 1],
        ['KeyValuePair', "'b'", 6],
      ])
    );
    const f = ce.box([
      'Filter',
      'd',
      ['Function', ['Greater', ['At', 'e', 2], 3], 'e'],
    ]);
    expect(f.evaluate().toString()).toBe('{"b" -> 6}');
    expect(ce.box(['At', f, "'b'"]).evaluate().toString()).toBe('6');
  });

  test('a key read of a filter whose predicate fails is the error', () => {
    const source = `function k(v: integer) -> boolean { v > 3 }
let d: any = {a: "x", b: 6}
let u = filter(d, e => k(e[2]))
`;
    const read = run(`${source}u["b"]`);
    expect(read).toMatch(/^Error\(/);
    expect(read).toContain('incompatible-type');
    expect(read).toContain('integer');
  });
});

describe('CE-3529: A FUNCTION WITH AN EFFECT RUNS ONCE FOR EACH ELEMENT', () => {
  test('the witness: a set held in a variable declared any', () => {
    expect(
      run(`let c = 0
function keep(v: integer) scope -> boolean { c = c + 1; v > 3 }
let d: any = set(1, 6)
let u = filter(d, keep)
(length(u), length(u), c)`)
    ).toBe('(1, 1, 2)');
  });

  test('a dictionary held in a variable declared any', () => {
    expect(
      run(`${KEEP}let d: any = {a: 1, b: 6}
let u = filter(d, e => keep(e[2]))
(length(u), length(u), c)`)
    ).toBe('(1, 1, 2)');
    expect(
      run(`${KEEP}let d: any = {a: 1, b: 6}
let u = filter(d, e => keep(e[2]))
(u["b"], u["b"], c)`)
    ).toBe('(6, 6, 2)');
  });

  test('a set held in a variable declared collection', () => {
    expect(
      run(`${KEEP}let d: collection = set(1, 6)
let u = filter(d, keep)
(length(u), length(u), c)`)
    ).toBe('(1, 1, 2)');
  });

  test('a list held in a variable declared any', () => {
    expect(
      run(`${KEEP}let d: any = [1, 6]
let u = filter(d, keep)
(length(u), length(u), c)`)
    ).toBe('(1, 1, 2)');
  });

  test('a filter in a list literal', () => {
    expect(
      run(`${KEEP}let d: any = set(1, 6)
let t = [filter(d, keep)]
(t, length(t[1]), length(t[1]), c)`)
    ).toBe('([Set(6)], 1, 1, 2)');
  });

  test('a printed filter prints the dictionary', () => {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    expect(
      run(
        `${KEEP}let d: any = {a: 1, b: 6}
print(filter(d, e => keep(e[2])))
c`,
        ce
      )
    ).toBe('2');
    expect(lines.join('\n')).toContain('{"b" -> 6}');
  });
});

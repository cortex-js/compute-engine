import { compile } from '../../src/compile';
import { epsilCompletions } from '../../src/epsil/completion';
import { epsilHover } from '../../src/epsil/hover';
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { serializeEpsil } from '../../src/epsil/serialize-epsil';

const xs = 'let xs = [10,20,30,40,50,60]\n';
const cube = 'let t = [[[1,2],[3,4]],[[5,6],[7,8]]]\n';
const rows = 'let m = [[1,2,3],[4,5,6],[7,8,9]]\n';

describe('Predicate and set selectors', () => {
  test.each([
    // A local index must not make a call in the second generator
    // effectful. Reduced from the sparse matrix application.
    [
      `function rows(xs: list<integer>) {
  {entries: [xs[k] for k in 1..2]}
}
[j for i in 1..2, j in rows([1,2]).entries]`,
      '[1,2,1,2]',
    ],
    [cube + 't[1..2, 1, _ > 1]', '[[2],[5,6]]'],
    [cube + 't[[true,true], 2, set(4,7)]', '[[4],[7]]'],
    [xs + 'xs[2 |> min(_, 3)]', '20'],
    [xs + 'xs[_ > (20 |> abs(_))]', '[30,40,50,60]'],
    [xs + '[xs[_ + 1] for _ in 1..2]', '[20,30]'],
    [xs + '[xs[_] for _ in 1..2]', '[10,20]'],
    [xs + 'let s = 0\nfor _ in 1..2 { s = s + xs[_ + 1] }\ns', '50'],
    ['[true,false][set(true)]', '[True]'],
    ['let ys = [3,1]\n' + xs + '2 |> xs[ys[_]]', '10'],
    ['let ys = [15,25]\n' + xs + '2 |> xs[_ > ys[_]]', '[30,40,50,60]'],
    [xs + '2 |> map(y => y + xs[_], [1,2])', '[21,22]'],
    ['set([1,2],[3,4])[_[1] > 2, 2]', 'Set(4)'],
    [
      'let m = [[[1,2],[3,4]],[[5,6],[7,8]]]\nm[1..2, _[1] > 2, 1]',
      '[[3],[5,7]]',
    ],
    ['[true,false,true][_]', '[True,True]'],
    ['[][_ > 3]', '[]'],
    ['[1,2,3][set()]', '[]'],
    ['set(1,2,3)[_ > 1]', 'Set(2, 3)'],
    ['set(1,2,3)[set(1,2)]', 'Set(1, 2)'],
    ['"banana"[set("a")]', '"aaa"'],
    ['let c = 2\n[1,2,3][_ > c]', '[3]'],
    ['let ys = [3,1,2]\n[1,2,3][x => ys[x] > 1]', '[1,3]'],
    ['function f(s) { [1,2,3][s] }\nf(set(1,2))', '[1,2]'],
    ['function f(s: (integer) -> boolean) { [1,2,3][s] }\nf(isPrime)', '[2,3]'],
    ['function f(s) { [1,2,3][s] }\nf(isPrime)', '[2,3]'],
    ['function f(xs) { xs[isPrime] }\nf([2,3,4])', '[2,3]'],
    ['function f(x) { x }\n[1,2,3] |> f(_[_ > 1])', '[2,3]'],
    ['[1,2] |> At(_, length(_))', '2'],
    ['[1,2,3] |> x => x[length(x)]', '3'],
    ['take((1..oo)[set(1,3)], 2)', '[1,3]'],
    [rows + 'm[1..3, set(2,6)]', '[[2],[6],[]]'],
    [rows + 'm[_[1] > 1, _ > 5]', '[[6],[7,8,9]]'],
    [xs + 'xs[_ > 40]', '[50,60]'],
    [xs + 'xs[set(20,60)]', '[20,60]'],
    [xs + 'xs[(_ >= 20) and (_ <= 40)]', '[20,30,40]'],
    [xs + 'xs[x => x > 40]', '[50,60]'],
    [xs + 'let p = x => x > 40\nxs[p]', '[50,60]'],
    [xs + 'map(_ => xs[_], [1,2])', '[10,20]'],
    [xs + 'xs[[1 for _ in 1..2]]', '[10,10]'],
    [xs + 'let ps = [isPrime]\nxs[ps[1]]', '[]'],
    [xs + 'let sets = [set(10,30)]\nxs[sets[1]]', '[10,30]'],
    [xs + '2 |> xs[_]', '20'],
    [xs + '2 |> abs(xs[(_)])', '20'],
    [xs + 'let ys = [true,false,true]\nxs[ys[_]]', '[10,20]'],
    [xs + 'xs |> _[_ > 40]', '[50,60]'],
    [xs + 'xs |> At(_, _ > 40)', '[50,60]'],
    [xs + 'xs |> sum(_[_ > 40])', '110'],
    [xs + 'xs[[true,false,true]]', '[10,30]'],
    [xs + 'xs[[3,1,3]]', '[30,10,30]'],
    [xs + 'xs[2..4]', '[20,30,40]'],
    [xs + 'xs[5..7]', '[50,60,NaN]'],
    ['"banana"[_ != "a"]', '"bnn"'],
    ['[3,4,3][set(3,5)]', '[3,3]'],
    ['[1,2,3,4][interval(2,3)]', '[2,3]'],
    ['[1,2,3,4][isPrime]', '[2,3]'],
    ['[{n: 1}, {n: 4}][_.n > 2][1].n', '4'],
    [rows + 'm[1..3, _ > 5]', '[[],[6],[7,8,9]]'],
    [rows + 'm[2, _ > 5]', '[6]'],
    [rows + 'm[_[1] > 2, 2]', '[5,8]'],
    [rows + 'm[_[1] > 2][2]', '[7,8,9]'],
    ['take((1..oo)[isPrime], 4)', '[2,3,5,7]'],
  ])('%s', async (source, expected) => {
    const [ast, diagnostics] = parseEpsil(source);
    expect(diagnostics).toEqual([]);
    const formatted = serializeEpsil(ast);
    for (const run of [executeEpsil, executeEpsilAsync]) {
      for (const text of new Set([source, formatted])) {
        const result = await run(new ComputeEngine(), text);
        expect(result.diagnostics).toEqual([]);
        expect(result.value.toString()).toBe(expected);
      }
    }
  });

  test('primes below 100 agree with the pipe', () => {
    const run = (s: string) => executeEpsil(new ComputeEngine(), s).value;
    const primes = run('(1..99)[isPrime]');
    expect(primes.json).toEqual(run('1..99 |> isPrime').json);
    expect(primes.count).toBe(25);
  });

  test.each([
    'set([1,2],[3,4])[1, _ > 0]',
    'let p = {items: [1,2]}\np.items[_ > 0] = 1',
    'let p = {items: [1,2]}\np.items[set(1)] += 1',
    'let a = arrayFrom([1,2], "integer")\na[set(1)] = 1',
    'let a = arrayFrom([1,2], "integer")\na[_ > 0] += 1',
    rows + 'm[1..2, abs]',
    rows + 'm[1..2, (a,b) => a > b]',
    '[1,2] |> _[length(_)]',
    '[1,2][abs]',
    '[1,2][_]',
    '[1,2][(x,y) => x > y]',
    '(1,2)[isPrime]',
    '{x: 1}[x => true]',
    '{x: 1}[set(1)]',
  ])('reject %s', (s) => {
    const result = executeEpsil(new ComputeEngine(), s);
    expect(result.diagnostics.some((d) => d.severity === 'error')).toBe(true);
  });
});

describe('Selector contracts', () => {
  test('evaluate a computed set once', async () => {
    const src = `let n = 0
      function allowed() scope { n = n + 1; set(2,4) }
      let v = [1,2,3,4][allowed()]
      (v,n)`;
    for (const run of [executeEpsil, executeEpsilAsync]) {
      const result = await run(new ComputeEngine(), src);
      expect(result.diagnostics).toEqual([]);
      expect(result.value.toString()).toBe('([2,4], 1)');
    }
  });

  test.each(['[1,2,3]', '[]'])(
    'produce a predicate once after %s',
    async (input) => {
      const src = `let n = 0
      function source() scope { n = n * 10 + 1; ${input} }
      function choose() scope { n = n * 10 + 2; x => x > 1 }
      let v = listFrom(source()[choose()])
      n`;
      for (const run of [executeEpsil, executeEpsilAsync]) {
        const result = await run(new ComputeEngine(), src);
        expect(result.diagnostics).toEqual([]);
        expect(result.value.re).toBe(12);
      }
    }
  );

  test('open selectors do not promise a scalar result', () => {
    const ce = new ComputeEngine();
    ce.declare('s', 'integer | set<integer>');
    expect(ce.box(['At', ['List', 1, 2], 's']).type.isUnknown).toBe(true);
    expect(ce.box(['At', 'ys', 'IsPrime']).evaluate().operator).toBe('At');
  });

  test('a large set also decides membership of characters', () => {
    const ce = new ComputeEngine();
    const letters = Array.from({ length: 40 }, (_, i) =>
      ce.string(String.fromCharCode(65 + i))
    );
    const chars = ce.function('Set', letters);
    expect(ce.function('At', [ce.string('A1B'), chars]).evaluate().string).toBe(
      'AB'
    );
  });

  test('a selector and a mask have different binders', () => {
    const format = (s: string) => serializeEpsil(parseEpsil(s)[0]);
    expect(format('xs |> At(_, _ > 2)')).toBe('xs |> At(_, _ > 2)');
    expect(format('xs |> _[_ > 2]')).toBe('xs |> _[_ > 2]');
    expect(serializeEpsil(['At', 'xs', ['Greater', '_', 2]])).toBe(
      'At(xs, _ > 2)'
    );
    expect(format('(1..9)[ys[_ > 1]]')).toBe('(1 .. 9)[ys[_ > 1]]');
    expect(format('2 |> xs[_ > ys[_]]')).toBe('2 |> xs[_ > ys[_]]');
    expect(format('1..xs[i]')).toBe('1 .. xs[i]');
    expect(format('1..100[isPrime]')).toBe('1 .. 100[isPrime]');
  });

  test('a scalar boolean remains a single index', () => {
    const result = executeEpsil(new ComputeEngine(), '[1,2][true]');
    expect(result.value.operator).toBe('At');
  });

  test('a predicate in the final bracket selects assignment positions', () => {
    const src = 'let xs = [1,2,3]\nxs[_ > 1] = 0\nxs';
    const result = executeEpsil(new ComputeEngine(), src);
    expect(result.diagnostics.some((d) => d.severity === 'error')).toBe(false);
    expect(result.value.toString()).toBe('[1,0,0]');
  });

  test('the async predicate runs when the view is consumed', async () => {
    const ce = new ComputeEngine();
    const calls: number[] = [];
    ce.declare('Keep', {
      signature: '(number) -> boolean',
      evaluateAsync: async ([n]) => {
        calls.push(n.re);
        return n.re > 1 ? ce.True : ce.False;
      },
    });
    const r = await executeEpsilAsync(ce, 'listFrom([1,2,3][Keep])');
    expect(r.value.toString()).toBe('[2,3]');
    expect(calls).toEqual([1, 2, 3]);
  });

  test('selection preserves predicate effects and drops the input length', () => {
    const ce = new ComputeEngine();
    ce.declare('Keep', {
      signature: '(number) random -> boolean',
      evaluate: () => ce.True,
    });
    const xs = ce.box(['List', 1, 2, 3]);
    const selected = ce.box(['At', xs, 'Keep']);
    expect(selected.operator).toBe('Filter');
    expect(selected.effects).toEqual(['random']);
    expect(selected.type.toString()).toBe('list<integer>');
    expect(ce.box(['At', xs, ['Set', 2]]).type.toString()).toBe(
      'list<integer>'
    );
    expect(
      ce.box(['At', ['List', xs, xs], ['Range', 1, 2], 'Keep']).effects
    ).toEqual(['random']);
  });

  test('a known predicate and a literal set compile as filters', () => {
    const ce = new ComputeEngine();
    const predicate = ce.box(['At', ['Range', 1, 10], 'IsPrime']);
    expect(compile(predicate, { fallback: false }).run({})).toEqual([
      2, 3, 5, 7,
    ]);
    const membership = ce.box(['At', ['List', 1, 2, 3], ['Set', 1, 3]]);
    expect(compile(membership, { fallback: false }).run({})).toEqual([1, 3]);
  });

  test('explain the element slot and offer the predicate as a value', () => {
    const ce = new ComputeEngine();
    const src = '[1,2,3][isP';
    const item = epsilCompletions(ce, src, src.length).items.find(
      (i) => i.label === 'isPrime'
    );
    expect(item?.fit).toBe('match');
    expect(item?.snippet).toBeUndefined();
    expect(epsilHover(ce, '[1,2][_ > 1]', 6)?.detail).toContain('Element');
    expect(epsilHover(ce, '2 |> xs[_]', 8)?.detail ?? '').not.toContain(
      'Element'
    );
    const invalid = executeEpsil(ce, '[1,2][abs]');
    expect(
      invalid.diagnostics[0].notes?.some((note) =>
        note.message.includes('xs |> f')
      )
    ).toBe(true);
  });
});

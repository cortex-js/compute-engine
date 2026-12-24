import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ComputeEngine,
  compileHostProgram,
  executeEpsil,
} from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import type { Island } from '../../src/epsil/latex-islands.js';
import {
  parseEngineProgram,
  programTreeSites,
} from '../../src/epsil/program-sites.js';

function inspect(source: string) {
  const ce = new ComputeEngine({ precision: 'machine' });
  const islands: Island[] = [];
  const [tree, diagnostics] = parseEngineProgram(ce, source, {}, islands);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const sites = programTreeSites(ce, tree, source, true, islands);
  return { ...sites, ...sites.islands! };
}

describe('LaTeX in standalone structured programs', () => {
  test.each([
    ['analysis-notebook', 66],
    ['engineering-units', 4],
    ['mathematical-physics', 5],
    ['tensor-calculus', 4],
  ] as const)(
    '%s parses every island before machine admission',
    (name, count) => {
      const source = readFileSync(
        join(__dirname, 'applications', name + '.epsil'),
        'utf8'
      );
      const { records } = inspect(source);
      expect(records).toHaveLength(count);
      for (const { range, latex } of records)
        expect(source.slice(...range)).toBe('$' + latex + '$');
      const result = compileEpsil(source, { structured: true });
      expect(result.kind).toBe('declined');
      if (result.kind !== 'declined') return;
      if (name === 'engineering-units') {
        expect(records.every((r) => !r.unsupported)).toBe(true);
        // All four formulas now reach the ordinary machine verifier.
        expect(source.slice(...result.range)).toBe('x is quantity');
      } else expect(source.slice(...result.range)).toMatch(/^\$.*\$$/s);
    }
  );

  test.each([
    'let x=2\n$2x(x+1)$',
    'let x=2\n$(2x)$',
    'let x=2\n$(x+1)(x-1)$',
    'let x=[2,3]\n$2x_1$',
    '$\\sum_{k=1}^4 k^2$',
    'let k=3\n$\\sum_{k=1}^4 2k$+k',
    'function f(t:real){$\\sum_{i=1}^4 2i$+t}\nf(3)',
    '$\\prod_{k=1}^4 k$',
    '$\\sum_{k=1}^4 k$+$\\sum_{k=2}^5 k^2$',
    'let a=2\nlet b=3\n$ab$',
    'let x=3\n$2(x+1)$',
    'let i=3\n$2i$',
    'let A=2\n$A(3)$',
    'function f(t:real){$2t^2-3t$}\nf(4)',
    '$\\frac{1}{2}$',
    'let x=[5,6]\n$x_1$',
    'let θ=3\n$\\theta^2$',
    'let a=2\nfunction f(t:real){let a=t\n$a^2$}\nf(5)',
    'let a=2\nfunction f(t:real){let a=$a+1$\n$a^2$}\nf(5)',
    'let a=2\nfunction f(t:real){$a+t$}\nf(5)',
    'let x=3\n$x$',
  ])('matches interpreted %s', (source) => {
    const ce = new ComputeEngine({ precision: 'machine' });
    const { value, diagnostics } = executeEpsil(ce, source, {
      mode: 'interpret',
    });
    expect(diagnostics).toEqual([]);
    const result = compileEpsil(source, { structured: true });
    if (result.kind !== 'compiled') throw Error(result.message);
    expect(result.program.link().run()).toBe(value.re);
  });

  test('implicit products keep external inputs and a library constant distinct', () => {
    const result = compileEpsil('$2\\pi x\\,y$', {
      structured: true,
      inputs: { x: 'real', y: 'real' },
    });
    if (result.kind !== 'compiled') throw Error(result.message);
    const entry = result.program.link();
    expect(entry.run({ x: 3, y: 4 })).toBeCloseTo(24 * Math.PI);
    expect(entry.run({ x: 2, y: 5 })).toBeCloseTo(20 * Math.PI);
  });

  test.each([
    '$2\\frac{1}{2}$',
    'function f(x:real){x+1}\n$f(3)$',
    'function apply(f){$f(3)$}\napply(x=>x+1)',
    '$\\sum_{k=1}^{\\infty} k$',
    '$\\sum_{k=1}^{1026} k$',
    '$\\sum_{k=4}^2 k$',
    '$\\begin{pmatrix}1&2\\\\3\\end{pmatrix}$',
  ])('declines before entry without guessing the meaning of %s', (source) => {
    const result = compileEpsil('print(1)\n' + source, { structured: true });
    expect(result.kind).toBe('declined');
  });

  test.each(['pmatrix', 'bmatrix'])(
    'a %s retains row shape and live entries',
    (env) => {
      const source =
        '$\\begin{' + env + '}1 & 2x \\\\ 0 & x^2\\end{' + env + '}$';
      const result = compileEpsil(source, {
        structured: true,
        inputs: { x: 'real' },
      });
      if (result.kind !== 'compiled') throw Error(result.message);
      const entry = result.program.link();
      for (const x of [2, 3]) {
        const { value, diagnostics } = executeEpsil(
          new ComputeEngine(),
          'let x=' + x + '\n' + source,
          { mode: 'interpret' }
        );
        expect(diagnostics).toEqual([]);
        const rows = entry.run({ x }) as number[][];
        expect(['List', ...rows.map((row) => ['List', ...row])]).toEqual(
          value.json
        );
      }
    }
  );

  test('finite sum indices have separate identities even with the same spelling', () => {
    const { definitions, records, references, sites } = inspect(
      'let k=7\n$\\sum_{k=1}^4 2k$\n$\\sum_{k=2}^5 k^2$\n$k$'
    );
    expect(definitions.size).toBe(2);
    for (const [id, binder] of definitions) {
      expect(id).not.toBe(sites[0].binding);
      expect(references.get(binder)).toBe(id);
      expect([...references.values()].filter((x) => x === id)).toHaveLength(2);
    }
    expect(records.map((r) => r.reads)).toEqual([[], [], [sites[0].binding]]);
    expect(records.map((r) => r.unsupported)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  test('an external binding is read anew on each call', () => {
    const result = compileEpsil('$x^2$', {
      structured: true,
      inputs: { x: 'real' },
    });
    if (result.kind !== 'compiled') throw Error(result.message);
    const entry = result.program.link();
    expect(entry.run({ x: 3 })).toBe(9);
    expect(entry.run({ x: 5 })).toBe(25);
  });

  test('contextual reparsing retains only the final reading and no rename spans', () => {
    const { records, bindings, sites, references } = inspect(
      'let x=[5,6]\n$x_1+x_2$'
    );
    expect(records).toHaveLength(1);
    expect(records[0].expr).toEqual(['Add', ['At', 'x', 1], ['At', 'x', 2]]);
    expect(records[0].reads.map((id) => bindings[id].name)).toEqual(['x', 'x']);
    expect(references.size).toBe(2);
    expect(sites.every((s) => s.start < records[0].offset)).toBe(true);
  });

  test.each([
    ['$\\sum_{k=1}^n k$', ['n']],
    ['$\\prod_{k=1}^n k$', ['n']],
    ['$\\int_a^b x\\,dx$', ['a', 'b']],
    ['$\\lim_{x\\to a} x$', ['a']],
  ] as const)('mathematical binders in %s', (source, expected) => {
    const { records, bindings } = inspect(source);
    expect(records[0].reads.map((id) => bindings[id].name)).toEqual(expected);
  });

  test('the bound of a sum reads the outer binding of the index name', () => {
    const { records, sites } = inspect('let k=4\n$\\sum_{k=1}^{k} k$');
    expect(records[0].reads).toEqual([sites[0].binding]);
  });

  test.each(['$x:=2$', '$x$:=2'])(
    'rejects writes before entry in %s',
    (expr) => {
      const source = 'let x=1\nprint(1)\n' + expr;
      const { records, bindings } = inspect(source);
      expect(records[0].writes.map((id) => bindings[id].name)).toEqual(['x']);
      expect(compileEpsil(source, { structured: true })).toMatchObject({
        kind: 'declined',
        range: records[0].range,
      });
    }
  );

  test.each(['$x_1$:=2', '$x$[1]:=2', '($x$[1], y):=(5,6)'])(
    'the base of an indexed target is read and written in %s',
    (expr) => {
      const source = 'let y=0\nlet x=[5,6]\n' + expr;
      const { records, bindings } = inspect(source);
      expect(records[0].reads.map((id) => bindings[id].name)).toEqual(['x']);
      expect(records[0].writes).toEqual(records[0].reads);
      expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
    }
  );

  test('destructuring cannot assign through an island to an input or a local', () => {
    const source = 'let y=0\n($x$, y) := (5, 6)';
    const { records, bindings } = inspect(source);
    expect(records[0].reads).toEqual([]);
    expect(records[0].writes.map((id) => bindings[id].name)).toEqual(['x']);
    expect(
      compileEpsil(source, { structured: true, inputs: { x: 'real' } })
    ).toMatchObject({
      kind: 'declined',
      range: records[0].range,
    });
    expect(compileEpsil('let x=0\n' + source, { structured: true }).kind).toBe(
      'declined'
    );
  });

  test('a dollar sign in a comment leaves type diagnostics alone', () => {
    const source = 'function f(x:Comparable){x}';
    const result = compileEpsil(source, { structured: true });
    expect(result.kind).toBe('invalid');
    expect(compileEpsil(source + ' // $', { structured: true })).toEqual(
      result
    );
  });

  test('raw errors retain the enclosing range and the host stays closed', () => {
    const source = 'print(1)\n$\\frac{1}{$';
    expect(compileEpsil(source, { structured: true })).toMatchObject({
      kind: 'invalid',
      message: 'Invalid LaTeX expression.',
      range: [9, source.length],
    });
    expect(compileHostProgram('$1+2$').kind).toBe('invalid');
    expect(compileEpsil('$1+2$').kind).toBe('invalid');
    expect(compileEpsil('print(1)\n$2x$', { structured: true }).kind).toBe(
      'declined'
    );
  });
});

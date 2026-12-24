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
      if (result.kind === 'declined')
        expect(source.slice(...result.range)).toMatch(/^\$.*\$$/s);
    }
  );

  test.each([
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

import { ComputeEngine } from '../../src/compute-engine';
import { checkSource, formatEffectSummary } from '../../src/cli/check';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { epsilCompletions } from '../../src/epsil/completion';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { epsilHover } from '../../src/epsil/hover';
import { documentBindings } from '../../src/epsil/occurrences';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import {
  binderSitesOf,
  resolveLibraryNames,
} from '../../src/epsil/resolve-library-names';
import { createEpsilModuleSession } from '../../src/epsil/modules';
import { epsilSignatureHelp } from '../../src/epsil/signature-help';

// The names of a program and the engine names of its definitions of library
// names (`src/common/program-names.ts`) are paired wherever the engine reads
// a name that the source writes: a label, a key, a capture, an import, a check.

function result(source: string, ce = new ComputeEngine()): string {
  const { value, diagnostics } = executeEpsil(ce, source);
  expect(diagnostics).toEqual([]);
  return value.toString();
}

function codes(source: string): string[] {
  return checkEpsil(new ComputeEngine(), source).diagnostics.map((d) =>
    [d.message[0], d.message[3]].filter(Boolean).join(' ')
  );
}

function withModule(module: string, source: string): string {
  const ce = new ComputeEngine();
  const session = createEpsilModuleSession(ce, {
    resolve: (specifier) => ({ id: specifier.replace('./', '/') }),
    read: (id) => (id === '/m.epsil' ? module : undefined),
  });
  const { diagnostics, resolveImport } = session.prepare(source, {
    url: '/main.epsil',
  });
  expect(diagnostics).toEqual([]);
  const out = executeEpsil(ce, source, { resolveImport, url: '/main.epsil' });
  expect(out.diagnostics).toEqual([]);
  return out.value.toString();
}

const ADD = 'export function Add(a, b) { a * b }\n';

describe('the names that a program writes', () => {
  test('the key of a dictionary shorthand', () => {
    expect(result('function f(List) { {List} }\nf(7).List')).toBe('7');
    expect(result('function f(List) { {List, b: 1} }\nf(7)["List"]')).toBe('7');
  });

  test('a rest capture', () => {
    expect(result('match [1, 2, 3] { [a, ...List] => List }')).toBe(
      result('match [1, 2, 3] { [a, ...rest] => rest }')
    );
  });

  test('a label of a function of an earlier program', () => {
    const ce = new ComputeEngine();
    result('function clamp(x, Max) { min(x, Max) }', ce);
    expect(result('clamp(5, Max: 3)', ce)).toBe('3');
  });

  test('a label of a function with two clauses', () => {
    expect(
      result(
        'function f(0, Max) { Max }\nfunction f(x, Max) { x + Max }\nf(5, Max: 3)'
      )
    ).toBe('8');
  });

  test('a label of an alias', () => {
    expect(
      result('function f(x, Max) { x - Max }\nlet g = f\ng(Max: 3, x: 5)')
    ).toBe('2');
  });

  test('a refused variant is not the function of an earlier program', () => {
    const ce = new ComputeEngine();
    result('function Add(a, b) { a * b }', ce);
    const { value, diagnostics } = executeEpsil(
      ce,
      'type expr = Add(integer, integer) | Lit(integer)\nAdd(1, 2)'
    );
    expect(diagnostics[0].message).toContain('invalid-type-declaration');
    expect(value.toString()).toBe('3');
  });
});

describe('imports of library names', () => {
  test('import all', () => {
    expect(
      withModule(ADD, 'from "./m.epsil" import all\n[Add(2, 3), 2 + 3]')
    ).toBe('[6,5]');
  });

  test('a namespace, also with set notation', () => {
    const module = 'export function area(x) { 2x }\n';
    expect(
      withModule(module, 'import "./m.epsil" as List\n[List::area(3), 1]')
    ).toBe('[6,1]');
    expect(withModule(module, 'import "./m.epsil" as Set\nSet::area(3)')).toBe(
      '6'
    );
  });

  test('a label of an imported function', () => {
    expect(
      withModule(
        'export function clamp(x, Max) { min(x, Max) }\n',
        'from "./m.epsil" import clamp\nclamp(5, Max: 3)'
      )
    ).toBe('3');
  });

  test('two exports of one public name', () => {
    const { diagnostics } = executeEpsil(
      new ComputeEngine(),
      'function Add(a, b) { a * b }\nfunction plus(a, b) { a + b }\nexport Add, plus as Add'
    );
    expect(JSON.stringify(diagnostics)).toContain('duplicate-export');
  });
});

describe('the static checks of a library name', () => {
  test('the same reports as for another name', () => {
    for (const [source, code] of [
      ['const Max = 2\nfunction g() { Max = 3 }', 'constant-assignment'],
      ['function g() { let List = 5\n 2 }\ng()', 'unused-variable'],
      ['function g(x) { match x { Pi => 1 } }', 'pattern-shadows-constant'],
    ]) {
      const other = source.replace(/Max|List/g, 'Zork');
      expect(codes(source).join('\n')).toContain(code);
      expect(codes(source)).toEqual(codes(other));
    }
  });

  test('a bound variable of a library operator', () => {
    const occurrences = (name: string) => {
      const source = `sum(${name}, ${name}, 1, 3)`;
      const ce = new ComputeEngine();
      const [ast] = parseEpsil(source);
      return documentBindings(resolveLibraryNames(ast, source, ce), source, {
        binderSites: (node, isBound, declarationOf) =>
          binderSitesOf(ce, node, source, undefined, isBound, declarationOf),
      }).map((g) => [g.kind, g.occurrences.map((o) => o.start)]);
    };
    expect(occurrences('Max')).toEqual(occurrences('Zrk'));
    expect(result('sum(Max, Max, 1, 3)')).toBe('6');
  });

  test('the command line shows the written names', () => {
    const source = 'function Add(a, b) { a * b }';
    const { effects } = checkSource(source, undefined, { effects: true });
    expect(formatEffectSummary(effects![0], source)).toBe('Add (line 1): pure');
  });

  test('the editor describes the library function of a qualified name', () => {
    const ce = new ComputeEngine();
    result('function Sin(x, extra) { x }', ce);
    const help = (source: string) =>
      JSON.stringify(epsilSignatureHelp(ce, source, source.length));
    expect(help('Sin(')).toContain('extra');
    for (const source of ['std::Sin(', 'std::sin(', 'sin(', '2 |> std::Sin('])
      expect(help(source)).not.toContain('extra');
    const hover = (source: string, offset: number) =>
      JSON.stringify(epsilHover(ce, source, offset));
    expect(hover('Sin(1, 2)', 1)).toContain('extra');
    expect(hover('std::Sin(1)', 6)).not.toContain('extra');
  });

  test('signature help shows the written parameters', () => {
    const ce = new ComputeEngine();
    result('function clamp(x: real, Max: real) -> real { x }', ce);
    const help = JSON.stringify(epsilSignatureHelp(ce, 'clamp(1, ', 9));
    expect(help).toContain('Max: real');
    expect(help).not.toContain('\u02B9');
  });
});

describe('a program reads the same with a library name as with another name', () => {
  // `Q` is the name.
  test.each([
    'let Q = [1, 2, 3]; Q[2] = 5; Q',
    'function f(Q) { Q[2] = 5; Q }; f([1, 2, 3])',
    'let Q = [[1, 2], [3, 4]]; Q[1][2] = 9; Q',
    'let Q = {a: 1}; Q["a"] = 5; Q',
    'let Q = [1, 2, 3]; Q[2] += 5; Q',
    'let Q = [1, 2]; let z = 0; (Q[1], z) := (7, 8); (Q, z)',
    'match [1, 2, 3] { [...Q, z] => (Q, z) }',
    'type T = object{x: real}; let Q = T(x: 3); Q.x = 4; Q.x',
    'match [1, 2, 3] { [a, ... /* c */ Q] => Q }',
    'match 5 { Q if Q > 3 => Q * 2; _ => 0 }',
    'let Q = 3; match 3 { == Q => "yes"; _ => "no" }',
    'let Q = 3; "v {Q} w"',
    'function f(Q: real = 3) { Q }; f() + f(Q: 4)',
    'function f(...Q) { Q }; f(1, 2)',
    'function Q(0) { 1 }; function Q(n) { n * Q(n - 1) }; Q(5)',
    'let z = 0; for Q in 1..4 { z += Q }; z',
    'sum(Q^2, Q in 1..4)',
    'integrate(Q^2, Q, 0, 1)',
    'solve(Q^2 == 4, Q)',
    'let Q = 3; {Q, b: 1}.Q',
  ])('%s', (program) => {
    const read = (name: string) =>
      result(program.replace(/\bQ\b/g, name)).replaceAll(name, 'Q');
    const expected = read('Zork');
    for (const name of ['Max', 'List', 'Add'])
      expect(read(name)).toBe(expected);
  });

  test('completion of the labels of a function of an earlier program', () => {
    const labels = (name: string) => {
      const ce = new ComputeEngine();
      result(`function f(${name}: real, b: real) -> real { b }`, ce);
      return ['f(', `f(${name}: 2, `].map((source) =>
        epsilCompletions(ce, source, source.length).items.map((i) =>
          i.label === name ? 'Q' : i.label
        )
      );
    };
    expect(labels('Max')).toEqual(labels('Zork'));
  });
});

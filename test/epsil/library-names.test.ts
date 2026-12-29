import { operand, operands, operator } from '../../src/math-json/utils';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compute-engine/compilation/compile-expression';
import { STANDARD_LIBRARIES } from '../../src/compute-engine/library/library';
import type { MathJsonExpression } from '../../src/math-json/types';
import { describeName } from '../../src/cli/doc';
import { epsilCompletions } from '../../src/epsil/completion';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import {
  ENGINE_INTERNAL_NAMES,
  GRAMMAR_CONSTRUCTS,
  LITERAL_CONSTRUCTORS,
  RELATION_NOTATIONS,
  canonicalLibraryName,
  epsilLibraryNames,
  epsilNameOf,
  lowercaseSpelling,
} from '../../src/epsil/library-names';
import { OPERATORS } from '../../src/epsil/operators';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { HARD_RESERVED_WORDS } from '../../src/epsil/reserved-words';
import { resolveLibraryNames } from '../../src/epsil/resolve-library-names';
import { serializeEpsil } from '../../src/epsil/serialize-epsil';

//
// The lowercase spellings of the standard library (`sin` for `Sin`, `pi`
// for `Pi`): the spelling table (`library-names.ts`) and the resolution pass
// that gives it meaning (`resolve-library-names.ts`). The pass runs on the
// raw parse tree, so the tests below read the resolved tree directly where
// the question is "what did the name resolve to", and run the program where
// the question is "what does it compute".
//

/** The resolved tree of `source`, without source offsets. */
function resolved(source: string, ce = new ComputeEngine()): unknown {
  const [ast] = parseEpsil(source);
  const program = resolveLibraryNames(ast, source, ce);
  expect(operator(program)).toBe('Program');
  return strip(operands(program).length === 1 ? operand(program, 1)! : program);
}

function strip(node: MathJsonExpression): unknown {
  return JSON.parse(
    JSON.stringify(node).replace(/,"sourceOffsets":\[\d+,\d+\]/g, '')
  );
}

/** The value of `source` as text, on a fresh engine unless one is given. */
function run(source: string, ce = new ComputeEngine()): string {
  return executeEpsil(ce, source).value.toString();
}

/** The codes of the diagnostics of `source` on a fresh engine. */
function codes(source: string): string[] {
  return executeEpsil(new ComputeEngine(), source).diagnostics.map((d) =>
    String(d.message[3])
  );
}

/** The value of `source` as a symbol name (`True`, `False`), or `undefined`
 * when the value is not a symbol. */
function runSymbol(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value.symbol ?? undefined;
}

/** The names of every definition of the standard library, operators and
 * constants alike. */
function standardLibraryNames(): Set<string> {
  const names = new Set<string>();
  for (const library of STANDARD_LIBRARIES) {
    const definitions = library.definitions;
    if (definitions === undefined) continue;
    for (const table of Array.isArray(definitions)
      ? definitions
      : [definitions])
      for (const name of Object.keys(table)) names.add(name);
  }
  return names;
}

describe('the spelling rule', () => {
  test('lowercases the first letter', () => {
    expect(lowercaseSpelling('Sin')).toBe('sin');
    expect(lowercaseSpelling('ArcSin')).toBe('arcSin');
    expect(lowercaseSpelling('IsPrime')).toBe('isPrime');
    expect(lowercaseSpelling('Log10')).toBe('log10');
    expect(lowercaseSpelling('Pi')).toBe('pi');
  });

  test('lowercases a leading run of capitals, keeping the one that starts the next word', () => {
    expect(lowercaseSpelling('GCD')).toBe('gcd');
    expect(lowercaseSpelling('LCM')).toBe('lcm');
    expect(lowercaseSpelling('LUDecomposition')).toBe('luDecomposition');
    expect(lowercaseSpelling('QRDecomposition')).toBe('qrDecomposition');
    expect(lowercaseSpelling('NDSolve')).toBe('ndSolve');
    expect(lowercaseSpelling('DSolve')).toBe('dSolve');
    expect(lowercaseSpelling('NIntegrate')).toBe('nIntegrate');
  });

  test('a name that does not start with a capital has no spelling', () => {
    expect(lowercaseSpelling('e')).toBeUndefined();
    expect(lowercaseSpelling('kg')).toBeUndefined();
    expect(lowercaseSpelling('__unit__')).toBeUndefined();
  });
});

describe('the exclusions', () => {
  test('single-letter names', () => {
    expect(epsilNameOf('D')).toBeUndefined();
    expect(epsilNameOf('N')).toBeUndefined();
  });

  test('operators the language writes as symbols', () => {
    for (const name of [
      'Add',
      'Power',
      'Pipe',
      'Equal',
      'And',
      'Element',
      'Range',
    ])
      expect([name, epsilNameOf(name)]).toEqual([name, undefined]);
  });

  test('hard reserved words', () => {
    for (const name of ['If', 'Match', 'Function', 'Break', 'Continue'])
      expect([name, epsilNameOf(name)]).toEqual([name, undefined]);
  });

  test('`Set` spells `set`', () => {
    expect(epsilNameOf('Set')).toBe('set');
  });

  test('literals, grammar constructs, relation glyphs, internal heads', () => {
    for (const name of [
      'List',
      'Tuple',
      'Dictionary',
      'String',
      'True',
      'False',
      'NaN',
    ])
      expect([name, epsilNameOf(name)]).toEqual([name, undefined]);
    for (const name of [
      'Block',
      'Declare',
      'Which',
      'Typed',
      'Spread',
      'At',
      'Loop',
    ])
      expect([name, epsilNameOf(name)]).toEqual([name, undefined]);
    for (const name of ['Approx', 'Tilde', 'Precedes', 'PlusMinus'])
      expect([name, epsilNameOf(name)]).toEqual([name, undefined]);
    for (const name of [
      'AsFunction',
      'ErrorCode',
      'RuntimeError',
      'Signature',
      'Object',
    ])
      expect([name, epsilNameOf(name)]).toEqual([name, undefined]);
  });

  test('names kept on purpose', () => {
    for (const [name, spelling] of [
      ['Abs', 'abs'],
      ['Sqrt', 'sqrt'],
      ['Exp', 'exp'],
      ['Any', 'any'],
      ['Type', 'type'],
      ['Symbol', 'symbol'],
      ['Complex', 'complex'],
      ['Union', 'union'],
      ['Xor', 'xor'],
      ['Print', 'print'],
      ['Input', 'input'],
      ['Nothing', 'nothing'],
      ['Missing', 'missing'],
      ['GoldenRatio', 'goldenRatio'],
    ])
      expect([name, epsilNameOf(name)]).toEqual([name, spelling]);
  });
});

describe('the spelling table', () => {
  const names = standardLibraryNames();

  test('every hand-curated exclusion names a real library definition', () => {
    const stale: string[] = [];
    for (const set of [
      GRAMMAR_CONSTRUCTS,
      LITERAL_CONSTRUCTORS,
      RELATION_NOTATIONS,
      ENGINE_INTERNAL_NAMES,
    ])
      for (const name of set) if (!names.has(name)) stale.push(name);
    expect(stale).toEqual([]);
  });

  test('every Epsil operator-table name and hard reserved word is excluded', () => {
    for (const op of OPERATORS)
      if (names.has(op.name))
        expect([op.name, epsilNameOf(op.name)]).toEqual([op.name, undefined]);
    for (const spelling of epsilLibraryNames().keys())
      expect(HARD_RESERVED_WORDS.has(spelling)).toBe(false);
  });

  test('no two library names share a spelling, and the reverse map is consistent', () => {
    const seen = new Map<string, string>();
    for (const name of names) {
      const spelling = epsilNameOf(name);
      if (spelling === undefined) continue;
      expect([spelling, seen.get(spelling) ?? name]).toEqual([spelling, name]);
      seen.set(spelling, name);
      expect(canonicalLibraryName(spelling)).toBe(name);
    }
    expect(epsilLibraryNames().size).toBe(seen.size);
  });

  test('the size of the table', () => {
    // The audit of 2026-09-05 counted 499 operators and 45 constants with a
    // spelling, then gave `Any`, `Type`, `Symbol`, `Complex`, `Rational`,
    // `Real`, `Imaginary`, `Color`, `Error` theirs. A change here is a
    // library change; check it against `docs/plans/2026-09-05-epsil-standard-library-lowercase-aliases.md`.
    expect(epsilLibraryNames().size).toBeGreaterThanOrEqual(540);
  });

  test('a spelling names nothing that the engine binds', () => {
    // The spelling is a property of the language: the engine has no `sin`,
    // and the hand-written `print`/`input` aliases are gone. A spelling a
    // fresh engine binds would never resolve to the library name (the
    // engine binding wins in the resolution pass) and must not be in the
    // table, or the serializer would write the library name as it:
    // `ENGINE_BOUND_SPELLINGS` excludes `limits` (the engine's clause type)
    // for that reason.
    const ce = new ComputeEngine();
    for (const spelling of ['sin', 'print', 'input', 'pi', 'map'])
      expect(canonicalLibraryName(spelling)).toBeDefined();
    const bound = [...epsilLibraryNames().keys()].filter(
      (spelling) => ce.lookupDefinition(spelling) !== undefined
    );
    expect(bound).toEqual([]);
    expect(epsilNameOf('Limits')).toBeUndefined();
  });
});

describe('the resolution pass', () => {
  test('a call head', () => {
    expect(resolved('sin(x)')).toEqual({ fn: ['Sin', { sym: 'x' }] });
    expect(run('sin(0)')).toBe('0');
    expect(run('gcd(12, 18)')).toBe('6');
    expect(run('abs(-3)')).toBe('3');
    expect(runSymbol('isPrime(7)')).toBe('True');
    expect(run('luDecomposition([[1, 2], [3, 4]])')).not.toMatch(
      /luDecomposition/
    );
  });

  test('a value-position name (a callback)', () => {
    expect(resolved('map(sin, [0, 1])')).toEqual({
      fn: ['Map', { sym: 'Sin' }, { fn: ['List', { num: '0' }, { num: '1' }] }],
    });
    expect(resolved('xs |> map(sin)')).toEqual({
      fn: ['Pipe', { sym: 'xs' }, { fn: ['Map', { sym: 'Sin' }] }],
    });
    expect(run('map(sin, [0, 1])')).toBe('[0,sin(1)]');
  });

  test('a constant', () => {
    expect(resolved('pi')).toEqual({ sym: 'Pi' });
    // A repeated constant is not a variable: the variable heuristic runs
    // only for an operator that takes a variable operand.
    expect(resolved('[pi, pi]')).toEqual({
      fn: ['List', { sym: 'Pi' }, { sym: 'Pi' }],
    });
    expect(resolved('max(pi, 2 * pi)')).toEqual({
      fn: [
        'Max',
        { sym: 'Pi' },
        { fn: ['Multiply', { num: '2' }, { sym: 'Pi' }] },
      ],
    });
    expect(runSymbol('max(pi, pi) == pi')).toBe('True');
    // The heuristic reads a candidate at a VARIABLE position only: the
    // expansion point of a `Series` is not one.
    expect(resolved('series(x + pi, x, pi, 3)')).toEqual({
      fn: [
        'Series',
        { fn: ['Add', { sym: 'x' }, { sym: 'Pi' }] },
        { sym: 'x' },
        { sym: 'Pi' },
        { num: '3' },
      ],
    });
    expect(resolved('nothing')).toEqual({ sym: 'Nothing' });
    expect(resolved('missing')).toEqual({ sym: 'Missing' });
    expect(resolved('goldenRatio')).toEqual({ sym: 'GoldenRatio' });
    expect(run('sin(pi / 2)')).toBe('1');
  });

  test('both spellings name the same thing', () => {
    expect(runSymbol('sin(1) == Sin(1)')).toBe('True');
    expect(runSymbol('pi == Pi')).toBe('True');
  });

  test('the raw tree keeps what was written', () => {
    const [ast] = parseEpsil('sin(x)');
    expect(strip(operand(ast, 1)!)).toEqual({ fn: ['sin', { sym: 'x' }] });
  });

  test('a program-bound name is not a library name, in every binding form', () => {
    expect(run('let sum = 0; sum + 1')).toBe('1');
    expect(run('const sum = 2; sum + 1')).toBe('3');
    expect(run('function mean(x) { 42 }; mean(7)')).toBe('42');
    expect(run('((count) => count + 1)(1)')).toBe('2');
    expect(run('[1, 2, 3] |> map(count => count * 2)')).toBe('[2,4,6]');
    expect(
      run('let acc = 0; for count in [1, 2] { acc = acc + count }; acc')
    ).toBe('3');
    expect(
      run(
        'let acc = 0; for (count, sum) in [(1, 2)] { acc = count + sum }; acc'
      )
    ).toBe('3');
    expect(run('match (0, 3) { (0, count) => count }')).toBe('3');
    expect(run('if let count = 5 { count }')).toBe('5');
    // A `let` binds its name in the whole program: the use above it names
    // the variable, and is a read before the declaration.
    expect(resolved('mean; let mean = 1')).toEqual({
      fn: [
        'Program',
        { sym: 'mean' },
        {
          fn: [
            'Declare',
            { sym: 'mean' },
            {
              fn: [
                'Dictionary',
                { fn: ['KeyValuePair', { sym: 'value' }, { num: '1' }] },
              ],
            },
          ],
        },
      ],
    });
  });

  test('a `let` binds its name in the whole block (CE-1826)', () => {
    // A function body above the `let` reads the variable, as the
    // interpreter does for a name that the library does not have.
    expect(run('let h = () => mean\nlet mean = 7\nh()')).toBe('7');
    expect(run('function g() { mean }\nlet mean = 7\ng()')).toBe('7');
    expect(run('let h = () => mean(3)\nlet mean = (x) => x + 4\nh()')).toBe(
      '7'
    );
    expect(run('let h = () => pi\nconst pi = 3\nh()')).toBe('3');
    expect(run('let h = () => mean + max\nlet (mean, max) = (1, 2)\nh()')).toBe(
      '3'
    );
    // In a block and in a function body too.
    expect(
      run('do { let h = () => mean(3); let mean = (x) => x + 4; h() }')
    ).toBe('7');
    expect(
      run(
        'function f() { let r = () => mean(3); let mean = (x) => x + 4; r() }\nf()'
      )
    ).toBe('7');
    // The call of a library binder above a `let` of its name is a call of
    // the variable, and binds nothing.
    expect(
      run('let h = () => sum(k, k in 1..3)\nlet sum = (a, b) => 7\nh()')
    ).toBe('7');
    // The initializer reads the library, except in a function literal,
    // which names the binding itself.
    expect(run('let mean = mean([1, 3])\nmean')).toBe('2');
    expect(
      run('let mean = (n) => if n <= 0 { 0 } else { mean(n - 1) }\nmean(2)')
    ).toBe('0');
    // A statement above the `let` is a use before the declaration, as for
    // any name.
    expect(codes('let a = pi\nlet pi = 3')).toEqual([
      'read-before-declaration',
    ]);
    expect(codes('let a = q\nlet q = 3')).toEqual(['read-before-declaration']);
    // An assignment declares nothing: its target keeps its name, and the
    // reads name the library.
    expect(codes('mean = 5')).toEqual(['assignment-to-undeclared-variable']);
    expect(codes('mean += 1')).toEqual(['assignment-to-undeclared-variable']);
    expect(resolved('mean = 5; mean')).toEqual({
      fn: [
        'Program',
        { fn: ['Assign', { sym: 'mean' }, { num: '5' }] },
        { sym: 'Mean' },
      ],
    });
  });

  test('a variable a binder operator binds is not a library name', () => {
    // `Sum` declares its index through the engine's binding-site selector;
    // the pass reads that selector, so `count` is the index, not `Count`.
    expect(run('sum(count^2, count in 1..3)')).toBe('14');
    expect(resolved('integrate(count^2, count)')).toEqual({
      fn: [
        'Integrate',
        { fn: ['Power', { sym: 'count' }, { num: '2' }] },
        { sym: 'count' },
      ],
    });
    expect(resolved('forAll(count in integers, count > 0)')).toEqual({
      fn: [
        'ForAll',
        { fn: ['Element', { sym: 'count' }, { sym: 'Integers' }] },
        { fn: ['Greater', { sym: 'count' }, { num: '0' }] },
      ],
    });
  });

  test('a variable an operator takes as a plain operand is not a library name', () => {
    // `Limit`, `Solve`, and the `{x, 2}` order form of `D` declare no
    // binding site for their variable; the pass applies the rule the
    // engine's `Limit` handler applies — a symbol operand that also occurs
    // as a value in another operand is the variable.
    expect(resolved('limit(count^2, count, 0)')).toEqual({
      fn: [
        'Limit',
        { fn: ['Power', { sym: 'count' }, { num: '2' }] },
        { sym: 'count' },
        { num: '0' },
      ],
    });
    expect(resolved('D(count^3, {count, 2})')).toEqual({
      fn: [
        'D',
        { fn: ['Power', { sym: 'count' }, { num: '3' }] },
        { fn: ['Set', { sym: 'count' }, { num: '2' }] },
      ],
    });
    expect(resolved('solve(sum^2 == 4, sum)')).toEqual({
      fn: [
        'Solve',
        {
          fn: [
            'Equal',
            { fn: ['Power', { sym: 'sum' }, { num: '2' }] },
            { num: '4' },
          ],
        },
        { sym: 'sum' },
      ],
    });
    // Operators that take their variables as `any`: the variable list of a
    // `JacobianMatrix`, the parameter and variable specs of a `FindFit`.
    expect(resolved('jacobianMatrix(sin^2, [sin])')).toEqual({
      fn: [
        'JacobianMatrix',
        { fn: ['Power', { sym: 'sin' }, { num: '2' }] },
        { fn: ['List', { sym: 'sin' }] },
      ],
    });
    expect(resolved('findFit(data, sum * t, [sum], [t])')).toEqual({
      fn: [
        'FindFit',
        { sym: 'data' },
        { fn: ['Multiply', { sym: 'sum' }, { sym: 't' }] },
        { fn: ['List', { sym: 'sum' }] },
        { fn: ['List', { sym: 't' }] },
      ],
    });
    // A fit's trailing operand is a variable only when it is a bare
    // symbol: a trailing data list is data.
    expect(resolved('linearRegression([pi, 2 * pi], [pi, 2 * pi])')).toEqual({
      fn: [
        'LinearRegression',
        {
          fn: [
            'List',
            { sym: 'Pi' },
            { fn: ['Multiply', { num: '2' }, { sym: 'Pi' }] },
          ],
        },
        {
          fn: [
            'List',
            { sym: 'Pi' },
            { fn: ['Multiply', { num: '2' }, { sym: 'Pi' }] },
          ],
        },
      ],
    });
    // An operator named like an `Object.prototype` property does not reach
    // the prototype.
    const ce = new ComputeEngine();
    ce.declare('constructor', '(number) -> number');
    expect(resolved('constructor(1)', ce)).toEqual({
      fn: ['constructor', { num: '1' }],
    });
    // A name used as a call head in the same call is a function, not a
    // variable: both `sin` here are the sine.
    expect(resolved('map(sin, [sin(1)])')).toEqual({
      fn: [
        'Map',
        { sym: 'Sin' },
        { fn: ['List', { fn: ['Sin', { num: '1' }] }] },
      ],
    });
  });

  test('the variable of a polynomial root is bound', () => {
    // `pi` is the variable of the polynomial, not the constant.
    const root = resolved('polynomialRoot(pi^3 - 2, pi, 1)') as {
      fn: unknown[];
    };
    expect(root.fn[0]).toBe('PolynomialRoot');
    expect(JSON.stringify(root.fn)).not.toContain('Pi');
  });

  test('an iterator clause binds its variable from its own clause onward', () => {
    // The first clause's collection is read in the enclosing scope, where
    // `pi` is the constant; the second clause then binds `pi`.
    expect(resolved('Comprehension(k, k in [pi], pi in [1, 2])')).toEqual({
      fn: [
        'Comprehension',
        { sym: 'k' },
        { fn: ['Element', { sym: 'k' }, { fn: ['List', { sym: 'Pi' }] }] },
        {
          fn: [
            'Element',
            { sym: 'pi' },
            { fn: ['List', { num: '1' }, { num: '2' }] },
          ],
        },
      ],
    });
  });

  test('a parallel loop and comprehension bind their variables', () => {
    // `parallel for` binds its variable as `for` does: in the body, `pi` is
    // the loop variable, not the constant.
    expect(resolved('[pi parallel for pi in [1, 2]]')).toEqual({
      fn: [
        'ParallelComprehension',
        { sym: 'pi' },
        {
          fn: [
            'Element',
            { sym: 'pi' },
            { fn: ['List', { num: '1' }, { num: '2' }] },
          ],
        },
      ],
    });
    const loop = resolved('parallel for pi in [1, 2] { s += pi }') as {
      fn: unknown[];
    };
    expect(loop.fn[0]).toBe('ParallelLoop');
    expect(JSON.stringify(loop.fn[1])).not.toContain('Pi');
  });

  test('a verbatim callee borrows nothing from the library', () => {
    // `` `integrate` `` is the raw symbol, not `Integrate`, so it binds no
    // variable: both `sin` are the sine.
    expect(resolved('`integrate`(sin(0), sin)')).toEqual({
      fn: ['integrate', { fn: ['Sin', { num: '0' }] }, { sym: 'Sin' }],
    });
  });

  test('the binder operators of the standard library', () => {
    // The pass learns an operator's bound variables from its binding-site
    // selector. This pins which operators declare one, so an operator that
    // gains a selector (or loses it) shows up here: add a case above for a
    // new binder, since a bound variable that spells a library name would
    // otherwise resolve to the library.
    const ce = new ComputeEngine();
    const binders = [...ce.contextStack[0].lexicalScope.bindings]
      .filter(
        ([, def]) =>
          'operator' in def && def.operator.bindingSites !== undefined
      )
      .map(([name]) => name)
      .sort();
    expect(binders).toEqual([
      'CircularIntegrate',
      'Comprehension',
      'ContourIntegrate',
      'D',
      'Exists',
      'ExistsUnique',
      'ForAll',
      'Integrate',
      'Loop',
      'ND',
      'NDSolveFunction',
      'NIntegrate',
      'NLimit',
      'NotExists',
      'NotForAll',
      'ParallelComprehension',
      'ParallelLoop',
      'PolynomialRoot',
      'Product',
      'Series',
      'Sum',
    ]);
  });

  test('contour integration binds a variable that spells a library constant', () => {
    const ce = new ComputeEngine();
    const result = executeEpsil(
      ce,
      'contourIntegrate(1/pi, pi, circleContour(0, 2))'
    );
    expect(result.value.N().im).toBeCloseTo(2 * Math.PI, 11);
  });

  test('an engine-bound name is not a library name', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let mean = 5');
    expect(run('mean * 2', ce)).toBe('10');
    ce.declare('sum', 'integer');
    ce.assign('sum', 7);
    expect(run('sum + 1', ce)).toBe('8');
    // The lowercase library values `e`, `i` and the units were never
    // spellings; they resolve as they always did.
    expect(run('i^2')).toBe('-1');
    expect(run('let e = 3; e^2')).toBe('9');
  });

  test('a free library name is the library definition', () => {
    // `mean` alone is the `Mean` function: `mean + 1` is a type error, not a
    // sum with an unknown number (the documented behavior; declare the
    // variable first).
    const result = executeEpsil(new ComputeEngine(), 'mean + 1');
    expect(result.value.operator).toBe('Error');
    expect(result.diagnostics.map((d) => d.message[0])).toContain(
      'static-type-error'
    );
  });

  test('a name with no spelling is an unknown call, with the library name suggested', () => {
    for (const [source, name, suggestion] of [
      ['add(1, 2)', 'add', 'Add'],
      ['list(1)', 'list', 'List'],
      ['d(x)', 'd', 'D'],
    ]) {
      const result = executeEpsil(new ComputeEngine(), source);
      expect(result.value.operator).toBe(name);
      expect(result.diagnostics.map((d) => d.message)).toEqual([
        ['unknown-function', name, suggestion],
      ]);
    }
  });

  test('a did-you-mean suggestion is spelled in lowercase', () => {
    const result = executeEpsil(new ComputeEngine(), 'lenght([1, 2])');
    expect(result.diagnostics.map((d) => d.message)).toEqual([
      ['unknown-function', 'lenght', 'length'],
    ]);
  });

  test('the verbatim form names the raw symbol, with no suggestion', () => {
    const result = executeEpsil(new ComputeEngine(), '`sin`(2)');
    expect(result.value.operator).toBe('sin');
    expect(result.diagnostics).toEqual([]);
  });

  test('the compiled lane', () => {
    const ce = new ComputeEngine();
    const source = 'sin(x) + pi';
    const expr = ce.box(resolveLibraryNames(parseEpsil(source)[0], source, ce));
    expect(expr.op1.json).toEqual(['Add', ['Sin', 'x'], 'Pi']);
    expect(compile(expr)?.run?.({ x: 0 })).toBeCloseTo(Math.PI, 12);
  });
});

describe('the serializer', () => {
  // The serializer writes the Epsil spelling of a library name, in call
  // position and in value position, so a printed program is in the style
  // of the language and the resolution pass reads it back to the same
  // tree. The MathJSON name is kept where the spelling would read back as
  // something else: written in the expression (every binding form writes
  // the name it binds), bound outside it (`isBound`), or when the caller
  // asks for MathJSON names.
  test('a library name is written with its spelling', () => {
    expect(serializeEpsil(['Sin', 'x'])).toBe('sin(x)');
    expect(serializeEpsil(['Map', 'Sin', 'xs'])).toBe('map(sin, xs)');
    expect(serializeEpsil('Pi')).toBe('pi');
    expect(serializeEpsil(['IsPrime', 7])).toBe('isPrime(7)');
    expect(serializeEpsil(['GCD', 12, 18])).toBe('gcd(12, 18)');
    expect(serializeEpsil(['Add', ['Sin', 'x'], 1])).toBe('sin(x) + 1');
  });

  test('a name with no spelling keeps its MathJSON name', () => {
    // `Range` is the `..` operator, `Limits` is a type the engine binds, and
    // `Total` merely looks like a library name.
    expect(serializeEpsil(['Range', 1, 'n'])).toBe('Range(1, n)');
    expect(serializeEpsil(['Limits', 'k', 1, 2])).toBe('Limits(k, 1, 2)');
    expect(serializeEpsil(['Total', 'xs'])).toBe('Total(xs)');
  });

  test('a spelling the expression writes keeps the MathJSON name', () => {
    // `let sin = 3` binds `sin`: printing `Sin(x)` as `sin(x)` would call
    // the local. The check is by written name, so the `let` after the call
    // and a binding in a sibling scope count too — the MathJSON name reads
    // back the same either way.
    const declared: MathJsonExpression = [
      'Program',
      ['Declare', 'sin', ['Dictionary', ['KeyValuePair', 'value', 3]]],
      ['Sin', 'x'],
    ];
    expect(serializeEpsil(declared)).toBe('let sin = 3\nSin(x)');
    const parameter: MathJsonExpression = [
      'Function',
      ['Add', ['Sin', 'x'], 'Pi'],
      'pi',
    ];
    expect(serializeEpsil(parameter)).toBe('Function(sin(x) + Pi, pi)');
    const loop: MathJsonExpression = [
      'Loop',
      ['Add', 'Pi', 1],
      ['Element', 'pi', 'xs'],
    ];
    expect(serializeEpsil(loop)).toBe('Loop(Pi + 1, pi in xs)');
    const nested: MathJsonExpression = [
      'Program',
      ['Sin', 'x'],
      [
        'Block',
        ['Declare', 'sin', ['Dictionary', ['KeyValuePair', 'value', 3]]],
        'sin',
      ],
    ];
    expect(serializeEpsil(nested)).toBe('Sin(x)\ndo {let sin = 3; sin}');
  });

  test('a name a match pattern binds keeps the MathJSON name', () => {
    // A pattern encodes its binding as `_pi`; the body's `Pi` must not be
    // printed as the pattern variable.
    expect(serializeEpsil(['Match', 0, ['MatchCase', '_pi', 'Pi']])).toBe(
      'match 0 {\n  pi => Pi\n}'
    );
    expect(
      serializeEpsil([
        'Match',
        'xs',
        ['MatchCase', ['List', '_a', '___length'], ['Length', 'length']],
      ])
    ).toBe('match xs {\n  [a, ...length] => Length(length)\n}');
    expect(serializeEpsil(['Match', 0, ['MatchCase', '_a', 'Pi']])).toBe(
      'match 0 {\n  a => pi\n}'
    );
  });

  test('a boolean dictionary value is not a name', () => {
    // A `{dict}` value can be a raw JS boolean, at the top level or inside
    // an array value (a list); the written-name walk skips both (it reached
    // `'sym' in true` before).
    expect(
      serializeEpsil([
        'Add',
        'Pi',
        { dict: { ok: true, flags: [true, false] } },
      ] as unknown as MathJsonExpression)
    ).toBe('pi + {"ok": True, "flags": [True, False]}');
  });

  test('a repeated constant reads back as the constant', () => {
    const ce = new ComputeEngine();
    for (const [expr, expected] of [
      [['List', 'Pi', 'Pi'], { fn: ['List', { sym: 'Pi' }, { sym: 'Pi' }] }],
      [
        ['Series', ['Add', 'x', 'Pi'], 'x', 'Pi', 3],
        {
          fn: [
            'Series',
            { fn: ['Add', { sym: 'x' }, { sym: 'Pi' }] },
            { sym: 'x' },
            { sym: 'Pi' },
            { num: '3' },
          ],
        },
      ],
      [
        ['Max', 'Pi', ['Multiply', 2, 'Pi']],
        {
          fn: [
            'Max',
            { sym: 'Pi' },
            { fn: ['Multiply', { num: '2' }, { sym: 'Pi' }] },
          ],
        },
      ],
    ] as [MathJsonExpression, unknown][]) {
      const source = serializeEpsil(expr);
      const [ast] = parseEpsil(source);
      expect([
        source,
        strip(operand(resolveLibraryNames(ast, source, ce), 1)!),
      ]).toEqual([source, expected]);
    }
  });

  test('a library name the expression binds keeps its spelling', () => {
    // `let Pi = 3; f(Pi) = Pi; f(4)` binds the user's own `Pi`: respelling
    // the `let` to `pi` but not the parameter made `f(4)` read the outer
    // binding (3 instead of 4). A bound library name is written as is.
    const source = 'let Pi = 3\nf(Pi) = Pi\nf(4)';
    const [ast] = parseEpsil(source);
    const text = serializeEpsil(ast);
    expect(text).toBe('let Pi = 3\nf(Pi) = Pi\nf(4)');
    expect(run(text)).toBe('4');
    // The variable operand of a binder, a loop index, a pattern.
    expect(serializeEpsil(['D', ['Power', 'Pi', 2], 'Pi'])).toBe(
      'D(Pi ^ 2, Pi)'
    );
    expect(serializeEpsil(['Sum', 'Pi', ['Element', 'Pi', 'xs']])).toBe(
      'sum(Pi, Pi in xs)'
    );
    expect(serializeEpsil(['Match', 0, ['MatchCase', '_Pi', 'Pi']])).toBe(
      'match 0 {\n  Pi => Pi\n}'
    );
    // A quantifier binds operand 0, not its predicate.
    expect(serializeEpsil(['ForAll', 'Pi', ['Greater', 'Pi', 0]])).toBe(
      'forAll(Pi, Pi > 0)'
    );
    expect(serializeEpsil(['Exists', 'Pi', ['Less', 'Pi', 0]])).toBe(
      'exists(Pi, Pi < 0)'
    );
    // An underscore outside a pattern is part of the name: `_pi` binds
    // nothing, so `Pi` is still spelled `pi`.
    expect(serializeEpsil(['Add', '_pi', 'Pi'])).toBe('_pi + pi');
  });

  test('a name bound outside the expression keeps the MathJSON name', () => {
    const isBound = (name: string) => name === 'sin';
    expect(serializeEpsil(['Sin', 'x'], { isBound })).toBe('Sin(x)');
    expect(serializeEpsil(['Cos', 'x'], { isBound })).toBe('cos(x)');
  });

  test('the caller can ask for MathJSON names', () => {
    expect(serializeEpsil(['Sin', 'x'], { libraryNames: 'mathjson' })).toBe(
      'Sin(x)'
    );
    expect(serializeEpsil('Pi', { libraryNames: 'mathjson' })).toBe('Pi');
  });

  test('the CLI keeps the MathJSON name of a name the session binds', () => {
    // The REPL prints a result with the engine's `lookupDefinition` as
    // `isBound`, so after `let sin = 3` in an earlier cell a result `Sin(x)`
    // is not printed as a call of the local.
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let sin = 3');
    const isBound = (name: string) => ce.lookupDefinition(name) !== undefined;
    expect(serializeEpsil(['Sin', 'x'], { isBound })).toBe('Sin(x)');
    expect(serializeEpsil(['Cos', 'x'], { isBound })).toBe('cos(x)');
  });

  test('every spelling reads back to its library name', () => {
    // The drift guard over the whole table: a library name written with its
    // spelling, parsed, and resolved is the library name again — in call
    // position and in value position. A spelling the parser reads as
    // something else (a keyword, an operator) would surface here.
    const ce = new ComputeEngine();
    const failures: string[] = [];
    for (const [spelling, name] of epsilLibraryNames()) {
      for (const expr of [[name, 'x'], name] as MathJsonExpression[]) {
        // A head with a surface form of its own (`Rational(x)` is the number
        // `x`) is not written as a call, on either spelling.
        if (
          !serializeEpsil(expr, { libraryNames: 'mathjson' }).startsWith(name)
        )
          continue;
        const source = serializeEpsil(expr);
        if (!source.startsWith(spelling)) {
          failures.push(`${name}: written ${JSON.stringify(source)}`);
          continue;
        }
        const [ast, diagnostics] = parseEpsil(source);
        if (diagnostics.some((d) => d.severity === 'error')) {
          failures.push(`${name}: ${source} does not parse`);
          continue;
        }
        const back = strip(operand(resolveLibraryNames(ast, source, ce), 1)!);
        const expected = Array.isArray(expr)
          ? { fn: [name, { sym: 'x' }] }
          : { sym: name };
        if (JSON.stringify(back) !== JSON.stringify(expected))
          failures.push(
            `${name}: ${source} reads back as ${JSON.stringify(back)}`
          );
      }
    }
    expect(failures).toEqual([]);
  });
});

describe('the tools', () => {
  const ce = new ComputeEngine();

  test('`epsil doc` and the hover describe the library name behind a spelling', () => {
    const entry = describeName(ce, 'sin');
    expect(entry?.id).toBe('Sin');
    expect(entry?.epsilName).toBe('sin');
    expect(describeName(ce, 'Sin')?.epsilName).toBe('sin');
    expect(describeName(ce, 'Add')?.epsilName).toBeUndefined();
    expect(describeName(ce, 'add')).toBeUndefined();
  });

  // CE-1811: a library description can write a paragraph as several
  // wrapped lines. The editor shows the first paragraph as the summary of a
  // name, so the lines are joined.
  test('the wrapped lines of a library description are one paragraph', () => {
    const findRoot = describeName(ce, 'FindRoot')?.description ?? [];
    expect(findRoot[0]).toMatch(
      /^FindRoot\(equations, params\): numerically find parameter values that zero the residuals\. .* iterations\}\.$/
    );
    expect(findRoot).toHaveLength(4);
    // One paragraph per element is kept.
    expect(describeName(ce, 'Join')?.description).toHaveLength(5);
    expect(describeName(ce, 'N')?.description).toHaveLength(3);
    expect(describeName(ce, 'Random')?.description).toHaveLength(4);
    // A string is one paragraph.
    expect(describeName(ce, 'Sin')?.description).toHaveLength(1);

    const item = epsilCompletions(ce, 'findRoo', 7).items.find(
      (i) => i.label === 'findRoot'
    );
    expect(item?.documentation).toBe(item?.description?.[0]);
    expect(item?.documentation).toMatch(/iterations\}\.$/);
  });

  // The rule that joins the lines reads the end of each line, so the lines
  // of the definitions are checked: a line break after `:` or `)` inside a
  // sentence would split a paragraph, and an item with no end punctuation
  // would be joined to the next item.
  test('the lines of a library description give the intended paragraphs', () => {
    const split: string[] = [];
    const merged: string[] = [];
    for (const [name, def] of ce.contextStack[0].lexicalScope.bindings) {
      const base = 'operator' in def ? def.operator : def.value;
      const lines = base?.description;
      if (!Array.isArray(lines)) continue;
      for (let i = 0; i < lines.length - 1; i++) {
        const line = lines[i].trimEnd();
        const next = lines[i + 1];
        if (/[:)]$/.test(line) && /^[a-z`(]/.test(next)) split.push(name);
        // An item starts with a form of the call and a colon
        // (`N(expr, precision): …`).
        if (
          !/[.:!?)]$/.test(line) &&
          next.startsWith(`${name}(`) &&
          /^\w+\(.*?\)+: /.test(next)
        )
          merged.push(name);
      }
    }
    expect(split).toEqual([]);
    expect(merged).toEqual([]);
  });

  test('the generated library page lists both spellings', () => {
    const page = readFileSync(
      join(__dirname, '../../src/epsil/docs/library.md'),
      'utf8'
    );
    expect(page).toContain('| `sin` | `Sin` |');
    expect(page).toContain('| `pi` | `Pi` |');
    expect(page).toContain('| — | `Add` |');
    expect(page).not.toContain('Lowercase alias for');
  });
});

describe('A unit symbol in a unit operand keeps its name', () => {
  // `min` (minute), `lb` (pound) and `arcsec` (arcsecond) are also library
  // spellings (`Min`, `Lb`, `Arcsec`).
  test('the unit operand of quantity', () => {
    expect(run('quantity(121, min)')).toBe('121 min');
    expect(run('quantity(3, lb)')).toBe('3 lb');
    expect(run('quantity(2, h) + quantity(1, min)')).toBe(
      'quantity(121/60, h)'
    );
  });

  test('a compound unit', () => {
    expect(run('quantity(1, km/min)')).toBe('1 km/min');
    expect(
      run('unitConvert(quantity(42.195, km) / quantity(121, min), "km/h")')
    ).toBe('20.923140495867768595 km/h');
  });

  test('the other unit functions', () => {
    expect(run('unitConvert(quantity(2, h), min)')).toBe('120 min');
    expect(resolved('isCompatibleUnit(lb, min)')).toEqual({
      fn: ['IsCompatibleUnit', { sym: 'lb' }, { sym: 'min' }],
    });
    expect(resolved('unitDimension(arcsec)')).toEqual({
      fn: ['UnitDimension', { sym: 'arcsec' }],
    });
  });

  test('a named argument and a qualified call', () => {
    expect(run('quantity(121, unit: min)')).toBe('121 min');
    expect(run('quantity(unit: min, magnitude: 121)')).toBe('121 min');
    expect(run('std::quantity(121, min)')).toBe('121 min');
    expect(run('std::unitConvert(quantity(2, h), min)')).toBe('120 min');
    // The magnitude is not a unit operand.
    expect(run('quantity(magnitude: min(3, 4), unit: m)')).toBe('3 m');
  });

  test('a program function with the name of a unit function', () => {
    // The second operand is the function `min`, not the unit.
    expect(run('let Quantity = (x, f) => f(x, 4); Quantity(3, min)')).toBe('3');
    // The lowercase spelling is the library function: the program binds only
    // the name that it writes.
    expect(run('let Quantity = (x, f) => f(x, 4); quantity(3, min)')).toBe(
      '3 min'
    );
    // The same with the function bound by an earlier execution.
    const cells = new ComputeEngine();
    run('let Quantity = (x, f) => f(x, 4)', cells);
    expect(run('Quantity(3, min)', cells)).toBe('3');
    // A call head named like an `Object.prototype` property does not reach
    // the prototype.
    const ce = new ComputeEngine();
    ce.declare('constructor', '(number) -> number');
    expect(resolved('constructor(min(1, 2))', ce)).toEqual({
      fn: ['constructor', { fn: ['Min', { num: '1' }, { num: '2' }] }],
    });
  });

  test('a library call in the magnitude or outside a unit operand', () => {
    expect(run('quantity(min(3, 4), m)')).toBe('3 m');
    expect(resolved('[min, quantity(1, min)]')).toEqual({
      fn: [
        'List',
        { sym: 'Min' },
        { fn: ['Quantity', { num: '1' }, { sym: 'min' }] },
      ],
    });
  });
});

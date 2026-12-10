import { ComputeEngine } from '../../../src/compute-engine';
import type { ParseDiagnostic } from '../../../src/compute-engine';

/**
 * Opt-in parse diagnostics: `ce.parse(latex, { diagnostics: true })` attaches a
 * `parseDiagnostics` array to the top-level result flagging charitable parse
 * decisions (undeclared symbols, application-like juxtaposition read as
 * multiply, discarded `%` comments, trailing noise dropped by recovery).
 *
 * These are additive metadata — enabling the flag never changes parse output.
 *
 * Note (ratified acceptable noise): every occurrence of an undeclared symbol
 * fires `undeclared-symbol`, including plain variables like `x` in `x + 1`.
 * Consumers pre-declare their legitimate symbols before parsing. The diagnostics
 * helper parses each input in a fresh lexical scope.
 */

const diagnosticsEngine = new ComputeEngine();

function diags(
  latex: string,
  opts: Record<string, unknown> = {}
): ReadonlyArray<ParseDiagnostic> {
  const ce = diagnosticsEngine;
  ce.pushScope();
  try {
    const e = ce.parse(latex, { diagnostics: true, ...opts });
    return e.parseDiagnostics ?? [];
  } finally {
    ce.popScope();
  }
}

function byCode(
  ds: ReadonlyArray<ParseDiagnostic>,
  code: string
): ParseDiagnostic[] {
  return ds.filter((d) => d.code === code);
}

describe('motivation-table rows', () => {
  test('x(3) — undeclared symbol + juxtaposition-as-multiply', () => {
    const ds = diags('x(3)');
    const undeclared = byCode(ds, 'undeclared-symbol');
    expect(undeclared.some((d) => d.detail?.name === 'x')).toBe(true);

    const jux = byCode(ds, 'juxtaposition-as-multiply');
    expect(jux).toHaveLength(1);
    expect(jux[0].detail).toMatchObject({ name: 'x', declaredAs: 'unknown' });
  });

  test('\\mathrm{Frobnicate}(x) — undeclared symbol + juxtaposition', () => {
    const ds = diags('\\mathrm{Frobnicate}(x)');
    const undeclared = byCode(ds, 'undeclared-symbol');
    // Both the head `Frobnicate` and the argument `x` are undeclared.
    expect(undeclared.some((d) => d.detail?.name === 'Frobnicate')).toBe(true);
    expect(undeclared.some((d) => d.detail?.name === 'x')).toBe(true);

    const jux = byCode(ds, 'juxtaposition-as-multiply');
    expect(jux).toHaveLength(1);
    expect(jux[0].detail).toMatchObject({
      name: 'Frobnicate',
      declaredAs: 'unknown',
    });
  });

  test('multi-token symbol span covers the whole \\mathrm{…} construct', () => {
    const latex = '\\mathrm{Frobnicate}';
    const ds = diags(latex);
    const d = byCode(ds, 'undeclared-symbol').find(
      (x) => x.detail?.name === 'Frobnicate'
    )!;
    expect(d).toBeDefined();
    // The span is more than a single token wide.
    expect(d.end - d.start).toBeGreaterThan(1);
  });

  test('\\mathrm{Eigenvalues}\\begin{pmatrix}…\\end{pmatrix} — declaredAs:function', () => {
    const ds = diags(
      '\\mathrm{Eigenvalues}\\begin{pmatrix}2&1\\\\1&2\\end{pmatrix}'
    );
    const jux = byCode(ds, 'juxtaposition-as-multiply');
    expect(jux).toHaveLength(1);
    expect(jux[0].detail).toMatchObject({
      name: 'Eigenvalues',
      declaredAs: 'function',
    });
    // Eigenvalues is a registered function → NOT undeclared.
    expect(byCode(ds, 'undeclared-symbol')).toHaveLength(0);
  });

  test('2 + 2 % + 100 — comment-discarded with correct length and original-input span', () => {
    const latex = '2 + 2 % + 100';
    const ds = diags(latex);
    const comment = byCode(ds, 'comment-discarded');
    expect(comment).toHaveLength(1);
    const c = comment[0];
    expect(c.detail?.discardedLength).toBe(7);
    // Span is in ORIGINAL-INPUT coordinates: slicing reproduces the discarded
    // text (`%` through end of line).
    expect(latex.slice(c.start, c.end)).toBe('% + 100');
  });
});

describe('additive: no output change, absent when flag omitted', () => {
  const rows = [
    'x(3)',
    '\\mathrm{Frobnicate}(x)',
    '\\mathrm{Eigenvalues}\\begin{pmatrix}2&1\\\\1&2\\end{pmatrix}',
    '2 + 2 % + 100',
  ];

  test('parseDiagnostics is undefined when the flag is omitted', () => {
    const ce = new ComputeEngine();
    for (const row of rows)
      expect(ce.parse(row).parseDiagnostics).toBeUndefined();
  });

  test('parse output (JSON) is identical with and without the flag', () => {
    const ce = new ComputeEngine();
    for (const row of rows) {
      const withOff = JSON.stringify(ce.parse(row).json);
      const withOn = JSON.stringify(ce.parse(row, { diagnostics: true }).json);
      expect(withOn).toBe(withOff);
    }
  });

  test('flag on with a clean input yields a present-but-empty array', () => {
    // `\pi` is declared; `2\pi` is `2·Pi` but neither symbol is undeclared and
    // the shape (number followed by symbol) is not application-like.
    const ce = new ComputeEngine();
    expect(ce.parse('\\pi', { diagnostics: true }).parseDiagnostics).toEqual(
      []
    );
    expect(ce.parse('2\\pi', { diagnostics: true }).parseDiagnostics).toEqual(
      []
    );
  });
});

describe('interned-instance non-pollution', () => {
  test('a diagnostics parse of a value that folds to an interned number does not leak', () => {
    const ce = new ComputeEngine();
    // `2 + 2 % + 100` canonicalizes to the number 4, which the engine may
    // intern/share. The diagnostic must attach to a fresh instance.
    const p = ce.parse('2 + 2 % + 100', { diagnostics: true });
    expect(p.parseDiagnostics?.length).toBeGreaterThan(0);

    // A subsequent parse / number construction of the same value must NOT see
    // the diagnostics.
    expect(ce.parse('4').parseDiagnostics).toBeUndefined();
    expect(ce.number(4).parseDiagnostics).toBeUndefined();
  });

  test('a diagnostics parse of a bare interned integer does not leak', () => {
    const ce = new ComputeEngine();
    const p = ce.parse('4 % tail', { diagnostics: true });
    expect(byCode(p.parseDiagnostics ?? [], 'comment-discarded')).toHaveLength(
      1
    );
    expect(ce.number(4).parseDiagnostics).toBeUndefined();
    expect(ce.parse('4').parseDiagnostics).toBeUndefined();
  });

  test('a diagnostics parse of a constant symbol does not leak onto the shared constant', () => {
    const ce = new ComputeEngine();
    const p = ce.parse('\\pi % tail', { diagnostics: true });
    expect(byCode(p.parseDiagnostics ?? [], 'comment-discarded')).toHaveLength(
      1
    );
    expect(ce.parse('\\pi').parseDiagnostics).toBeUndefined();
    expect(ce.symbol('Pi').parseDiagnostics).toBeUndefined();
  });
});

describe('canonical:false still emits parse-time diagnostics', () => {
  test('codes 1 & 2 fire under { canonical: false }', () => {
    const ds = diags('x(3)', { canonical: false });
    expect(
      byCode(ds, 'undeclared-symbol').some((d) => d.detail?.name === 'x')
    ).toBe(true);
    expect(byCode(ds, 'juxtaposition-as-multiply')).toHaveLength(1);
  });
});

describe('comment escaping', () => {
  test('escaped \\% does not fire comment-discarded', () => {
    const ds = diags('50\\% + x');
    expect(byCode(ds, 'comment-discarded')).toHaveLength(0);
  });
});

describe('recovered (trailing noise)', () => {
  test('trailing sentence punctuation dropped by recovery fires `recovered`', () => {
    const ds = diags('x^2.');
    const rec = byCode(ds, 'recovered');
    expect(rec).toHaveLength(1);
    expect(rec[0].detail?.skipped).toBe('.');
  });

  test('recovered span reproduces the exact (untrimmed) skipped tail (D2)', () => {
    const latex = 'x^2.  ';
    const rec = byCode(diags(latex), 'recovered');
    expect(rec).toHaveLength(1);
    // `latex.slice(start, end)` must equal `detail.skipped`, including trailing
    // whitespace.
    expect(latex.slice(rec[0].start, rec[0].end)).toBe(rec[0].detail?.skipped);
    expect(rec[0].detail?.skipped).toBe('.  ');
  });
});

describe('bound variables do not fire undeclared-symbol (A1)', () => {
  const undeclaredNames = (latex: string): string[] =>
    byCode(diags(latex), 'undeclared-symbol').map(
      (d) => d.detail?.name as string
    );

  test('sum index is bound; only the free bound `n` fires', () => {
    // `i` is the imaginary unit (declared); use `j` to exercise a genuinely
    // free-looking index that must nonetheless be recognized as bound.
    expect(undeclaredNames('\\sum_{j=1}^{n} j')).toEqual(['n']);
  });

  test('product index is fully bound (no fire)', () => {
    // Both the subscript `k=1` reference and the body `k` are bound: two
    // genuine reference sites, both pruned (not a speculative duplicate).
    expect(undeclaredNames('\\prod_{k=1}^{5} k')).toEqual([]);
  });

  test('integral differential (dummy) variable is bound; bounds stay free', () => {
    expect(undeclaredNames('\\int_0^1 x^2 \\, dx')).toEqual([]);
    // `a`, `b` are free bounds and must still fire; `x` (the dummy) must not.
    expect(undeclaredNames('\\int_a^b x \\, dx').sort()).toEqual(['a', 'b']);
  });

  test('integral differential inside a term of a sum is bound in the integrand only', () => {
    // `dx` is in the first term, so `+ 1` and `+ x` are added to the
    // integral. The `x` of the integrand is bound; the `x` of the term after
    // it is free and fires. The `d` of the differential does not fire.
    expect(undeclaredNames('\\int\\frac{dx}{x}+1')).toEqual([]);
    expect(undeclaredNames('\\int\\frac{dx}{x}+x')).toEqual(['x']);
    expect(undeclaredNames('\\int x - \\frac{x\\,dx}{2} - x')).toEqual(['x']);
  });

  test('a term after the integrand in a brace group or after a null delimiter is free (CE-1077)', () => {
    // The parser does not keep a brace group, and `\right.` has no closing
    // bracket: the free `x` after the integrand still fires.
    expect(undeclaredNames('\\int {\\frac{x\\,dx}{2} + x}')).toEqual(['x']);
    expect(
      undeclaredNames('\\int \\left(\\frac{x\\,dx}{2}\\right. + x')
    ).toEqual(['x']);
    expect(undeclaredNames('\\int {\\frac{x\\,dx}{2} + 1}')).toEqual([]);
    // A sign inside the denominator does not end the integrand: its `x` is
    // bound
    expect(undeclaredNames('\\int {\\frac{x\\,dx}{1+x} + 1}')).toEqual([]);
    expect(undeclaredNames('\\int {\\frac{x\\,dx}{1+x} + x}')).toEqual(['x']);
  });

  test('a differential written \\differentialD in a fraction is bound (CE-1032)', () => {
    expect(undeclaredNames('\\int_1^2 \\frac{\\differentialD x}{x}')).toEqual(
      []
    );
    // Outside a differential it is reported, as `\mathrm{d}` is
    expect(undeclaredNames('\\differentialD x')).toEqual(['d_upright', 'x']);
    expect(undeclaredNames('\\mathrm{d}x')).toEqual(['d_upright', 'x']);
  });

  test('a term after two integrals that share a fraction is free (CE-1046)', () => {
    // The two differentials are in the numerator of the inner integrand, and
    // the outer integral takes `dy`. The term after the integrand is outside
    // both integrals: its `y`, `x` or `d` fires, and the bound variables and
    // the `d` of the differentials do not.
    const outer = '\\int_1^2\\int_3^4 \\frac{dx\\,dy}{xy}';
    expect(undeclaredNames(`${outer} + 1`)).toEqual([]);
    expect(undeclaredNames(`${outer} + y`)).toEqual(['y']);
    expect(undeclaredNames(`${outer} + x`)).toEqual(['x']);
    const freeD = `${outer} + d`;
    const ds = byCode(diags(freeD), 'undeclared-symbol');
    expect(ds.map((d) => d.detail?.name)).toEqual(['d']);
    expect(ds[0].start).toBeGreaterThan(freeD.indexOf('+'));
    expect(undeclaredNames('\\int_1^2 2\\int_3^4 \\frac{dx\\,dy}{xy}')).toEqual(
      []
    );
    expect(
      undeclaredNames('\\int_1^2 -\\int_3^4 \\frac{dx\\,dy}{xy} - y')
    ).toEqual(['y']);
    // A brace group around the inner integral and the term after it: the
    // group is the integrand of the outer integral, so its `y` is bound
    expect(
      undeclaredNames('\\int_1^2{\\int_3^4 \\frac{dx\\,dy}{xy} + y}')
    ).toEqual([]);
    // A term after the integrand is free also after a minus sign
    expect(undeclaredNames('\\int \\frac{dx}{x} - x')).toEqual(['x']);
    expect(undeclaredNames('2\\int \\frac{dx}{x} + x')).toEqual(['x']);
  });

  test('a term before the inner of two integrals that share a fraction is bound (CE-1124)', () => {
    // The outer integral takes `dy`, and its integrand is the sum of `y` and
    // the inner integral: that `y` is bound. A `y` after the inner integrand
    // is outside both integrals, and fires. `x` is bound in the inner
    // integral only, so an `x` before it fires.
    const before = '\\int_1^2 y+\\int_3^4 \\frac{dx\\,dy}{xy}';
    expect(undeclaredNames(before)).toEqual([]);
    const after = `${before} + y`;
    const ds = byCode(diags(after), 'undeclared-symbol');
    expect(ds.map((d) => d.detail?.name)).toEqual(['y']);
    expect(ds[0].start).toBeGreaterThan(after.lastIndexOf('+'));
    expect(
      undeclaredNames('\\int_1^2 y-2\\int_3^4 \\frac{dx\\,dy}{xy} - d')
    ).toEqual(['d']);
    expect(
      undeclaredNames('\\int_1^2 x+\\int_3^4 \\frac{dx\\,dy}{xy}')
    ).toEqual(['x']);
  });

  test('the d of a differential inside a fraction does not fire (CE-291)', () => {
    // The parser reads `dx` inside a fraction as the product of a symbol `d`
    // and `x`, then takes the differential out of the product. That `d` is
    // part of the differential, not a free symbol.
    expect(undeclaredNames('\\int \\frac{dx}{x}')).toEqual([]);
    expect(undeclaredNames('\\int_0^1 \\frac{2\\,dx}{x+1}')).toEqual([]);
    expect(undeclaredNames('\\int \\frac{x\\,dx}{2}')).toEqual([]);
    expect(undeclaredNames('\\int \\frac{\\mathrm{d}x}{x}')).toEqual([]);
    expect(undeclaredNames('\\int \\frac{\\operatorname{d}x}{x}')).toEqual([]);
    expect(undeclaredNames('\\int \\frac{d\\theta}{\\theta}')).toEqual([]);
    expect(undeclaredNames('\\int (3x+2dx)')).toEqual([]);
    // The bounds stay free.
    expect(undeclaredNames('\\int_a^b \\frac{dx}{x}').sort()).toEqual([
      'a',
      'b',
    ]);
  });

  test('a free d in the parse result keeps every d diagnostic (CE-291)', () => {
    // When the parse result holds a symbol `d`, the parser cannot tell which
    // `d` token is the free one, so the `d` of the differential fires too.
    // A free `d` is never hidden.
    const dCount = (latex: string) =>
      undeclaredNames(latex).filter((name) => name === 'd').length;
    // The free `d` is the denominator: `Divide(1, d)`.
    expect(dCount('\\int \\frac{dx}{d}')).toBe(2);
    // The free `d` is a factor of the integrand: `Divide(d, x)`.
    expect(dCount('\\int \\frac{d\\,dx}{x}')).toBe(2);
    // The integral ends after the first fraction, which holds its
    // differential. The second fraction is a term after the integral, and its
    // `d` is a free symbol: `Divide(d·x, x)`. Only that `d` fires.
    expect(dCount('\\int \\frac{dx}{x} + \\frac{dx}{x}')).toBe(1);
    // The factor `2` between the two products stops the search for
    // differentials, so the first `d x` is a free product.
    expect(dCount('\\int \\frac{d x\\,2\\,d\\mathrm{x}}{2}')).toBe(2);
    // Two differentials in the numerator, with a space between them, are
    // both taken: no `d` is free.
    expect(dCount('\\int \\frac{d x\\,d\\mathrm{x}}{2}')).toBe(0);
    // The differential is at the top level and the denominator `d x\,y` is
    // a free product.
    expect(dCount('\\int \\frac{1}{dx\\,y}\\,d\\hspace{2pt}x')).toBe(1);
    // The free product `d x` is in a term before the differential.
    expect(dCount('\\int \\frac{1}{dx} + \\frac{x\\,dx}{2} + 1')).toBe(2);
    // The free `d` is a term after the integral: it fires, and the `d` of
    // the differential does not.
    const afterIntegral = '\\int \\frac{x\\,dx}{2} + d';
    const ds = byCode(diags(afterIntegral), 'undeclared-symbol').filter(
      (d) => d.detail?.name === 'd'
    );
    expect(ds).toHaveLength(1);
    expect(ds[0].start).toBeGreaterThan(afterIntegral.indexOf('dx'));
  });

  test('mapsto parameter is bound in both operands', () => {
    expect(undeclaredNames('x \\mapsto x^2')).toEqual([]);
    expect(undeclaredNames('(x, y) \\mapsto x + y')).toEqual([]);
  });

  test('quantified variable is bound', () => {
    expect(undeclaredNames('\\forall x, x^2 \\geq 0')).toEqual([]);
  });

  test('limit variable is bound', () => {
    expect(undeclaredNames('\\lim_{x \\to 0} x')).toEqual([]);
  });

  test('the variable of a set-builder is bound in the braces (CE-1034)', () => {
    // The variable is the body, the symbol of a body membership, or the
    // symbol of a membership of the condition that the body reads. These are
    // the names that `freeVariables` does not report.
    expect(
      undeclaredNames('B = \\{x \\mid -x \\in A, 2 - x^2 \\notin A\\}')
    ).toEqual(['B', 'A', 'A']);
    expect(undeclaredNames('\\{x : x > y\\}')).toEqual(['y']);
    expect(undeclaredNames('\\{x \\in \\R \\mid x > 0\\}')).toEqual([]);
    expect(undeclaredNames('\\{2k \\mid k \\in \\Z, k > m\\}')).toEqual(['m']);
    expect(undeclaredNames('\\{x + y \\mid x \\in \\Z, y \\in \\Z\\}')).toEqual(
      []
    );
    expect(undeclaredNames('\\{2 n_{0} \\mid n_{0} \\in \\Z\\}')).toEqual([]);
    // Canonicalization removes the parentheses of the body.
    expect(undeclaredNames('\\{(x) \\mid x > 0\\}')).toEqual([]);
    expect(undeclaredNames('\\{((x)) \\mid x > 0\\}')).toEqual([]);
    // A membership that the body does not read binds nothing.
    expect(undeclaredNames('\\{2k \\mid k \\in \\Z, a \\in S\\}')).toEqual([
      'a',
      'S',
    ]);
  });

  test('a free use of the name of a set-builder variable still fires (CE-1034)', () => {
    // Outside the braces, the name is free.
    const outside = 'x + \\{x \\mid x > 0\\}';
    const ds = byCode(diags(outside), 'undeclared-symbol');
    expect(ds.map((d) => [d.detail?.name, d.start])).toEqual([['x', 0]]);
    expect(undeclaredNames('\\{(x, \\{x \\mid x > 0\\})\\}')).toEqual(['x']);
  });

  test('a use of the variable in the domain of a set-builder fires, and only it (CE-1074)', () => {
    // The name and the start of each `undeclared-symbol` diagnostic of
    // `latex`. A start is an offset in the normalized LaTeX, which has
    // fewer spaces than the source.
    const starts = (latex: string): [unknown, number][] =>
      byCode(diags(latex), 'undeclared-symbol').map((d) => [
        d.detail?.name,
        d.start,
      ]);
    // A domain reads the enclosing scope: the last `x` is free.
    expect(starts('\\{x \\mid x \\in [0, x]\\}')).toEqual([['x', 18]]);
    // A domain that reads the name as the head of a function also counts.
    expect(starts('\\{S \\mid S \\in S(t)\\}')).toEqual([
      ['S', 15],
      ['t', 17],
    ]);
    // The domain of a body membership, and of a membership after a
    // condition.
    expect(starts('\\{x \\in [0, x] \\mid x > 0\\}')).toEqual([['x', 11]]);
    expect(starts('\\{x \\mid x > 0, x \\in [0, x]\\}')).toEqual([['x', 25]]);
    expect(starts('\\{2k \\mid k \\in [0, k], k > 1\\}')).toEqual([['k', 19]]);
    // In a membership that the body does not read, the variable is bound:
    // the `x` of `[x, 1]` does not fire.
    expect(starts('\\{x \\mid x \\in [0, x], y \\in [x, 1]\\}')).toEqual([
      ['x', 18],
      ['y', 22],
    ]);
    // The domain of the inner set-builder reads the scope of the outer
    // domain, which reads the enclosing scope: its `x` is free.
    expect(starts('\\{x \\mid x \\in \\{x \\mid x \\in [0, x]\\}\\}')).toEqual([
      ['x', 32],
    ]);
    // A variable spelled with a subscript.
    expect(starts('\\{n_{0} \\mid n_{0} \\in [0, n_{0}]\\}')).toEqual([
      ['n_0', 26],
    ]);
  });

  test('a free variable sharing the construct still fires (not over-pruned)', () => {
    // `n` is free in the sum; the pruning is by bound-name, so `n` survives.
    expect(undeclaredNames('\\sum_{j=1}^{n} j')).toContain('n');
  });
});

describe('declaration presence, not type knowledge (A2)', () => {
  test('a symbol declared with unknown type does not fire undeclared-symbol', () => {
    const ce = new ComputeEngine();
    ce.declare('y', 'unknown');
    const e = ce.parse('y + 1', { diagnostics: true });
    expect(byCode(e.parseDiagnostics ?? [], 'undeclared-symbol')).toHaveLength(
      0
    );
  });

  test('a declared unknown-type symbol reports declaredAs:value, not unknown', () => {
    const ce = new ComputeEngine();
    ce.declare('g', 'unknown');
    const jux = byCode(
      ce.parse('g(3)', { diagnostics: true }).parseDiagnostics ?? [],
      'juxtaposition-as-multiply'
    );
    expect(jux).toHaveLength(1);
    expect(jux[0].detail).toMatchObject({ name: 'g', declaredAs: 'value' });
  });
});

describe('bare-run symbol paths still emit (A3)', () => {
  test('a leftover letter in a segmented run fires (strict:false)', () => {
    // `xpi` → `x·π`; `x` is a leftover letter that must still be flagged.
    const ds = diags('xpi', { strict: false });
    expect(
      byCode(ds, 'undeclared-symbol').some((d) => d.detail?.name === 'x')
    ).toBe(true);
  });

  test('the argument of a bare function name fires', () => {
    // `sin(x)` (no backslash): whichever way it parses, the undeclared `x`
    // surfaces through the shared emission helper.
    const ds = diags('sin(x)');
    expect(
      byCode(ds, 'undeclared-symbol').some((d) => d.detail?.name === 'x')
    ).toBe(true);
  });
});

describe('collector lifecycle (B1, B2, B3)', () => {
  test('engine-wide ce.latexOptions.diagnostics is honored (B1)', () => {
    const ce = new ComputeEngine();
    ce.latexOptions = { diagnostics: true } as any;
    const e = ce.parse('x(3)');
    expect(e.parseDiagnostics).toBeDefined();
    expect(
      byCode(e.parseDiagnostics ?? [], 'juxtaposition-as-multiply')
    ).toHaveLength(1);
  });

  test('an explicit per-call diagnostics:false overrides engine-wide true (B1)', () => {
    const ce = new ComputeEngine();
    ce.latexOptions = { diagnostics: true } as any;
    expect(
      ce.parse('x(3)', { diagnostics: false } as any).parseDiagnostics
    ).toBeUndefined();
  });

  test('identical-span diagnostics are not duplicated (B2)', () => {
    // A single reference site must yield a single diagnostic even through
    // speculative enclosure reparsing.
    const ds = diags('|x|');
    const xs = byCode(ds, 'undeclared-symbol').filter(
      (d) => d.detail?.name === 'x'
    );
    expect(xs).toHaveLength(1);
  });

  test('diagnostics and their detail are deeply frozen (B3)', () => {
    const ds = diags('x(3)');
    expect(ds.length).toBeGreaterThan(0);
    expect(Object.isFrozen(ds)).toBe(true);
    for (const d of ds) {
      expect(Object.isFrozen(d)).toBe(true);
      if (d.detail) expect(Object.isFrozen(d.detail)).toBe(true);
    }
  });
});

describe('comment span in CRLF input (C1)', () => {
  test('a comment after a CRLF newline keeps original-input coordinates', () => {
    const latex = '1 + 2 % first\r\n3 + 4 % second';
    const comments = byCode(diags(latex), 'comment-discarded');
    expect(comments).toHaveLength(2);
    // Without CRLF accounting, the second span would drift one char left.
    for (const c of comments)
      expect(latex.slice(c.start, c.end)).toBe(
        c.detail?.discardedLength === 7 ? '% first' : '% second'
      );
    const second = comments.find((c) => c.detail?.discardedLength === 8)!;
    expect(latex.slice(second.start, second.end)).toBe('% second');
  });
});

describe('structural auto-prune on backtrack (follow-up item 1)', () => {
  const undeclaredNames = (latex: string): string[] =>
    byCode(diags(latex), 'undeclared-symbol').map(
      (d) => d.detail?.name as string
    );

  test('a speculative standalone-symbol quantifier parse that backtracks does not duplicate', () => {
    // `\forall n \ge 1` first tries `n` as a standalone quantified symbol,
    // fails (no separator), rewinds (`parser.index = index`) and re-parses as a
    // condition. The rewind auto-prunes the speculative `n`; the reparse
    // re-emits it exactly once. (This path no longer has an explicit rollback.)
    expect(undeclaredNames('\\forall n \\ge 1')).toEqual(['n']);
  });

  test('nested enclosures emit each free symbol exactly once', () => {
    // The outer `(` speculatively parses the body; a rejected matchfix def
    // rewinds to `start`, auto-pruning that branch. Adopted parse emits once.
    expect(undeclaredNames('((x+y))')).toEqual(['x', 'y']);
  });

  test('reversed-interval speculation does not leave stray diagnostics', () => {
    expect(undeclaredNames(']a, b[')).toEqual(['a', 'b']);
  });

  test('a set operator keeps the diagnostics of its left operand (CE-2660)', () => {
    // The set operators look back at the first token of the left operand
    // (is it a bracket pair, to read as an interval?); the look does not
    // drop what the operand reported.
    expect(undeclaredNames('y \\subset x')).toEqual(['y', 'x']);
    expect(undeclaredNames('y + 1 \\ni x')).toEqual(['y', 'x']);
    expect(undeclaredNames('[0, y] \\ni x')).toEqual(['y', 'x']);
    expect(undeclaredNames('[0, y] \\cup A')).toEqual(['y', 'A']);
    expect(undeclaredNames('\\{x \\mid y + 1 \\ni x\\}')).toEqual(['y']);
  });

  test('_rollbackDiagnostics/_pruneUndeclared clamp when a checkpoint exceeds the (auto-pruned) length', () => {
    // A binder captures a checkpoint, then an inner backtrack auto-prunes below
    // it; the later _pruneUndeclared must not extend the array with holes. If
    // clamping were wrong, `parseDiagnostics` would contain `undefined` holes.
    const ds = diags('\\sum_{j=1}^{(n)} j');
    expect(ds.every((d) => d !== undefined && typeof d.code === 'string')).toBe(
      true
    );
    // `j` is bound; `n` is free.
    expect(byCode(ds, 'undeclared-symbol').map((d) => d.detail?.name)).toEqual([
      'n',
    ]);
  });
});

describe('code-2 coverage: unit-lexed and letter-run applications (Tycho 0.78.0)', () => {
  const jux = (
    latex: string,
    opts: Record<string, unknown> = {}
  ): ParseDiagnostic[] =>
    byCode(diags(latex, opts), 'juxtaposition-as-multiply');

  test('a unit-lexed symbol applied fires code 2 with lexedAs:"unit" (undeclared)', () => {
    // `\mathrm{T}` is lexed as the tesla unit; `T` is undeclared here.
    const js = jux('\\mathrm{T}(2)');
    expect(js).toHaveLength(1);
    expect(js[0].detail).toMatchObject({
      name: 'T',
      declaredAs: 'unknown',
      lexedAs: 'unit',
    });
  });

  test('a unit-lexed symbol declared as a value reports declaredAs:"value"', () => {
    const ce = new ComputeEngine();
    ce.declare('N', 'real');
    const js = byCode(
      ce.parse('\\mathrm{N}(2)', { diagnostics: true }).parseDiagnostics ?? [],
      'juxtaposition-as-multiply'
    );
    expect(js).toHaveLength(1);
    expect(js[0].detail).toMatchObject({
      name: 'N',
      declaredAs: 'value',
      lexedAs: 'unit',
    });
  });

  test('an applied letter-run fires ONE code 2 for the joined name', () => {
    const latex = 'divisors(60)';
    const js = jux(latex);
    expect(js).toHaveLength(1);
    expect(js[0].detail).toMatchObject({
      name: 'divisors',
      declaredAs: 'unknown',
    });
    // No `lexedAs` for a plain letter run.
    expect(js[0].detail).not.toHaveProperty('lexedAs');
    // Span covers the run start through the delimiter end.
    expect(latex.slice(js[0].start, js[0].end)).toBe('divisors(60)');
  });

  test('the letter-run stops at a leading number (2x(3) → x)', () => {
    const latex = '2x(3)';
    const js = jux(latex);
    expect(js).toHaveLength(1);
    expect(js[0].detail).toMatchObject({ name: 'x', declaredAs: 'unknown' });
    expect(latex.slice(js[0].start, js[0].end)).toBe('x(3)');
  });

  test('the letter-run stops at a multi-char command (\\pi r(2) → r, not πr)', () => {
    const js = jux('\\pi r(2)');
    expect(js).toHaveLength(1);
    expect(js[0].detail).toMatchObject({ name: 'r', declaredAs: 'unknown' });
  });

  test('existing rows unchanged: x(3), Frobnicate, Eigenvalues+pmatrix', () => {
    expect(jux('x(3)')[0].detail).toMatchObject({
      name: 'x',
      declaredAs: 'unknown',
    });
    expect(jux('\\mathrm{Frobnicate}(x)')[0].detail).toMatchObject({
      name: 'Frobnicate',
      declaredAs: 'unknown',
    });
    const eig = jux(
      '\\mathrm{Eigenvalues}\\begin{pmatrix}2&1\\\\1&2\\end{pmatrix}'
    );
    expect(eig).toHaveLength(1);
    expect(eig[0].detail).toMatchObject({
      name: 'Eigenvalues',
      declaredAs: 'function',
    });
    // None of these carry a `lexedAs` hint.
    expect(jux('x(3)')[0].detail).not.toHaveProperty('lexedAs');
  });
});

describe('span-aware bound-variable pruning (review A-3)', () => {
  const undeclaredNames = (latex: string): string[] =>
    byCode(diags(latex), 'undeclared-symbol').map(
      (d) => d.detail?.name as string
    );

  test('a same-named integral limit stays free while the body dummy is pruned', () => {
    // Lower bound `x` is outside the binder scope and must FIRE; the integrand
    // and differential `x` are bound and must not.
    expect(undeclaredNames('\\int_x^1 x \\, dx')).toEqual(['x']);
  });

  test('sum index declaration + body pruned; both bounds fire', () => {
    expect(undeclaredNames('\\sum_{i=k}^{n} i').sort()).toEqual(['k', 'n']);
  });

  test('limit variable pruned in the clause and body; the target fires', () => {
    expect(undeclaredNames('\\lim_{x \\to y} x')).toEqual(['y']);
  });

  test('distinct-named bounds still fire (no regression)', () => {
    expect(undeclaredNames('\\int_a^b x \\, dx').sort()).toEqual(['a', 'b']);
    expect(undeclaredNames('\\sum_{i=1}^{n} i')).toEqual(['n']);
  });
});

describe('remaining emission-bypass paths (review B-4, B-5)', () => {
  test('an undeclared predicate/function head fires (B-4a)', () => {
    // The head `P` of `P(x)` in a quantifier context goes through the raw
    // parseSymbol; it must still report undeclared. `x` is bound → pruned.
    const names = byCode(diags('\\forall x, P(x)'), 'undeclared-symbol').map(
      (d) => d.detail?.name
    );
    expect(names).toContain('P');
    expect(names).not.toContain('x');
  });

  test('a spelled-out bare symbol fires under strict:false (B-4b)', () => {
    const names = byCode(
      diags('alpha + 1', { strict: false }),
      'undeclared-symbol'
    ).map((d) => d.detail?.name);
    expect(names).toContain('alpha');
  });

  test('a trailing bare backslash is reported as recovered (B-5)', () => {
    const latex = 'x\\';
    const rec = byCode(diags(latex), 'recovered');
    expect(rec).toHaveLength(1);
    expect(rec[0].detail?.skipped).toBe('\\');
  });
});

describe('keyword probes do not contribute diagnostics (follow-up item 3)', () => {
  test('if/then/else keywords do not fire undeclared-symbol; branch symbols still do', () => {
    const ds = diags(
      '\\operatorname{if} a \\operatorname{then} b \\operatorname{else} c'
    );
    const names = byCode(ds, 'undeclared-symbol').map(
      (d) => d.detail?.name as string
    );
    // The genuinely undeclared branch symbols must still be flagged...
    expect(names).toContain('a');
    expect(names).toContain('b');
    expect(names).toContain('c');
    // ...but the control-flow keywords (matched via speculative parseSymbol in
    // `matchKeyword`) must NOT leak as undeclared symbols.
    expect(names).not.toContain('if');
    expect(names).not.toContain('then');
    expect(names).not.toContain('else');
  });
});

describe('bound-variable post-filter + assert (follow-up item 2)', () => {
  test('a function definition binds its parameters (:= form)', () => {
    // `f(x) := x^2` — `x` is a bound parameter, pruned at parse time.
    const ce = new ComputeEngine();
    const e = ce.parse('f(x) := x^2', { diagnostics: true });
    const undeclared = byCode(
      e.parseDiagnostics ?? [],
      'undeclared-symbol'
    ).map((d) => d.detail?.name);
    expect(undeclared).not.toContain('x');
  });

  test('a free source reference inside a membership tuple is reported free, with no bound-only assert', () => {
    // `x, y \in \mathbb{R}_{>0}`: the free-variable walk read the `y` of the
    // tuple `(x, y) ∈ S` as bound, because an `Element` operand bound its
    // symbol in every node. Since 2026-10-27 only a node that binds (a
    // quantifier, a set-builder, an operator with binding sites) binds the
    // symbol of an `Element` operand (`bindsClauseSymbols()`,
    // `binding-sites.ts`), so `y` is free in the canonical result too, and the
    // post-check has no bound-only reference to flag.
    const realAssert = console.assert;
    const asserts: string[] = [];
    console.assert = ((cond: unknown, ...args: unknown[]): void => {
      if (!cond) asserts.push(String(args[0] ?? ''));
    }) as typeof console.assert;
    let e;
    try {
      const ce = new ComputeEngine();
      e = ce.parse('x, y \\in \\mathbb{R}_{>0}', { diagnostics: true });
    } finally {
      console.assert = realAssert;
    }
    const undeclared = byCode(
      e.parseDiagnostics ?? [],
      'undeclared-symbol'
    ).map((d) => d.detail?.name);
    expect(undeclared).toContain('x'); // free → kept
    expect(undeclared).toContain('y'); // free → kept
    expect(asserts.some((m) => m.includes('bound-only "y"'))).toBe(false);
  });

  test('wired binders never trip the post-filter assert', () => {
    const realAssert = console.assert;
    const asserts: string[] = [];
    console.assert = ((cond: unknown, ...args: unknown[]): void => {
      if (!cond) asserts.push(String(args[0] ?? ''));
    }) as typeof console.assert;
    try {
      for (const latex of [
        '\\sum_{j=1}^{n} j',
        '\\prod_{k=1}^{5} k',
        '\\int_a^b x \\, dx',
        'x \\mapsto x^2',
        '\\lim_{x \\to 0} x',
        'f(x) := x^2',
        // Same-named free limit: the deliberately-kept lower-bound `x` reads
        // bound-only in the canonical result (the name collides with the
        // dummy), but the binder registered it via `onBoundVariable`, so the
        // post-check must stay silent.
        '\\int_x^1 x \\, dx',
        '\\lim_{x \\to y} x',
        // A domain of a set-builder reads the name of its variable: the
        // diagnostic of that use is kept, and the name is bound-only in the
        // canonical result when the domain reads it as the head of a
        // function.
        '\\{x \\mid x \\in [0, x]\\}',
        '\\{S \\mid S \\in S(t)\\}',
      ]) {
        new ComputeEngine().parse(latex, { diagnostics: true });
      }
    } finally {
      console.assert = realAssert;
    }
    expect(asserts.filter((m) => m.includes('bound-only'))).toEqual([]);
  });

  test('the implicit variable of an integral with no differential does not trip the post-filter assert (CE-1171)', () => {
    // The canonical form of `\int_0^1 x^2` integrates over `x`, a name that
    // is free in the source: its diagnostic is kept, and the check is silent.
    const realAssert = console.assert;
    const asserts: string[] = [];
    console.assert = ((cond: unknown, ...args: unknown[]): void => {
      if (!cond) asserts.push(String(args[0] ?? ''));
    }) as typeof console.assert;
    const names: unknown[][] = [];
    try {
      for (const latex of [
        '\\int_0^1 x^2',
        '\\int_0^1 a+b',
        '\\int_0^2\\int_0^1 (c+dx)(a+bx)\\,dx',
      ]) {
        const e = new ComputeEngine().parse(latex, { diagnostics: true });
        names.push(
          byCode(e.parseDiagnostics ?? [], 'undeclared-symbol').map(
            (d) => d.detail?.name
          )
        );
      }
    } finally {
      console.assert = realAssert;
    }
    expect(asserts.filter((m) => m.includes('bound-only'))).toEqual([]);
    expect(names).toEqual([['x'], ['a', 'b'], ['c', 'd', 'a', 'b']]);
  });

  test('the post-filter is skipped for non-canonical parses', () => {
    // Should not throw, and codes 1 & 2 still fire (canonical:false path).
    const ds = diags('x(3)', { canonical: false });
    expect(
      byCode(ds, 'undeclared-symbol').some((d) => d.detail?.name === 'x')
    ).toBe(true);
  });
});

describe('declared symbols suppress diagnostics', () => {
  test('a declared constant does not fire undeclared-symbol', () => {
    // `\pi` resolves to the Pi constant.
    expect(byCode(diags('\\pi'), 'undeclared-symbol')).toHaveLength(0);
  });

  test('a symbol declared via ce.declare does not fire undeclared-symbol', () => {
    const ce = new ComputeEngine();
    ce.declare('w', 'real');
    const e = ce.parse('w + 1', { diagnostics: true });
    expect(
      byCode(e.parseDiagnostics ?? [], 'undeclared-symbol').some(
        (d) => d.detail?.name === 'w'
      )
    ).toBe(false);
  });

  test('a declared function applied with parens does not fire juxtaposition', () => {
    const ce = new ComputeEngine();
    ce.declare('f', 'function');
    // `\left(...\right)` and plain `(...)` application forms both apply f
    // directly (no InvisibleOperator), so no juxtaposition diagnostic.
    for (const latex of ['f(x)', 'f\\left(x\\right)']) {
      const e = ce.parse(latex, { diagnostics: true });
      expect(
        byCode(e.parseDiagnostics ?? [], 'juxtaposition-as-multiply')
      ).toHaveLength(0);
    }
  });
});

describe('function-definition LHS is a declaration (E1)', () => {
  // The `f(x)` LHS of a definition is first parsed as a neutral juxtaposition,
  // then consumed as a signature. Neither the juxtaposition (code 2) nor the
  // undeclared head (code 1) is a real problem — the construct declares `f`.
  for (const latex of ['f(x) := x^2', 'f(x) \\coloneq x^2']) {
    test(`${latex} — no diagnostics for the head`, () => {
      const ds = diags(latex);
      expect(byCode(ds, 'juxtaposition-as-multiply')).toHaveLength(0);
      // Parameter `x` is bound; head `f` is a declaration — neither is
      // undeclared.
      expect(byCode(ds, 'undeclared-symbol')).toHaveLength(0);
    });
  }

  test('a genuinely-undeclared symbol USED in the body still fires', () => {
    // `y` is neither a parameter nor the head — a free reference in the body.
    const ds = diags('f(x) := x + y');
    expect(
      byCode(ds, 'undeclared-symbol').some((d) => d.detail?.name === 'y')
    ).toBe(true);
  });

  test('a genuine application-shaped juxtaposition (no :=) still fires both codes', () => {
    // Regression guard: pruning is scoped to the definition route only.
    const ds = diags('a(x+1)');
    expect(
      byCode(ds, 'juxtaposition-as-multiply').some(
        (d) => d.detail?.name === 'a'
      )
    ).toBe(true);
    expect(
      byCode(ds, 'undeclared-symbol').some((d) => d.detail?.name === 'a')
    ).toBe(true);
  });
});

describe('undeclared-symbol honors the resolveSymbol hook (E2)', () => {
  test('a symbol the hook resolves is treated as declared', () => {
    // The parse-option `resolveSymbol` supplements scope lookup; a symbol it
    // resolves (with any type) is declared, so no undeclared diagnostic —
    // and no self-contradiction (flagging undeclared while reporting a type).
    const ds = diags('k + 1', {
      resolveSymbol: (id: string) =>
        id === 'k' ? { type: 'number' } : undefined,
    });
    expect(
      byCode(ds, 'undeclared-symbol').some((d) => d.detail?.name === 'k')
    ).toBe(false);
  });

  test('a symbol the hook does not resolve still fires', () => {
    const ds = diags('w + 1', {
      resolveSymbol: (id: string) =>
        id === 'k' ? { type: 'number' } : undefined,
    });
    expect(
      byCode(ds, 'undeclared-symbol').some((d) => d.detail?.name === 'w')
    ).toBe(true);
  });
});

describe('undeclared-symbol does not depend on an earlier parse', () => {
  // A parse declares no name, so an identical second parse on the SAME
  // engine flags the name again.
  test('same engine: a second identical parse flags the name too', () => {
    const ce = new ComputeEngine();
    const first = ce.parse('u + 1', { diagnostics: true });
    expect(
      byCode(first.parseDiagnostics ?? [], 'undeclared-symbol').some(
        (d) => d.detail?.name === 'u'
      )
    ).toBe(true);

    const second = ce.parse('u + 1', { diagnostics: true });
    expect(
      byCode(second.parseDiagnostics ?? [], 'undeclared-symbol').some(
        (d) => d.detail?.name === 'u'
      )
    ).toBe(true);
  });
});

describe('ambiguous-denominator (non-strict)', () => {
  const lenient = { strict: false };

  test.each(['1/2 x', '1/2x', 'pi/2x', 'x/2 y'])(
    '%s reports the implicit product in the denominator',
    (latex) => {
      const ds = byCode(diags(latex, lenient), 'ambiguous-denominator');
      expect(ds).toHaveLength(1);
      // The span starts at the denominator, after the `/`
      expect(ds[0].start).toBe(latex.indexOf('/') + 1);
      expect(ds[0].end).toBeGreaterThan(ds[0].start);
    }
  );

  test('the reading is unchanged', () => {
    const ce = new ComputeEngine();
    const opts = { strict: false, form: 'raw' as const };
    expect(ce.parse('1/2x', { ...opts, diagnostics: true }).json).toEqual(
      ce.parse('1/2x', opts).json
    );
    expect(ce.parse('1/2x', opts).json).toEqual([
      'Divide',
      1,
      ['InvisibleOperator', 2, 'x'],
    ]);
  });

  test.each([
    '1/2 * x',
    '1/(2x)',
    '1/2',
    'dy/dx',
    '1/2^x',
    '1/f(x)',
    '1/g(x+1)',
  ])('%s reports nothing', (latex) => {
    expect(byCode(diags(latex, lenient), 'ambiguous-denominator')).toHaveLength(
      0
    );
  });

  test('strict mode reports nothing', () => {
    expect(byCode(diags('1/2x'), 'ambiguous-denominator')).toHaveLength(0);
  });
});

describe('ambiguous-digit-groups (non-strict)', () => {
  const lenient = { strict: false };

  test.each([
    ['2 3', '23'],
    ['1 000', '1000'],
    ['0.1 2', '12'],
  ])('%s reports digits joined by white space', (latex, digits) => {
    const ds = byCode(diags(latex, lenient), 'ambiguous-digit-groups');
    expect(ds).toHaveLength(1);
    expect(ds[0].detail).toMatchObject({ digits });
  });

  test('the reading is unchanged', () => {
    const ce = new ComputeEngine();
    const opts = { strict: false, form: 'raw' as const };
    expect(ce.parse('2 3', { ...opts, diagnostics: true }).json).toEqual(23);
    expect(ce.parse('1 000', opts).json).toEqual(1000);
  });

  test.each(['1\\,000', '1{,}000', '1000', '2.5', '2+3'])(
    '%s reports nothing',
    (latex) => {
      expect(
        byCode(diags(latex, lenient), 'ambiguous-digit-groups')
      ).toHaveLength(0);
    }
  );

  test('strict mode reports nothing', () => {
    expect(byCode(diags('2 3'), 'ambiguous-digit-groups')).toHaveLength(0);
  });
});

describe('ambiguous-letter-decimal (non-strict)', () => {
  const lenient = { strict: false };

  test.each(['x.5', 'x.25', '\\pi.5'])(
    '%s reports a symbol followed by .digits',
    (latex) => {
      const ds = byCode(diags(latex, lenient), 'ambiguous-letter-decimal');
      expect(ds).toHaveLength(1);
      expect(ds[0].start).toBe(latex.indexOf('.'));
    }
  );

  test('the reading is unchanged', () => {
    const ce = new ComputeEngine();
    const opts = { strict: false, form: 'raw' as const };
    expect(ce.parse('x.5', { ...opts, diagnostics: true }).json).toEqual([
      'InvisibleOperator',
      'x',
      0.5,
    ]);
  });

  test.each(['x.y', '0.5x', '2.5', 't^{i}.4'])(
    '%s reports nothing',
    (latex) => {
      expect(
        byCode(diags(latex, lenient), 'ambiguous-letter-decimal')
      ).toHaveLength(0);
    }
  );

  test('strict mode reports nothing', () => {
    expect(byCode(diags('x.5'), 'ambiguous-letter-decimal')).toHaveLength(0);
  });
});

describe('ambiguous-letter-run (non-strict mode)', () => {
  const lenient = { strict: false };

  test('a run with no definition read as single letters', () => {
    expect(byCode(diags('eps', lenient), 'ambiguous-letter-run')).toEqual([
      {
        code: 'ambiguous-letter-run',
        start: 0,
        end: 3,
        detail: { run: 'eps', parts: ['e', 'p', 's'] },
      },
    ]);
    expect(byCode(diags('sinx', lenient), 'ambiguous-letter-run')).toEqual([
      {
        code: 'ambiguous-letter-run',
        start: 0,
        end: 4,
        detail: { run: 'sinx', parts: ['s', 'i', 'n', 'x'] },
      },
    ]);
  });

  test('one diagnostic per run, with the span of the run', () => {
    const split = byCode(
      diags('x+ab+the cat', lenient),
      'ambiguous-letter-run'
    );
    expect(split.map((d) => [d.detail?.run, d.start, d.end])).toEqual([
      ['ab', 2, 4],
      ['the', 5, 8],
      ['cat', 9, 12],
    ]);
  });

  test('a run split around a spelled-out Greek letter', () => {
    expect(byCode(diags('xpi', lenient), 'ambiguous-letter-run')).toEqual([
      {
        code: 'ambiguous-letter-run',
        start: 0,
        end: 3,
        detail: { run: 'xpi', parts: ['x', 'Pi'] },
      },
    ]);
  });

  test('not emitted for explicit products or runs read as one name', () => {
    for (const latex of [
      'a*b*c',
      'sin(x)',
      'alpha',
      'foo(x)',
      'x_max',
      'x in A',
      '\\mathrm{abc}',
      '\\int x dx',
    ])
      expect(byCode(diags(latex, lenient), 'ambiguous-letter-run')).toEqual([]);
  });

  test('additive: the parse output is unchanged', () => {
    for (const latex of ['eps', 'sinx', 'x+ab', 'xpi']) {
      const ce = new ComputeEngine();
      expect(
        ce.parse(latex, { strict: false, diagnostics: true }).json
      ).toEqual(new ComputeEngine().parse(latex, { strict: false }).json);
    }
  });

  test('not emitted in strict mode', () => {
    expect(byCode(diags('eps'), 'ambiguous-letter-run')).toEqual([]);
    expect(byCode(diags('sinx'), 'ambiguous-letter-run')).toEqual([]);
    expect(byCode(diags('e^xy'), 'ambiguous-letter-run')).toEqual([]);
  });

  test('an unbraced exponent that takes the first letter of a run', () => {
    expect(byCode(diags('e^xy', lenient), 'ambiguous-letter-run')).toEqual([
      {
        code: 'ambiguous-letter-run',
        start: 2,
        end: 4,
        detail: { run: 'xy', parts: ['x', 'y'] },
      },
    ]);
    expect(
      byCode(diags('x^ab', lenient), 'ambiguous-letter-run').map((d) => [
        d.detail?.run,
        d.start,
        d.end,
      ])
    ).toEqual([['ab', 2, 4]]);
    expect(
      byCode(diags('e^-xy', lenient), 'ambiguous-letter-run').map((d) => [
        d.detail?.run,
        d.start,
        d.end,
      ])
    ).toEqual([['xy', 3, 5]]);
  });

  test('an unbraced subscript on a parenthesized base that takes the first letter of a run', () => {
    expect(
      byCode(diags('(x)_ab', lenient), 'ambiguous-letter-run').map((d) => [
        d.detail?.run,
        d.start,
        d.end,
      ])
    ).toEqual([['ab', 4, 6]]);
    expect(byCode(diags('(x)_a', lenient), 'ambiguous-letter-run')).toEqual([]);
    expect(byCode(diags('(x)_ab'), 'ambiguous-letter-run')).toEqual([]);
    expect(
      new ComputeEngine().parse('(x)_ab', {
        strict: false,
        form: 'raw',
        diagnostics: true,
      }).json
    ).toEqual([
      'InvisibleOperator',
      ['Subscript', ['Delimiter', 'x'], 'a'],
      'b',
    ]);
  });

  test('an unbraced exponent split keeps the reading', () => {
    for (const latex of ['e^xy', 'x^ab', 'e^-xy']) {
      const opts = { strict: false, form: 'raw' as const };
      expect(
        new ComputeEngine().parse(latex, { ...opts, diagnostics: true }).json
      ).toEqual(new ComputeEngine().parse(latex, opts).json);
    }
    expect(
      new ComputeEngine().parse('e^xy', { strict: false, form: 'raw' }).json
    ).toEqual(['InvisibleOperator', ['Power', 'e', 'x'], 'y']);
  });

  test('not emitted for one-letter or spaced exponents', () => {
    for (const latex of ['e^x', 'x^a b', 'e^-x', 'x^2y'])
      expect(byCode(diags(latex, lenient), 'ambiguous-letter-run')).toEqual([]);
  });

  test('not emitted for the differentials of a differential quotient', () => {
    for (const latex of [
      'dy/dx',
      'dy / dx',
      'd/dx',
      '\\frac{dy}{dx}',
      '\\frac{d}{dx}f',
    ])
      expect(byCode(diags(latex, lenient), 'ambiguous-letter-run')).toEqual([]);
    // A `d` run that is not part of a differential quotient is reported
    expect(
      byCode(diags('dy+dx', lenient), 'ambiguous-letter-run').map(
        (d) => d.detail?.run
      )
    ).toEqual(['dy', 'dx']);
    expect(
      byCode(diags('ab/dx', lenient), 'ambiguous-letter-run').map(
        (d) => d.detail?.run
      )
    ).toEqual(['ab', 'dx']);
  });
});

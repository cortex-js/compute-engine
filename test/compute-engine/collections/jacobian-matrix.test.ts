import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

const L = (ce: ComputeEngine, ...src: string[]) =>
  ce.box(['List', ...src.map((s) => ce.parse(s).json)] as any);
const S = (ce: ComputeEngine, ...names: string[]) =>
  ce.box(['List', ...names] as any);
const J = (ce: ComputeEngine, fs: any, vars?: any) =>
  (vars === undefined
    ? ce.function('JacobianMatrix', [fs])
    : ce.function('JacobianMatrix', [fs, vars])
  ).evaluate();

describe('JacobianMatrix', () => {
  test('a system yields one row per function, one column per variable', () => {
    const ce = new ComputeEngine();
    expect(J(ce, L(ce, 'x^2 y', 'x+z'), S(ce, 'x', 'y', 'z')).toString()).toBe(
      '[[2x * y,x^2,0],[1,0,1]]'
    );
  });

  // A single (non-list) function is the gradient case: a flat vector, directly
  // usable as one, rather than a 1×n matrix.
  test('a single function yields the gradient vector', () => {
    const ce = new ComputeEngine();
    expect(J(ce, ce.parse('x^2 y + z'), S(ce, 'x', 'y', 'z')).toString()).toBe(
      '[2x * y,x^2,1]'
    );
  });

  test('a formula needs an explicit variable list', () => {
    const ce = new ComputeEngine();
    expect(J(ce, L(ce, 'x^2 y', 'x+z')).operator).toBe('Error');
    expect(J(ce, ce.parse('a b + c')).operator).toBe('Error');
    expect(J(ce, ce.parse('a b + c'), S(ce, 'c', 'b', 'a')).toString()).toBe(
      '[1,a,b]'
    );
  });

  test('a call can supply a function and its column order', async () => {
    const ce = new ComputeEngine();
    ce.assign(
      'make',
      ce.box([
        'Function',
        ['Function', ['Multiply', 'k', 'x', 'y'], 'y', 'x'],
        'k',
      ])
    );
    const call = ce.box(['JacobianMatrix', ['make', 2]]);
    expect(call.evaluate().toString()).toBe('[2x,2y]');
    expect((await call.evaluateAsync()).toString()).toBe('[2x,2y]');
  });

  test.each(['sync', 'async'])(
    'a symbolic Jacobian keeps the supplied function (%s)',
    async (mode) => {
      const ce = new ComputeEngine();
      let calls = 0;
      // A matrix-valued function leaves the Jacobian symbolic.
      const f = ce.box(['Function', ['List', ['List', 'x']], 'x']);
      ce.declare('make', {
        signature: '() -> function',
        pure: false,
        evaluate: () => {
          calls++;
          return f;
        },
      });
      const call = ce.box(['JacobianMatrix', ['make']]);
      const result =
        mode === 'sync' ? call.evaluate() : await call.evaluateAsync();
      expect(result.operator).toBe('JacobianMatrix');
      if (mode === 'sync') result.evaluate();
      else await result.evaluateAsync();
      expect(calls).toBe(1);
      expect(result.json).toEqual(['JacobianMatrix', f.json]);
    }
  );

  test('a square system composes with Determinant', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .function('Determinant', [
          J(ce, L(ce, 'x^2 y', 'x+z'), S(ce, 'x', 'z')),
        ])
        .evaluate()
        .toString()
    ).toBe('2x * y');
  });

  // Regression: `Transpose` had no type handler, so `Transpose(J)` reported
  // the signature's generic `value` and `Multiply(Transpose(J), J)` — the
  // Gram-matrix idiom JᵀJ — errored with `incompatible-type` unless `J` was
  // pre-evaluated. (`Determinant(J)` worked; its signature claims `number`.)
  test('composes with Transpose inside Multiply (JᵀJ)', () => {
    const ce = new ComputeEngine();
    const jm = ce.function('JacobianMatrix', [
      L(ce, 'x y', 'x+y'),
      S(ce, 'x', 'y'),
    ]);
    expect(ce.function('Transpose', [jm]).type.matches('matrix')).toBe(true);
    expect(
      ce
        .function('Multiply', [ce.function('Transpose', [jm]), jm])
        .evaluate()
        .toString()
    ).toBe('[[y^2 + 1,x * y + 1],[x * y + 1,x^2 + 1]]');
  });

  test('static type follows the operand shape', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .function('JacobianMatrix', [L(ce, 'x^2'), S(ce, 'x')])
        .type.matches('matrix')
    ).toBe(true);
    expect(
      ce
        .function('JacobianMatrix', [ce.parse('x^2'), S(ce, 'x')])
        .type.matches('list<number>')
    ).toBe(true);
  });

  // The matrix is a formula in its variables, taken at their values: here
  // `[2x*y, x^2]` at `x = 5`.
  test('a variable with a value gives the matrix at that value', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    expect(J(ce, ce.parse('x^2 y'), S(ce, 'x', 'y')).toString()).toBe(
      '[10y,25]'
    );
  });

  // Runtime gates: the static type cannot refute these, so the handler must.
  test.each([
    [
      'a nested collection operand',
      (ce: ComputeEngine) =>
        J(ce, ce.box(['List', ['List', 'a', 'b']] as any), S(ce, 'x')),
    ],
    [
      'a non-symbol variable',
      (ce: ComputeEngine) => J(ce, ce.parse('x^2'), ce.box(['List', 3] as any)),
    ],
  ])('declines %s', (_label, build) => {
    const ce = new ComputeEngine();
    expect(build(ce).operator).toBe('JacobianMatrix');
  });

  test('an operand with no name and no variable is an error', () => {
    const ce = new ComputeEngine();
    expect(J(ce, ce.parse('42')).operator).toBe('Error');
  });

  test('round-trips through LaTeX', () => {
    const ce = new ComputeEngine();
    const j = ce.function('JacobianMatrix', [L(ce, 'x^2'), S(ce, 'x')]);
    expect(ce.parse(j.latex).evaluate().toString()).toBe('[[2x]]');
  });

  // The case this operator was added for: the Jacobian of the
  // Jacobian-conjecture counterexample map has constant determinant -2.
  test('counterexample map: constant determinant', () => {
    const ce = new ComputeEngine();
    const fs = L(
      ce,
      '(1 + x y)^3 z + y^2 (1 + x y) (4 + 3 x y)',
      'y + 3 x (1 + x y)^2 z + 3 x y^2 (4 + 3 x y)',
      '2 x - 3 x^2 y - x^3 z'
    );
    // The `.simplify()` METHOD runs no operator handler (Ruling 2026-07-24), so
    // the determinant is computed by `.evaluate()` and then folded to -2 by the
    // trailing `.simplify()`.
    const det = ce
      .function('Determinant', [J(ce, fs, S(ce, 'x', 'y', 'z'))])
      .evaluate()
      .simplify();
    expect(det.isSame(-2)).toBe(true);
  });
});

// "System or gradient?" is decided on what the operand *denotes*, not on its
// syntax. A purely syntactic `List` check sent a user-function call down the
// gradient path and returned the TRANSPOSE — which a determinant test cannot
// catch, since det A = det Aᵀ.
describe('JacobianMatrix: system detection is semantic', () => {
  const expected = '[[2x * y,x^2],[1,1]]';

  test.each(['D', 'jacobianMatrix'])(
    '%s runs a call in the formula once',
    (op) => {
      const setup = 'let n = 0; function count() scope { n = n+1; 2 }; ';
      for (const coefficient of ['count()', 'evaluate(count())']) {
        const program = setup + `let r = ${op}(${coefficient}*x, x); n`;
        const result = executeEpsil(new ComputeEngine(), program);
        expect(result.diagnostics).toEqual([]);
        expect(result.value?.json).toBe(1);
      }
    }
  );

  // The names are known before the formula is evaluated with no value for them.
  test('a request supplies all rows once, after the columns', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      [
        'let n = 0',
        'function rows() scope { n = n+1; [x*y,x+y] }',
        'function cols() scope { n = n*2; [y,x] }',
        'let r = jacobianMatrix(evaluate(rows()), evaluate(cols()))',
        '(n,r)',
      ].join('\n')
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.value?.toString()).toBe('(1, [[x,y],[1,1]])');
  });

  test('a parameter supplies a system', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      'function f(g) { jacobianMatrix(g, [x,y]) }; f([x*y,x+y])'
    );
    expect(result.value?.toString()).toBe('[[y,x],[1,1]]');
  });

  test('a piped list of formulas needs explicit columns', () => {
    const run = (stage: string) =>
      executeEpsil(new ComputeEngine(), 'let g = [x*y,x+y]; g |> ' + stage);
    expect(run('jacobianMatrix').value?.operator).toBe('Error');
    expect(run('jacobianMatrix(_, [x,y])').value?.toString()).toBe(
      '[[y,x],[1,1]]'
    );
  });

  test('a coefficient stays a coefficient when x is named', async () => {
    const ce = new ComputeEngine();
    ce.assign('a', 5);
    const literal = ce.box(['JacobianMatrix', ['Multiply', 'a', 'x']]);
    expect(literal.evaluate().operator).toBe('Error');
    const parsed = ce.parse(
      '\\operatorname{JacobianMatrix}(\\operatorname{Evaluate}(a)x,x)'
    );
    expect((await parsed.evaluateAsync()).toString()).toBe('[5]');
  });

  test('a syntactic list literal', () => {
    const ce = new ComputeEngine();
    expect(J(ce, L(ce, 'x^2 y', 'x + y'), S(ce, 'x', 'y')).toString()).toBe(
      expected
    );
  });

  test('a user-defined function returning a list', () => {
    const ce = new ComputeEngine();
    ce.assign('G', ce.parse('(u, v) \\mapsto \\lbrack u^2 v, u + v\\rbrack'));
    expect(J(ce, ce.box(['G', 'x', 'y']), S(ce, 'x', 'y')).toString()).toBe(
      expected
    );
  });

  test('the variables are those of the formulas that the rows read', () => {
    const ce = new ComputeEngine();
    ce.assign('a', ce.box(['Square', 'x']));
    const xs = S(ce, 'x');
    expect(J(ce, ce.symbol('a'), xs).toString()).toBe('[2x]');
    expect(J(ce, ce.box(['List', 'a', 'x']), xs).toString()).toBe('[[2x],[1]]');
    expect(
      ce
        .box(['JacobianMatrix', ['Add', 'a', 0], xs])
        .evaluate()
        .toString()
    ).toBe('[2x]');
  });

  test('a stored list supplies rows only when read as a value', () => {
    const ce = new ComputeEngine();
    ce.declare('q', 'list<real>');
    const jac = (name: string) =>
      ce.box(['JacobianMatrix', 'q', ['List', name]]);
    expect(jac('x').type.toString()).toBe('vector');
    expect(jac('x').evaluate().toString()).toBe('[0]');
    ce.assign('q', ce.box(['List', 1, 2]));
    expect(jac('x').type.toString()).toBe('matrix');
    expect(jac('x').evaluate().toString()).toBe('[[0],[0]]');
    expect(jac('q').type.toString()).toBe('vector');
    expect(jac('q').evaluate().toString()).toBe('[1]');
  });

  test('a bare name reads a stored system', () => {
    const ce = new ComputeEngine();
    ce.assign('g', L(ce, 'x^2 y', 'x + y'));
    expect(J(ce, ce.symbol('g'), S(ce, 'x', 'y')).toString()).toBe(expected);
    expect(J(ce, ce.box(['Evaluate', 'g']), S(ce, 'x', 'y')).toString()).toBe(
      expected
    );
  });

  // The `g` of the body of `F` is the global list, not the parameter `g` of
  // the function that calls `F`.
  test('a function that returns a symbol bound to a list, in a function with a parameter of that name', () => {
    const ce = new ComputeEngine();
    const run = (json: any) => ce.box(json).evaluate();
    run([
      'Assign',
      'g',
      ['List', ['Multiply', 'x', 'x', 'y'], ['Add', 'x', 'y']],
    ]);
    run(['Assign', 'F', ['Function', 'g', 't']]);
    run([
      'Assign',
      'h',
      ['Function', ['JacobianMatrix', ['F', 1], ['List', 'x', 'y']], 'g'],
    ]);
    expect(run(['h', 7]).toString()).toBe(expected);
  });

  test('a parameter supplies a system through Evaluate', () => {
    const ce = new ComputeEngine();
    const run = (json: any) => ce.box(json).evaluate();
    run(['Assign', 'g', ['List', 'x', 'y']]);
    run([
      'Assign',
      'h',
      [
        'Function',
        ['JacobianMatrix', ['Evaluate', 'g'], ['List', 'x', 'y']],
        'g',
      ],
    ]);
    expect(
      run([
        'h',
        ['List', ['Multiply', 'x', 'x', 'y'], ['Add', 'x', 'y']],
      ]).toString()
    ).toBe(expected);
  });

  // The static type is decided the same way, so a directly-nested
  // `Determinant(JacobianMatrix(F(…), …))` for a list-returning user function
  // typechecks. (A syntactic-only type handler reported `vector` here, and the
  // determinant's `matrix` requirement then rejected it — masked when the
  // matrix went through a `let` binding first.)
  test('the static type of a function-call system is a matrix', () => {
    const ce = new ComputeEngine();
    ce.assign('G', ce.parse('(u, v) \\mapsto \\lbrack u^2 v, u + v\\rbrack'));
    const jm = ce.function('JacobianMatrix', [
      ce.box(['G', 'x', 'y']),
      S(ce, 'x', 'y'),
    ]);
    expect(jm.type.matches('matrix')).toBe(true);
    expect(ce.function('Determinant', [jm]).evaluate().toString()).toBe(
      '-x^2 + 2x * y'
    );
  });

  test('all three routes agree (not transposed)', () => {
    const ce = new ComputeEngine();
    ce.assign('G', ce.parse('(u, v) \\mapsto \\lbrack u^2 v, u + v\\rbrack'));
    const literal = J(ce, L(ce, 'x^2 y', 'x + y'), S(ce, 'x', 'y'));
    const call = J(ce, ce.box(['G', 'x', 'y']), S(ce, 'x', 'y'));
    expect(call.isSame(literal)).toBe(true);
  });
});

// `JacobianMatrix(F)` — a bare function reference. Its body is the system and
// its parameters are the differentiation variables, in DECLARED order (which
// free-variable inference could not preserve).
describe('JacobianMatrix of a bare function', () => {
  const vecF = (ce: ComputeEngine) =>
    ce.assign(
      'F',
      ce.parse('(x, y, z) \\mapsto \\lbrack (1 + x y)^3 z, y + z, 2 x\\rbrack')
    );

  test('differentiates the body w.r.t. the parameters', () => {
    const ce = new ComputeEngine();
    vecF(ce);
    expect(
      ce
        .function('JacobianMatrix', [ce.symbol('F')])
        .evaluate()
        .toString()
    ).toBe(
      '[[3y * z * (x * y + 1)^2,3x * z * (x * y + 1)^2,(x * y + 1)^3],[0,1,1],[2,0,0]]'
    );
  });

  test('agrees with the applied form', () => {
    const ce = new ComputeEngine();
    vecF(ce);
    const bare = ce.function('JacobianMatrix', [ce.symbol('F')]).evaluate();
    const applied = ce
      .function('JacobianMatrix', [
        ce.box(['F', 'x', 'y', 'z']),
        S(ce, 'x', 'y', 'z'),
      ])
      .evaluate();
    expect(bare.isSame(applied)).toBe(true);
  });

  // Column order follows the parameter list, NOT a lexicographic sort of the
  // free variables — the whole reason to prefer the bare form.
  test('columns follow parameter order', () => {
    const ce = new ComputeEngine();
    ce.assign('G', ce.parse('(z, y, x) \\mapsto \\lbrack z, y^2, x^3\\rbrack'));
    expect(
      ce
        .function('JacobianMatrix', [ce.symbol('G')])
        .evaluate()
        .toString()
    ).toBe('[[1,0,0],[0,2y,0],[0,0,3x^2]]');
  });

  test('a scalar-valued bare function is the gradient', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.parse('(a, b) \\mapsto a^2 b'));
    expect(
      ce
        .function('JacobianMatrix', [ce.symbol('h')])
        .evaluate()
        .toString()
    ).toBe('[2a * b,a^2]');
  });

  test('explicit variables rename the parameters', () => {
    const ce = new ComputeEngine();
    ce.assign('F', ce.parse('(x, y, z) \\mapsto \\lbrack x^2 y, z\\rbrack'));
    expect(
      ce
        .function('JacobianMatrix', [ce.symbol('F'), S(ce, 'a', 'b', 'c')])
        .evaluate()
        .toString()
    ).toBe('[[2a * b,a^2,0],[0,0,1]]');
  });

  test('a rename with the wrong arity declines', () => {
    const ce = new ComputeEngine();
    ce.assign('F', ce.parse('(x, y, z) \\mapsto \\lbrack x^2 y, z\\rbrack'));
    expect(
      ce.function('JacobianMatrix', [ce.symbol('F'), S(ce, 'a', 'b')]).operator
    ).toBe('JacobianMatrix');
  });

  // A rename to a variable name that an inner binder already binds would be
  // captured by that binder (`subs` is not binder-aware): here the requested
  // `k` would be swallowed by the `Sum`'s bound `k`, yielding a wrong
  // derivative. The handler declines rather than corrupt the result — so it
  // stays an unevaluated symbolic `JacobianMatrix`, never a captured answer.
  test('the index of a sum in the function is not the variable', () => {
    const ce = new ComputeEngine();
    ce.assign('F', ce.parse('(x) \\mapsto \\sum_{k=1}^{3} x k'));
    expect(
      ce
        .function('JacobianMatrix', [ce.symbol('F'), S(ce, 'k')])
        .evaluate()
        .toString()
    ).toBe('[6]');
  });

  test('the static type of a bare vector function is a matrix', () => {
    const ce = new ComputeEngine();
    vecF(ce);
    expect(
      ce.function('JacobianMatrix', [ce.symbol('F')]).type.matches('matrix')
    ).toBe(true);
  });

  // A symbol bound to a function value (`let g = F`) resolves through the value
  // binding to the same lambda.
  test('a symbol bound to a function value resolves', () => {
    const ce = new ComputeEngine();
    vecF(ce);
    ce.assign('g', ce.symbol('F'));
    const viaG = ce.function('JacobianMatrix', [ce.symbol('g')]).evaluate();
    const viaF = ce.function('JacobianMatrix', [ce.symbol('F')]).evaluate();
    expect(viaG.isSame(viaF)).toBe(true);
  });

  // A `Typed(x, type)` parameter must resolve to its bare name `x`, the same
  // way `betaReduceLambda` unwraps it — not silently decline the whole
  // literal (regression: `lambdaFromLiteral` used `sym()`, which returns
  // `undefined` for `Typed`).
  test('a typed-parameter function literal agrees with the bare form', () => {
    const ce = new ComputeEngine();
    vecF(ce);
    const body = ce.parse('\\lbrack (1 + x y)^3 z, y + z, 2 x\\rbrack').json;
    ce.assign(
      'FT',
      ce.box([
        'Function',
        body,
        ['Typed', 'x', "'real'"],
        ['Typed', 'y', "'real'"],
        ['Typed', 'z', "'real'"],
      ])
    );
    const typed = ce.function('JacobianMatrix', [ce.symbol('FT')]).evaluate();
    const bare = ce.function('JacobianMatrix', [ce.symbol('F')]).evaluate();
    expect(typed.isSame(bare)).toBe(true);
  });

  test('the counterexample map, from its bare name, has determinant -2', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'F',
      ce.parse(
        '(x, y, z) \\mapsto \\lbrack (1 + x y)^3 z + y^2 (1 + x y)(4 + 3 x y), y + 3 x (1 + x y)^2 z + 3 x y^2 (4 + 3 x y), 2 x - 3 x^2 y - x^3 z\\rbrack'
      )
    );
    // `.evaluate()` computes the determinant (the method runs no handler); the
    // trailing `.simplify()` folds it to the constant -2.
    const det = ce
      .function('Determinant', [
        ce.function('JacobianMatrix', [ce.symbol('F')]),
      ])
      .evaluate()
      .simplify();
    expect(det.isSame(-2)).toBe(true);
  });
});

// `[a, b, c]` — a List whose elements are all bare function references.
// Resolves only when every element is one and all parameter lists agree
// exactly (names and order); the shared parameters are the default
// differentiation variables. `JacobianMatrix` is `lazy: true`, so the raw
// MathJSON box route must be probed alongside pre-boxed arguments.
describe('JacobianMatrix of a list of bare functions', () => {
  const ab = (ce: ComputeEngine) => {
    ce.assign('a', ce.parse('(x, y) \\mapsto x^2 y'));
    ce.assign('b', ce.parse('(x, y) \\mapsto x + y'));
  };

  test('resolves each element, differentiating w.r.t. the shared parameters', () => {
    const ce = new ComputeEngine();
    ab(ce);
    expect(
      ce
        .box(['JacobianMatrix', ['List', 'a', 'b']])
        .evaluate()
        .toString()
    ).toBe('[[2x * y,x^2],[1,1]]');
  });

  test('a stored or piped list supplies the same functions', () => {
    const ce = new ComputeEngine();
    ab(ce);
    ce.assign('rows', S(ce, 'a', 'b'));
    const expected = '[[2x * y,x^2],[1,1]]';
    expect(ce.box(['JacobianMatrix', 'rows']).evaluate().toString()).toBe(
      expected
    );
    expect(ce.box(['Pipe', 'rows', 'JacobianMatrix']).evaluate().toString()).toBe(
      expected
    );
  });

  test('box route and pre-boxed route agree', () => {
    const ce = new ComputeEngine();
    ab(ce);
    const viaBox = ce.box(['JacobianMatrix', ['List', 'a', 'b']]).evaluate();
    const viaFn = ce.function('JacobianMatrix', [S(ce, 'a', 'b')]).evaluate();
    expect(viaBox.isSame(viaFn)).toBe(true);
  });

  test('agrees with the applied form', () => {
    const ce = new ComputeEngine();
    ab(ce);
    const bare = ce.box(['JacobianMatrix', ['List', 'a', 'b']]).evaluate();
    const applied = ce
      .function('JacobianMatrix', [
        L(ce, 'a(x, y)', 'b(x, y)'),
        S(ce, 'x', 'y'),
      ])
      .evaluate();
    expect(bare.isSame(applied)).toBe(true);
  });

  test('round-trips through LaTeX', () => {
    const ce = new ComputeEngine();
    ab(ce);
    const j = ce.box(['JacobianMatrix', ['List', 'a', 'b']]);
    expect(ce.parse(j.latex).evaluate().toString()).toBe(
      '[[2x * y,x^2],[1,1]]'
    );
  });

  test('explicit variables rename the shared parameters', () => {
    const ce = new ComputeEngine();
    ab(ce);
    expect(
      ce
        .box(['JacobianMatrix', ['List', 'a', 'b'], ['List', 'u', 'v']])
        .evaluate()
        .toString()
    ).toBe('[[2u * v,u^2],[1,1]]');
  });

  test('functions with other parameter names are an error', () => {
    const ce = new ComputeEngine();
    ab(ce);
    ce.assign('c', ce.parse('(u, v) \\mapsto u v'));
    expect(
      ce.box(['JacobianMatrix', ['List', 'a', 'c']]).evaluate().operator
    ).toBe('Error');
  });

  test('functions with another number of parameters are an error', () => {
    const ce = new ComputeEngine();
    ab(ce);
    ce.assign('h', ce.parse('(x, y, z) \\mapsto x y z'));
    expect(
      ce.box(['JacobianMatrix', ['List', 'a', 'h']]).evaluate().operator
    ).toBe('Error');
  });

  // A system of one is still a system: a 1×n matrix, not the gradient vector.
  test('a single-element list is a 1×n matrix', () => {
    const ce = new ComputeEngine();
    ab(ce);
    expect(
      ce
        .box(['JacobianMatrix', ['List', 'a']])
        .evaluate()
        .toString()
    ).toBe('[[2x * y,x^2]]');
  });

  test('the static type is a matrix', () => {
    const ce = new ComputeEngine();
    ab(ce);
    expect(
      ce.box(['JacobianMatrix', ['List', 'a', 'b']]).type.matches('matrix')
    ).toBe(true);
  });

  test('the counterexample map, as named components, has determinant -2', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'a',
      ce.parse('(x, y, z) \\mapsto (1 + x y)^3 z + y^2 (1 + x y)(4 + 3 x y)')
    );
    ce.assign(
      'b',
      ce.parse('(x, y, z) \\mapsto y + 3 x (1 + x y)^2 z + 3 x y^2 (4 + 3 x y)')
    );
    ce.assign('c', ce.parse('(x, y, z) \\mapsto 2 x - 3 x^2 y - x^3 z'));
    const det = ce
      .box(['Determinant', ['JacobianMatrix', ['List', 'a', 'b', 'c']]])
      .evaluate()
      .simplify();
    expect(det.isSame(-2)).toBe(true);
  });
});

// The value of a variable is not read before the differentiation.
describe('JacobianMatrix protects the differentiation variables', () => {
  test('a quoted system in a variable that has a value', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign(
      'g',
      ce.box([
        'Hold',
        ['List', ['Multiply', ['Square', 'x'], 'y'], ['Add', 'x', 'y']],
      ])
    );
    expect(
      ce
        .function('JacobianMatrix', [
          ce.box(['ReleaseHold', 'g']),
          S(ce, 'x', 'y'),
        ])
        .evaluate()
        .toString()
    ).toBe('[[10y,25],[1,1]]');
  });
});

// CE-2974. A function that is not defined yet can still be defined as a
// system before the evaluation, so its Jacobian is typed `matrix | vector`,
// which `Determinant` admits, and not `value`, which it refuses.
describe('JacobianMatrix of a function that is not defined yet', () => {
  test('the static type is the union of the two shapes', () => {
    const ce = new ComputeEngine();
    expect(
      ce.box(['JacobianMatrix', 'G', ['List', 'x', 'y']]).type.toString()
    ).toBe('matrix | vector');
  });

  test('its determinant is valid and evaluates after the definition', () => {
    const ce = new ComputeEngine();
    const det = ce.box([
      'Determinant',
      ['JacobianMatrix', 'G', ['List', 'x', 'y']],
    ]);
    expect(det.isValid).toBe(true);
    expect(det.type.toString()).toBe('number');
    ce.assign(
      'G',
      ce.box([
        'Function',
        ['List', ['Multiply', 'x', 'y'], ['Add', 'x', 'y']],
        'x',
        'y',
      ])
    );
    expect(det.evaluate().toString()).toBe('-x + y');
  });

  test('the Epsil program gives the determinant', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      [
        'let f = (G) => determinant(jacobianMatrix(evaluate(G), [a, b]))',
        'f([a*b, a+b])',
      ].join('\n')
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.value?.toString()).toBe('-a + b');
  });
});

// The value of the matrix is a function of its variables, which are the
// parameters of the function around it.
describe('CE-4797: a Jacobian matrix in an if that is decided after the call', () => {
  // The value when `q` is 1 before the call, and when it gets 1 after.
  const values = (functions: string, call: string): string[] => {
    const before = executeEpsil(
      new ComputeEngine(),
      `let q = 1\n${functions}\n${call}`
    );
    const ce = new ComputeEngine();
    const after = executeEpsil(ce, `${functions}\n${call}`);
    ce.assign('q', 1);
    return [before.value!.toString(), after.value!.evaluate().toString()];
  };

  test.each([
    [
      'function g(x, y) { if q > 0 { jacobianMatrix([x*y, 1+x], [x, y]) } else { 0 } }',
      '[[8,7],[1,0]]',
    ],
    // The body of `f` reads the parameters of `g`, which are 7 and 8.
    [
      'function g(x, y) { let f = z => [z * x * y, z + x]; if q > 0 { jacobianMatrix(f(1), [x, y]) } else { 0 } }',
      '[[0,0],[0,0]]',
    ],
  ])('the witness: %s', (functions, value) => {
    expect(values(functions, 'g(7, 8)')).toEqual([value, value]);
  });

  test.each([
    ['jacobianMatrix(x^2*y, [x, y])', '[112,49]'],
    ['jacobianMatrix([x^2*y, y + z], [x, z])', '[[112,0],[0,1]]'],
    ['jacobianMatrix([f(1), f(x)], [x, y])', '[[0,0],[392,0]]'],
    ['jacobianMatrix([D(f(1), x), y], [x, y])', '[[0,0],[0,1]]'],
    ['jacobianMatrix(h(x, y), [x, y])', '[[56,49],[1,0]]'],
    ['jacobianMatrix([x*y, 1+x], [x, y])[1]', '[8,7]'],
    ['determinant(jacobianMatrix([x^2*y, y+x], [x, y]))', '63'],
  ])('%s', (expr, value) => {
    expect(
      values(
        `function g(x, y) { let f = z => z * x^2 * y; let h = (u, v) => [u*v*x, u]; if q > 0 { ${expr} } else { 0 } }`,
        'g(7, 8)'
      )
    ).toEqual([value, value]);
  });

  test('a function of several statements beside a derivative', () => {
    expect(
      values(
        'function g(x, y) { let f = z => { let k = z * x^2; k * y^2 }; if q > 0 { jacobianMatrix([f(1), D(x^2*y, x)], [x, y]) } else { 0 } }',
        'g(7, 8)'
      )
    ).toEqual(['[[0,0],[16,14]]', '[[0,0],[16,14]]']);
  });

  test.each([
    ['D(jacobianMatrix(x^2*y^2, [x, y]), x)', '[128,224]'],
    ['D(jacobianMatrix([x^2*y, x], [x, y])[1][1], x)', '16'],
    [
      'jacobianMatrix(jacobianMatrix(x^2*y^2, [x, y]), [x, y])',
      '[[128,224],[224,98]]',
    ],
  ])('a derivative of a matrix: %s', (expr, value) => {
    expect(
      values(`function g(x, y) { if q > 0 { ${expr} } else { 0 } }`, 'g(7, 8)')
    ).toEqual([value, value]);
    // The value stays the same when it is evaluated again.
    const { value: result } = executeEpsil(
      new ComputeEngine(),
      `function g(x, y) { ${expr} }\nlet r = g(7, 8)\nr`
    );
    expect(result!.toString()).toBe(value);
    expect(result!.evaluate().toString()).toBe(value);
  });

  test('a derivative of a matrix outside a function', () => {
    const ce = new ComputeEngine();
    expect(
      executeEpsil(
        ce,
        'jacobianMatrix(jacobianMatrix(x^2*y^2, [x, y]), [x, y])'
      ).value!.toString()
    ).toBe('[[2y^2,4x * y],[4x * y,2x^2]]');
  });

  test('symbolic arguments, also with the names of the variables', () => {
    const g =
      'function g(x, y) { if q > 0 { jacobianMatrix([x^2*y, 1+x], [x, y]) } else { 0 } }';
    for (const [call, value] of [
      ['g(a, b)', '[[2a * b,a^2],[1,0]]'],
      ['g(x, y)', '[[2x * y,x^2],[1,0]]'],
      // `x` and `y` are both variables, so the matrix `[[2x*y, x^2], [1, 0]]` is
      // taken at the point `(x^2, x*y)`.
      ['g(x^2, x*y)', '[[2y * x^3,x^4],[1,0]]'],
    ])
      expect(values(g, call)).toEqual([value, value]);
  });

  test('a local variable, and a value that is assigned again', () => {
    const matrix = 'if q > 0 { jacobianMatrix([x*y, 1+x], [x, y]) } else { 0 }';
    for (const g of [
      `function g(a) { let x = a; let y = 8; ${matrix} }`,
      `function g(x) { let y = 8; let r = ${matrix}; x = 1; r }`,
    ])
      expect(values(g, 'g(7)')).toEqual(['[[8,7],[1,0]]', '[[8,7],[1,0]]']);
  });
});

// Each variable of the matrix is the variable of the function around it, in
// every column, also where an argument of that function supplies its name.
describe('CE-5293: the names of an argument that are variables of the matrix', () => {
  const run = (source: string): string =>
    executeEpsil(new ComputeEngine(), source).value!.toString();
  // The value when `q` is 1 before the call, and when it gets 1 after.
  const values = (source: string): string[] => {
    const ce = new ComputeEngine();
    const after = executeEpsil(ce, source).value!;
    ce.assign('q', 1);
    return [run(`let q = 1\n${source}`), after.evaluate().toString()];
  };

  test('the witnesses: an argument holds a variable of the matrix', () => {
    expect(
      run('function g(x, p) { jacobianMatrix([p*y, 1+x], [x, y]) }\ng(3, x^2)')
    ).toBe('[[6y,9],[1,0]]');
    expect(
      run('function g(p, x) { jacobianMatrix(p, [x, y]) }\ng([x*y, x^2], 7)')
    ).toBe('[[y,7],[14,0]]');
  });

  test.each([
    'function g(x, y) { let f = (x, y) => [x*y, x]; if q > 0 { jacobianMatrix(f) } else { 0 } }',
    'function F(x, y) { [x*y, x] }\nfunction g(x, y) { if q > 0 { jacobianMatrix(F) } else { 0 } }',
    'function F(x: real, y: real) { [x*y, x] }\nfunction g(x, y) { if q > 0 { jacobianMatrix(F) } else { 0 } }',
    'function A(x, y) { x*y }\nfunction B(x, y) { x }\nfunction g(x, y) { if q > 0 { jacobianMatrix([A, B]) } else { 0 } }',
  ])('the witnesses: a function and no variable: %s', (g) => {
    expect(values(`${g}\ng(7, 8)`)).toEqual(['[[8,7],[1,0]]', '[[8,7],[1,0]]']);
  });

  test('a function whose parameters are not those of the call', () => {
    const g =
      'function F(u, v) { [u*v, u] }\nfunction g(x, y) { if q > 0 { jacobianMatrix(F) } else { 0 } }';
    expect(values(`${g}\ng(7, 8)`)).toEqual(['[[v,u],[1,0]]', '[[v,u],[1,0]]']);
  });

  test.each([
    ['g(x, x^2)', '[[2x * y,x^2],[1,0]]'],
    ['g(y, x^2)', '[[2y^2,y^2],[1,0]]'],
    ['g(3, a*x^2)', '[[6a * y,9a],[1,0]]'],
    ['g(3, a)', '[[0,a],[1,0]]'],
  ])('%s', (call, value) => {
    const matrix = 'jacobianMatrix([p*y, 1+x], [x, y])';
    expect(run(`function g(x, p) { ${matrix} }\n${call}`)).toBe(value);
    expect(
      values(`function g(x, p) { if q > 0 { ${matrix} } else { 0 } }\n${call}`)
    ).toEqual([value, value]);
  });

  test('two arguments that exchange the variables', () => {
    expect(
      values(
        'function g(x, y) { if q > 0 { jacobianMatrix([x^2*y, x], [x, y]) } else { 0 } }\ng(y, x)'
      )
    ).toEqual(['[[2x * y,y^2],[1,0]]', '[[2x * y,y^2],[1,0]]']);
  });

  test.each([
    ['function g(x, p) { jacobianMatrix(p*y, [x, y]) }', 'g(3, x^2)', '[6y,9]'],
    [
      'function g(p) { let x = 3; jacobianMatrix([p*y, 1+x], [x, y]) }',
      'g(x^2)',
      '[[6y,9],[1,0]]',
    ],
    [
      'function g(x, p) { jacobianMatrix(jacobianMatrix(p*y^2, [x, y]), [x, y]) }',
      'g(3, x^2)',
      '[[2y^2,12y],[12y,18]]',
    ],
    [
      'function g(x, y) { jacobianMatrix(if x > 0 { x*y } else { y }, [x, y]) }',
      'g(-7, 8)',
      '[0,1]',
    ],
    [
      'function F(x, y) { [x*y, x] }\nfunction g(y) { [jacobianMatrix(F) for x in 1..2] }',
      'g(8)',
      '[[[8,1],[1,0]],[[8,2],[1,0]]]',
    ],
  ])('%s', (g, call, value) => {
    expect(run(`${g}\n${call}`)).toBe(value);
  });

  // `k(1)` is `x + 1`, with the `x` of the caller, which has no value: it is the
  // variable.
  test('a function of the caller that reads a name of a variable', () => {
    expect(
      run(
        'function g(k, x) { jacobianMatrix([k(1)*x*y, y], [x, y]) }\ng(t => t + x, 3)'
      )
    ).toBe('[[7y,12],[0,1]]');
  });

  test('a function whose body binds the name of its parameter', () => {
    expect(
      values(
        'function F(x) { D(x^3, x) }\nfunction g(x) { if q > 0 { jacobianMatrix(F) } else { 0 } }\ng(3)'
      )
    ).toEqual(['[18]', '[18]']);
  });

  test('a variable that is not a parameter and has a value', () => {
    const g = 'let y = 5\nfunction g(x) { jacobianMatrix([x*y^2], [x, y]) }';
    expect(run(`${g}\ng(7)`)).toBe('[[25,70]]');
    expect(run(`${g}\ng(a)`)).toBe('[[25,10a]]');
    expect(
      run(
        'let y = 5\nfunction g(x, p) { jacobianMatrix([p*y, 1+x], [x, y]) }\ng(3, x^2)'
      )
    ).toBe('[[30,9],[1,0]]');
  });

  test('a function is taken at the variables', () => {
    expect(
      run(
        'function F(x, y) { let z = x*y; [z^2, x] }\nfunction g(x, y) { jacobianMatrix(F, [x, y]) }\ng(3, 2)'
      )
    ).toBe('[[24,36],[1,0]]');
  });

  test('a variable that the program assigned', () => {
    expect(run('let x = 5\njacobianMatrix([x^2*y, x], [x, y])')).toBe(
      '[[10y,25],[1,0]]'
    );
  });
});

describe('CE-5291: a system that is the value of a call', () => {
  const run = (source: string, ce = new ComputeEngine()): string =>
    executeEpsil(ce, source).value!.toString();
  const f = 'function f(z) { let k = z * x; [k * y, z + x] }';

  test('the witness: one row for each function', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'function f(z) { let k = z * x; [k * y, z + x] }\njacobianMatrix(f(1), [x, y])'
    );
    expect(value!.toString()).toBe('[[y,x],[1,0]]');
  });

  test.each([
    ['jacobianMatrix(f(1), [x, y, w])', '[[y,x,0],[1,0,0]]'],
    ['jacobianMatrix(f(1), [x])', '[[y],[1]]'],
    ['jacobianMatrix(2 * f(1), [x, y])', '[[2y,2x],[2,0]]'],
    ['jacobianMatrix(f(1)[1], [x, y])', '[y,x]'],
    ['let a = 5\nlet m = jacobianMatrix(f(a), [x, y])\nm[2]', '[1,0]'],
  ])('%s', (source, value) => {
    expect(run(`${f}\n${source}`)).toBe(value);
  });

  test.each([
    ['f(1)', '1', '[[y,x],[1,0]]'],
    ['f(1)', '-1', '[0,0]'],
    ['2 * f(1)', '1', '[[2y,2x],[2,0]]'],
    ['2 * f(1)', '-1', '[0,0]'],
    ['-f(1)', '1', '[[-y,-x],[-1,0]]'],
  ])('a list or a number: %s with q = %s', (system, q, value) => {
    const f =
      'function f(z) { let k = z * x; if q > 0 { [k * y, z + x] } else { 0 } }';
    const matrix = `jacobianMatrix(${system}, [x, y])`;
    expect(run(`let q = ${q}\n${f}\n${matrix}`)).toBe(value);
    // The condition is decided after the call.
    const ce = new ComputeEngine();
    const after = executeEpsil(ce, `${f}\n${matrix}`).value!;
    ce.assign('q', Number(q));
    expect(after.evaluate().toString()).toBe(value);
  });

  test('a scalar that reads an undecided list has a gradient', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'let q = 1\nfunction g(x, y) { jacobianMatrix(x * norm(if q > 0 { [x, y] } else { [y, x] }), [x, y]) }\ng(7, 8)'
    );
    expect(value!.operator).toBe('List');
  });

  test('a coefficient with a value when a condition selects a branch', () => {
    const f = 'jacobianMatrix(if q > 0 { [a * x, x^2] } else { a * x }, [x])';
    expect(run(`let a = 3\nlet q = -1\n${f}`)).toBe('[3]');
    expect(run(`let a = 3\nlet q = 1\n${f}`)).toBe('[[3],[2x]]');
    expect(run(`let q = 1\nfunction g(a, x) { ${f} }\ng(3, 5)`)).toBe(
      '[[3],[10]]'
    );
  });

  test('a variable with a value when a condition selects a list', () => {
    expect(
      run(
        'let q = 1\nlet x = 5\nlet y = 3\njacobianMatrix(if q > 0 { [x^2 * y, x] } else { [y, 2x] }, [x, y])'
      )
    ).toBe('[[30,25],[1,0]]');
  });

  // The body of `f` reads the values 7 and 8 of the parameters of `g`.
  test('a local function that reads the parameters', () => {
    expect(
      run(
        'function g(x, y) { let f = z => { let k = z * x; k^2 * y }; jacobianMatrix(f(1), [x, y]) }\ng(7, 8)'
      )
    ).toBe('[0,0]');
    expect(
      run('function g(x, y) { jacobianMatrix(x^2 * y, [x, y]) }\ng(7, 8)')
    ).toBe('[112,49]');
  });

  test('a scalar function of several statements gives its gradient', () => {
    expect(
      run(
        'function s(z) { let k = z * x; k * y + x }\njacobianMatrix(s(3), [x, y])'
      )
    ).toBe('[3y + 1,3x]');
  });

  test.each([
    `${f}\nfunction g(x, y) { if q > 0 { jacobianMatrix(f(1), [x, y]) } else { 0 } }`,
    'function g(x, y) { let f = z => { let k = z * x; [k * y, z + x] }; if q > 0 { jacobianMatrix(f(1), [x, y]) } else { 0 } }',
    'function g(x, y) { let f = z => { let k = z * x; [k * y, z + x] }; jacobianMatrix(f(1), [x, y]) }',
    'function g(x, y) { let f = z => { let k = z * x; if q > 0 { [k * y, z + x] } else { [k, y] } }; jacobianMatrix(f(1), [x, y]) }',
    'function g(x, y) { let f = z => if q > 0 { [z * x * y, z + x] } else { [x, y] }; jacobianMatrix(f(1), [x, y]) }',
  ])('decided before and after the call: %s', (functions) => {
    // The function of the first program reads the `x` and the `y` of the program,
    // which have no value: they are the variables. The others read the values of
    // the parameters of `g`.
    const value = functions.startsWith(f) ? '[[8,7],[1,0]]' : '[[0,0],[0,0]]';
    expect(run(`let q = 1\n${functions}\ng(7, 8)`)).toBe(value);
    const ce = new ComputeEngine();
    const after = executeEpsil(ce, `${functions}\ng(7, 8)`).value!;
    ce.assign('q', 1);
    expect(after.evaluate().toString()).toBe(value);
  });

  test('an undecided condition between lists of different lengths stays unevaluated', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      'function f(z) { let k = z * x; if q > 0 { [k * y, z + x] } else { [k] } }\njacobianMatrix(f(1), [x, y])'
    );
    expect(value!.operator).toBe('JacobianMatrix');
    ce.assign('q', 1);
    expect(value!.evaluate().toString()).toBe('[[y,x],[1,0]]');
    ce.assign('q', -1);
    expect(value!.evaluate().toString()).toBe('[[1,0]]');
  });

  test.each([
    'function f(z) { let k = z * x; [[k, y], [x, y]] }\njacobianMatrix(f(1), [x, y])',
    `${f}\njacobianMatrix([f(1), x], [x, y])`,
  ])('a function whose value is not a list of scalars: %s', (source) => {
    expect(executeEpsil(new ComputeEngine(), source).value!.operator).toBe(
      'JacobianMatrix'
    );
  });
});

import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

/** Run the cells in order in one engine: the value of the last one, or the
 * message of the first error. */
function run(...cells: string[]): string {
  const ce = new ComputeEngine();
  let value = '';
  for (const cell of cells) {
    const result = executeEpsil(ce, cell);
    const error = result.diagnostics.find((d) => d.severity === 'error');
    if (error !== undefined) return String(error.message);
    value = String(result.value);
  }
  return value;
}

const FUNCTION = 'function f(n: integer) pure -> integer { g(n) }';
const LET = 'let f: (integer) pure -> integer = (n) => g(n)';

describe('CE-3984: a stated effect set is trusted for a name with no definition', () => {
  test.each([FUNCTION, LET])('%s: the callee comes from a later cell', (f) => {
    expect(run(f, 'g(n) = n + 1', 'f(3)')).toBe('4');
  });

  // `docs/EFFECTS-MODEL.md`, "Dependency order": a trusted contract is not
  // checked when the name gets a definition, nor when it gets another one.
  test.each([FUNCTION, LET])('%s: the later callee is not checked', (f) => {
    expect(run(f, 'g(n) = 7 + 0 * random(1..n)', '1')).toBe('1');
    expect(run(f, 'g(n) = n', 'g(n) = 7 + 0 * random(1..n)', '1')).toBe('1');
  });

  test.each([FUNCTION, LET])('%s: a known callee is checked', (f) => {
    expect(run('g(n) = random(1..n)', f)).toMatch(/pure effects.*random/);
    expect(run('g(n) = n', f, 'g(n) = random(1..n)')).toMatch(/effects/);
  });

  test('a new literal is checked again after a trusted one', () => {
    const ce = new ComputeEngine();
    const body = (callee: string) =>
      ce.box(['Function', [callee, 'n'], 'n'] as any);
    ce.declare('f', '(integer) pure -> integer');
    ce.assign('f', body('g'));
    ce.assign('h', ce.box(['Function', 'n', 'n']));
    ce.assign('f', body('h'));
    expect(() =>
      ce.assign('h', ce.box(['Function', ['Random', ['Range', 1, 'n']], 'n']))
    ).toThrow(/declared effects `pure`/);
  });

  test('a literal that states its effects, given as `evaluate`', () => {
    const ce = new ComputeEngine();
    const stating = ['Typed', ['g', 'n'], { str: '(integer) pure -> integer' }];
    ce.declare('f', { evaluate: ce.box(['Function', stating, 'n'] as any) });
    ce.assign('g', ce.box(['Function', ['Random', ['Range', 1, 'n']], 'n']));
    expect(ce.box('f').type.toString()).toMatch(/pure/);
  });

  test('a constant whose value is computed again', () => {
    const ce = new ComputeEngine();
    ce.declare('f', {
      isConstant: true,
      type: '(integer) pure -> integer',
      value: ['Function', ['g', 'n'], 'n'],
    });
    ce.precision = 50;
    ce.assign('g', ce.box(['Function', ['Random', ['Range', 1, 'n']], 'n']));
    expect(ce.box('g').type.toString()).toMatch(/random/);
  });

  test('a recursive function declared with its value', () => {
    const ce = new ComputeEngine();
    ce.declare('f', {
      type: '(integer) pure -> integer',
      value: ce.box([
        'Function',
        ['If', ['Less', 'n', 1], 0, ['f', ['Add', 'n', -1]]],
        'n',
      ]),
    });
    expect(ce.box(['f', 3]).evaluate().json).toBe(0);
  });
});

describe('the function that a contract is checked for', () => {
  const RANDOM = ['Function', ['Random', ['Range', 1, 'n']], 'n'] as any;
  const PURE = '(integer) pure -> integer';

  test('a function given by its name', () => {
    const ce = new ComputeEngine();
    ce.assign('r', ce.box(RANDOM));
    ce.declare('f', PURE);
    expect(() => ce.assign('f', ce.symbol('r'))).toThrow(/effects `pure`/);
  });

  // The body calls the outer `f`, so the call is not a recursive one.
  test.each(['assign', 'declare'])('a call of an outer `f`: %s', (route) => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.box(RANDOM));
    const literal = ce.box(['Function', ['f', 'n'], 'n']);
    ce.pushScope();
    expect(() => {
      if (route === 'declare') ce.declare('f', { type: PURE, value: literal });
      else {
        ce.declare('f', PURE);
        ce.assign('f', literal);
      }
    }).toThrow(/effects `pure`/);
  });
});

describe('CE-3984: the effects that the rest of the body has are not trusted', () => {
  const pure = (body: string) =>
    run(
      'let w: integer = 0',
      `function f(n: integer) pure -> integer { ${body} }`,
      '1'
    );

  test('a write, a draw and an output', () => {
    expect(pure('w = n; g(n)')).toMatch(/pure effects.*scope effects/);
    expect(pure('g(n) + random(1..n)')).toMatch(/pure effects.*random/);
    expect(pure('g(random(1..n))')).toMatch(/pure effects.*random/);
    expect(pure('print(n); g(n)')).toMatch(/pure effects.*console effects/);
  });

  test('a draw of a frame of the body is not an effect of the function', () => {
    expect(pure('g(n) + withRandomSeed(42, random(1..n))')).toBe('1');
  });

  test('a write to a local of the body is not an effect of the function', () => {
    expect(pure('let k = 1; k = n; g(k)')).toBe('1');
  });

  test('a write of a local function to a local of the body', () => {
    const helper = 'function h(k: integer) scope -> integer { t = k; g(k) }';
    expect(pure(`let t = 0; ${helper}; h(n)`)).toBe('1');
  });

  test('a known function whose effects are not known', () => {
    const ce = new ComputeEngine();
    ce.declare('k', '(integer) any -> integer');
    const f = (body: string) =>
      String(
        executeEpsil(ce, `function f(n: integer) pure -> integer { ${body} }`)
          .diagnostics[0]?.message
      );
    expect(f('k(n)')).toMatch(/pure effects.*any effects/);
    expect(f('k(n) + g(n)')).toMatch(/pure effects.*any effects/);
    // A seeded frame removes the effect `random` only.
    expect(f('withRandomSeed(42, k(n))')).toMatch(/pure effects.*any effects/);
    expect(f('withRandomSeed(42, k(n)) + g(n)')).toMatch(
      /pure effects.*any effects/
    );
  });

  test('a callback given to a known function that does not call it', () => {
    expect(pure('let q = (c) => 1; q(() => do { w = n; n })')).toMatch(/scope/);
    expect(pure('let q = (c) => 1; q(() => do { w = n; n }); g(n)')).toMatch(
      /scope/
    );
  });

  // The unknown function may keep the callback and never call it.
  test('the effects of a callback given to the unknown name are not proven', () => {
    expect(pure('g(() => do { w = n; n })')).toBe('1');
    expect(pure('g(() => random(1..n))')).toBe('1');
  });
});

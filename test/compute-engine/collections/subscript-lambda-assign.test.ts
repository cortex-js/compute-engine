import { ComputeEngine } from '../../../src/compute-engine';

/**
 * A FUNCTION LITERAL assigned to a subscripted name (CE-2640).
 *
 * The base of the target decides, as for any other value: with `l` not
 * bound in the scope, `l_P := P ↦ body` defines the name `l_P`, which holds
 * the function. When the subscript is a symbol that the value uses
 * (`T_n := x ↦ cos(n·arccos x)`), the assignment defines the family `T`,
 * whose member `T(2)` (or `T_2`) is a function. The first reading never
 * changes the base letter: documents use `f` and `f_x` as unrelated names.
 */

const LAMBDA_BODY = 'P \\mapsto \\sqrt{P[1]^2+P[2]^2}';

describe('a function literal assigned to a subscripted name', () => {
  test('the joined name holds the function, and the base is not changed', () => {
    const ce = new ComputeEngine();
    const r = ce
      .parse(`l_{P}\\coloneq ${LAMBDA_BODY}`, { strict: false })
      .evaluate();
    expect(r.operator).toBe('Function');
    expect(
      ce.parse('l_{P}([3,4])', { strict: false }).evaluate().toString()
    ).toBe('5');
    expect(ce.box('l').evaluate().toString()).toBe('l');
  });

  test('a declared joined name holds the function', () => {
    const ce = new ComputeEngine();
    ce.declare('l_P', { signature: '(unknown) -> unknown' });
    const r = ce
      .parse(`l_{P}\\coloneq ${LAMBDA_BODY}`, { strict: false })
      .evaluate();
    expect(r.operator).not.toBe('Error');
    expect(
      ce.parse('l_{P}([3,4])', { strict: false }).evaluate().toString()
    ).toBe('5');
  });

  test('a numeric subscript: `b_1 := x ↦ x²` defines the function `b_1`', () => {
    const ce = new ComputeEngine();
    ce.parse('b_1 \\coloneq x \\mapsto x^2', { strict: false }).evaluate();
    expect(ce.parse('b_1(3)', { strict: false }).evaluate().json).toBe(9);
  });

  test('a subscript that the function uses defines a family', () => {
    const ce = new ComputeEngine();
    const r = ce
      .parse('T_n \\coloneq x \\mapsto \\cos(n \\arccos x)', { strict: false })
      .evaluate();
    expect(r.json).toBe('Nothing');
    // T_2(x) = cos(2 arccos x) = 2x² − 1
    expect(ce.box(['Apply', ['T', 2], 0.5]).evaluate().re).toBeCloseTo(-0.5);
    expect(ce.parse('T_2(0.5)', { strict: false }).evaluate().re).toBeCloseTo(
      -0.5
    );
  });
});

describe('the neighboring spellings are unchanged', () => {
  test('integer recurrence: a_1 := 1; a_n := a_{n-1} + 2', () => {
    const ce = new ComputeEngine();
    ce.parse('a_1 \\coloneq 1', { strict: false }).evaluate();
    ce.parse('a_n \\coloneq a_{n-1} + 2', { strict: false }).evaluate();
    expect(ce.parse('a_4', { strict: false }).evaluate().toString()).toBe('7');
  });

  test('non-lambda family: l_P := P² + 1 defines l', () => {
    const ce = new ComputeEngine();
    ce.parse('l_P \\coloneq P^2 + 1', { strict: false }).evaluate();
    expect(ce.parse('l(3)', { strict: false }).evaluate().toString()).toBe(
      '10'
    );
  });

  test('head-application defines the joined symbol (the Tycho importer shape)', () => {
    const ce = new ComputeEngine();
    ce.declare('l_P', { signature: '(unknown) -> unknown' });
    ce.parse('l_{P}(P)\\coloneq \\sqrt{P[1]^2+P[2]^2}', {
      strict: false,
    }).evaluate();
    expect(
      ce.parse('l_{P}([3,4])', { strict: false }).evaluate().toString()
    ).toBe('5');
  });

  test('declared joined name + expression: assigns the SYMBOL, base letter untouched', () => {
    // A declared `l_P` takes `l_{P} := P²+1` as a value assignment:
    // defining a family on the base letter `l` instead would shadow the
    // declaration (and documents use `f` and `f_x` as unrelated names).
    const ce = new ComputeEngine();
    ce.declare('l_P', 'unknown');
    ce.parse('l_{P} \\coloneq P^2+1', { strict: false }).evaluate();
    expect(ce.box('l_P').evaluate().toString()).toBe('P^2 + 1');
    expect(ce.box('l').evaluate().toString()).toBe('l');
  });

  test('declared NUMERIC joined name wins over the sequence base case', () => {
    const ce = new ComputeEngine();
    ce.declare('b_1', 'number');
    ce.parse('b_1 \\coloneq 5', { strict: false }).evaluate();
    expect(ce.box('b_1').evaluate().toString()).toBe('5');
  });

  test('a name assigned again gives the recurrence its last value', () => {
    // `a_1` is a name until the recurrence makes it a base case
    const ce = new ComputeEngine();
    ce.parse('a_1 \\coloneq 1', { strict: false }).evaluate();
    ce.parse('a_1 \\coloneq 3', { strict: false }).evaluate();
    ce.parse('a_n \\coloneq a_{n-1} + 2', { strict: false }).evaluate();
    expect(ce.parse('a_3', { strict: false }).evaluate().toString()).toBe('7');
  });

  test('the API route is untouched: ce.assign(name, ⟨Function value⟩)', () => {
    // Consumers assign lambda VALUES to subscript-spelled names via the API
    // (the importer's alias and recursive-lambda routes).
    const ce = new ComputeEngine();
    ce.assign('m_1', ce.parse('x \\mapsto 2x', { strict: false }));
    expect(ce.parse('m_1(4)', { strict: false }).evaluate().toString()).toBe(
      '8'
    );
  });
});

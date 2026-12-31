import { ComputeEngine } from '../../../../src/compute-engine';
import { isSubtype } from '../../../../src/common/type/subtype';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

// CE-422. The parameter receives Missing. The body determines whether
// the call returns the marker, contains it or replaces it.
const POINT = 'tuple<number, number>';
const PAIR = 'a \\mapsto (a, 1)';

describe('the type of a call over an absent argument', () => {
  test.each([
    'list<real>',
    'string',
    'boolean',
    'real',
    'integer',
    'number',
    POINT,
    `broadcastable<${POINT}>`,
    'any',
    'unknown',
    undefined,
  ])('a %s parameter preserves the absent coordinate', (signature) => {
    const engine = new ComputeEngine();
    if (signature !== undefined)
      engine.declare('f', { signature: `(${signature}) -> unknown` });
    engine.assign('f', engine.box(['Function', ['Tuple', 'a', 1], 'a']));
    const call = engine.box(['f', 'Missing']);
    const value = call.evaluate();
    expect(value.json).toEqual(['Tuple', 'Missing', 1]);
    expect(call.type.toString()).toBe('tuple<missing, integer>');
    expect(isSubtype(value.type.type, call.type.type)).toBe(true);
  });

  test('pairing a list with a scalar needs the list', () => {
    // With a list parameter, (a, 1) constructs a PointList. A Tuple can
    // store Missing, but the list of points needs the absent list's length.
    ce.declare('f', { signature: '(list<real>) -> unknown' });
    ce.assign('f', ce.parse(PAIR));
    const call = ce.box(['f', 'Missing']);
    expect(call.type.toString()).toBe('list<tuple<real, integer>>');
    expect(call.evaluate().json).toBe('Missing');
  });

  test('an argument or a parameter declared with missing is a static error', () => {
    expect(() => ce.declare('P', 'string | missing')).toThrow();
    expect(() =>
      ce.declare('f', { signature: '(string | missing) -> unknown' })
    ).toThrow();
  });

  test('one literal keeps its result across different declarations', () => {
    const literal = ce.parse(PAIR);
    ce.declare('g', { signature: '(real) -> unknown' });
    ce.assign('g', literal);
    ce.declare('h', { signature: '(any) -> unknown' });
    ce.assign('h', literal);
    const g = ce.box(['g', 'Missing']);
    const h = ce.box(['h', 'Missing']);
    expect(g.type.toString()).toBe(h.type.toString());
    expect(h.type.toString()).toBe('tuple<missing, integer>');
    expect(g.evaluate().json).toEqual(h.evaluate().json);
    expect(h.evaluate().toString()).toBe('("Missing", 1)');
  });

  test('a bare parameter beside an annotated one binds an absent argument', () => {
    ce.assign('g', ce.parse('(p, n: \\mathrm{number}) \\mapsto (p, n)'));
    const expr = ce.box(['g', 'Missing', 2]);
    expect(expr.type.toString()).toBe('tuple<missing, integer>');
    expect(expr.evaluate().toString()).toBe('("Missing", 2)');
  });
});

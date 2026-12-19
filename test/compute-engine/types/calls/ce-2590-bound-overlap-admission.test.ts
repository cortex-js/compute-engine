import { ComputeEngine } from '../../../../src/compute-engine';

/**
 * An operand whose type only overlaps the declared bound of a type variable
 * (`value` at `T: number`) is admitted, as at a ground parameter `number`:
 * the call is held. An operand whose type is disjoint from the bound is
 * still refused, and with several operands each one that is disjoint from
 * the bound is blamed (`validateArguments`, `validate.ts`).
 */

const ce = new ComputeEngine();
ce.declare('w', 'value');
ce.declare('s', 'string');
ce.declare('h', '(T, T) -> T where T: number');

describe('CE-2590: an operand that overlaps the bound of a type variable', () => {
  // `q` is not declared: `Dot(q, Transpose(q))` is typed
  // `matrix | number | vector` (CE-3346). The type of `Conjugate` of that
  // union maps the whole union over the cells of each arm, so it is not
  // pinned here.
  test.each([
    ['Chop', 'Chop(Dot(q, Transpose(q)))'],
    ['Conjugate', 'Conjugate(Dot(q, Transpose(q)))'],
  ])('%s of a product of matrices is held', (head, expected) => {
    const expr = ce.box([head, ['Dot', 'q', ['Transpose', 'q']]]);
    expect(expr.isValid).toBe(true);
    expect(expr.toString()).toBe(expected);
  });

  test('Chop of a product of matrices of unknown rank keeps the union', () => {
    const expr = ce.box(['Chop', ['Dot', 'q', ['Transpose', 'q']]]);
    expect(expr.type.toString()).toBe('list<number> | matrix | number');
  });

  test('Chop of a product of declared matrices evaluates', () => {
    ce.pushScope();
    try {
      ce.declare('M', 'matrix<real>');
      ce.assign('M', ce.box(['List', ['List', 1, 2], ['List', 3, 4]]));
      const expr = ce.box(['Chop', ['Dot', 'M', 'M']]);
      expect(expr.isValid).toBe(true);
      expect(expr.evaluate().toString()).toBe('[[7,10],[15,22]]');
    } finally {
      ce.popScope();
    }
  });

  test('an admitted operand is checked at the bound when the call is evaluated', () => {
    ce.pushScope();
    try {
      ce.declare('ub', {
        signature: '(x: T) -> T where T: number',
        evaluate: ([x]) => x,
      });
      ce.declare('u', 'value');
      const call = ce.box(['ub', 'u']);
      expect(call.isValid).toBe(true);
      ce.assign('u', ce.box({ str: 'hello' }));
      expect(call.evaluate().toString()).toBe(
        'Error(ErrorCode("incompatible-type", "number", "string"), "hello")'
      );
    } finally {
      ce.popScope();
    }
  });

  test('a scalar arm outside the bound is checked when the call is evaluated', () => {
    ce.pushScope();
    try {
      ce.declare('rs', 'real | string');
      const call = ce.box(['Chop', 'rs']);
      expect(call.isValid).toBe(true);
      ce.assign('rs', ce.box({ str: 'a' }));
      expect(call.evaluate().toString()).toBe(
        'Error(ErrorCode("incompatible-type", "broadcastable<number>", "string"), "a")'
      );
    } finally {
      ce.popScope();
    }
  });

  test('a callback is checked with the variable read at the bound', () => {
    ce.pushScope();
    try {
      ce.declare('u', 'value');
      ce.declare('cb', {
        signature: '(x: T, f: (T) -> boolean) -> T where T: number',
      });
      ce.declare('cbG', {
        signature: '(x: number, f: (number) -> boolean) -> number',
      });
      ce.declare('pstr', '(string) -> boolean');
      ce.declare('pnum', '(number) -> boolean');
      const refused =
        'Error(ErrorCode("incompatible-type", "(number) -> boolean", "(string) -> boolean"), "pstr")';
      expect(ce.box(['cbG', 'u', 'pstr']).toString()).toBe(
        `cbG(u, ${refused})`
      );
      expect(ce.box(['cb', 'u', 'pstr']).toString()).toBe(`cb(u, ${refused})`);
      expect(ce.box(['cb', 'u', 'pnum']).isValid).toBe(true);
    } finally {
      ce.popScope();
    }
  });

  test('a NaN at a generic `T: real` gives the value of the ground declaration', () => {
    ce.pushScope();
    try {
      ce.declare('fT', {
        signature: '(x: T) -> T where T: real',
        evaluate: ([x]) => x,
      });
      ce.declare('fG', {
        signature: '(x: real) -> real',
        evaluate: ([x]) => x,
      });
      ce.declare('p', 'real');
      ce.declare('q', 'real');
      const generic = ce.box(['fT', ['Divide', 'p', 'q']]);
      const ground = ce.box(['fG', ['Divide', 'p', 'q']]);
      expect(generic.isValid).toBe(true);
      ce.assign('p', 0);
      ce.assign('q', 0);
      expect(ground.evaluate().toString()).toBe('NaN');
      expect(generic.evaluate().toString()).toBe('NaN');
    } finally {
      ce.popScope();
    }
  });

  test('an operand disjoint from the bound is refused', () => {
    expect(ce.box(['Chop', 's']).toString()).toBe(
      'Chop(Error(ErrorCode("incompatible-type", "broadcastable<number>", "string"), s))'
    );
  });

  test('each operand disjoint from the bound is blamed', () => {
    expect(ce.box(['h', 'w', 'w']).isValid).toBe(true);
    expect(ce.box(['h', 'w', 's']).toString()).toBe(
      'h(w, Error(ErrorCode("incompatible-type", "number", "string"), s))'
    );
    expect(ce.box(['h', 's', 'w']).toString()).toBe(
      'h(Error(ErrorCode("incompatible-type", "number", "string"), s), w)'
    );
  });
});

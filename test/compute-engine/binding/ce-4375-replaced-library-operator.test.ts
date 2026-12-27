import { ComputeEngine } from '../../../src/compute-engine';
import type { LibraryDefinition } from '../../../src/compute-engine';

// A library given to the constructor before the standard ones takes the place
// of the standard definitions of its names. A derivative that names such an
// operator must not call the replacement.

const SEVEN = {
  signature: '(number) -> number',
  evaluate: (_: unknown, { engine }: any) => engine.number(7),
};

/** An engine whose operators `names` always give 7. */
function engineWith(...names: string[]): ComputeEngine {
  return engineWithLibrary(
    Object.fromEntries(names.map((name) => [name, SEVEN]))
  );
}

function engineWithLibrary(definitions: any): ComputeEngine {
  const mine: LibraryDefinition = { name: 'mine', definitions };
  // The engine reports each standard definition that it refuses
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    return new ComputeEngine({
      libraries: [mine, ...ComputeEngine.getStandardLibrary()],
    });
  } finally {
    error.mockRestore();
  }
}

/** The value of `expr` with `z` replaced by 1. */
function at1(ce: ComputeEngine, expr: any): number {
  return ce.box(expr).evaluate().subs({ z: 1 }).N().re;
}

const DOUBLE_POLE = ['Power', ['Subtract', 'z', 1], 2];
const SEC_SQUARED = 1 / Math.cos(1) ** 2;

describe('A library that replaces a standard operator (CE-4375)', () => {
  test('the residue and the derivative of the tangent, with another Sec', () => {
    const mine = {
      name: 'mine',
      definitions: {
        Sec: {
          signature: '(number) -> number',
          evaluate: (_: unknown, { engine }: any) => engine.number(7),
        },
      },
    };
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const ce = new ComputeEngine({
      libraries: [mine, ...ComputeEngine.getStandardLibrary()],
    });
    error.mockRestore();
    const f = ['Divide', ['Tan', 'z'], ['Power', ['Subtract', 'z', 1], 2]];
    // Was 49
    expect(ce.box(['Residue', f, 'z', 1] as any).N().re).toBeCloseTo(3.4255, 4);
    const d = ce.box(['D', ['Tan', 'z'], 'z']).evaluate();
    // Was 49
    expect(d.subs({ z: 1 }).N().re).toBeCloseTo(3.4255, 4);
  });

  test.each([
    ['Tan', SEC_SQUARED],
    ['Cot', -1 / Math.sin(1) ** 2],
    ['Sec', Math.tan(1) / Math.cos(1)],
    ['Csc', -1 / Math.tan(1) / Math.sin(1)],
    ['Tanh', 1 / Math.cosh(1) ** 2],
    ['Coth', -1 / Math.sinh(1) ** 2],
    ['Sech', -Math.tanh(1) / Math.cosh(1)],
    ['Csch', -1 / Math.tanh(1) / Math.sinh(1)],
  ])(
    'the derivative of %s, with the operators of its formula replaced',
    (name, value) => {
      const all = ['Tan', 'Cot', 'Sec', 'Csc', 'Tanh', 'Coth', 'Sech', 'Csch'];
      const ce = engineWith(...all.filter((x) => x !== name));
      expect(at1(ce, ['D', [name, 'z'], 'z'])).toBeCloseTo(value, 10);
    }
  );

  test('the formula has the factor of the angular unit', () => {
    const ce = engineWith('Sec');
    ce.angularUnit = 'deg';
    expect(at1(ce, ['D', ['Tan', 'z'], 'z'])).toBeCloseTo(
      Math.PI / 180 / Math.cos(Math.PI / 180) ** 2,
      10
    );
  });

  test('no value when no other formula is known', () => {
    const ce = engineWith('Cos');
    const d = ce.box(['D', ['Sin', 'z'], 'z']);
    // Was 7
    expect(d.evaluate().operator).toBe('D');
    // The same for a term of a sum, and when it is asked again
    const sum = ce.box(['D', ['Add', ['Sin', 'z'], ['Power', 'z', 2]], 'z']);
    expect(sum.evaluate().operator).toBe('D');
    expect(sum.evaluate().operator).toBe('D');
    const applied = ce.box(['Apply', ['Derivative', 'Sin'], 1]);
    expect(applied.evaluate().isNumberLiteral).toBe(false);
    expect(applied.evaluate().isNumberLiteral).toBe(false);
  });

  test('an explanation has no step with the replaced operator', () => {
    const ce = engineWith('Cos');
    const { result, steps } = ce.box(['Sin', 'z']).explain('D', {
      variable: 'z',
    } as any)!;
    expect(result.operator).toBe('D');
    for (const step of steps) expect(step.value.has('Cos')).toBe(false);
  });

  test('the derivative of a constant call is still 0', () => {
    const ce = engineWith('Sec', 'Cos');
    expect(ce.box(['D', ['Tan', 2], 'z']).evaluate().json).toBe(0);
    expect(
      ce.box(['D', ['Multiply', 'z', ['Tan', 2]], 'z']).evaluate().json
    ).toEqual(['Tan', 2]);
  });

  test.each([
    ['Sqrt', ['Arcsin', 'a']],
    ['Exp', ['GammaRegularized', 2, 3]],
    ['Power', ['Erf', 'a']],
    ['Digamma', ['Beta', ['Sqrt', 2], 'a']],
  ])('with another %s, a constant call has the derivative 0', (name, call) => {
    const ce = engineWith(name as string);
    const d = ce.box(['D', call, 'z'] as any).evaluate();
    expect(d.json).toBe(0);
    if (name === 'Power') return;
    const product = ce.box(['D', ['Multiply', 'z', call], 'z'] as any);
    expect(product.evaluate().isSame(ce.box(call as any).evaluate())).toBe(
      true
    );
  });

  test.each([
    // The rule of a root writes a power, and a negative power a quotient
    ['Power', ['Root', 'z', 3]],
    ['Divide', ['Sqrt', 'z']],
  ])('with another %s, no wrong derivative of a root', (name, root) => {
    const two = { ...SEVEN, signature: '(number, number) -> number' };
    const ce = engineWithLibrary({ [name as string]: two });
    const d = ce.box(['D', root, 'z'] as any).evaluate();
    expect(d.operator).toBe('D');
  });

  test('a replaced constant', () => {
    const ce = engineWithLibrary({
      Pi: { type: 'real', isConstant: true, value: 7 },
    });
    // The derivative of `Erf` holds `Pi`, and the one of `Sin` does not
    expect(ce.box(['D', ['Erf', 'z'], 'z']).evaluate().operator).toBe('D');
    // So does the factor of an angular unit, for a trigonometric function only
    ce.angularUnit = 'deg';
    expect(ce.box(['D', ['Sin', 'z'], 'z']).evaluate().operator).toBe('D');
    expect(ce.box(['D', ['Sinh', 'z'], 'z']).evaluate().json).toEqual([
      'Cosh',
      'z',
    ]);
    ce.angularUnit = 'rad';
    expect(ce.box(['D', ['Sin', 'z'], 'z']).evaluate().json).toEqual([
      'Cos',
      'z',
    ]);
  });

  test('a derivative without a value inside a handler does not stop the outer one', () => {
    const inner = engineWith('Cos');
    const ce = engineWith('Cos');
    for (const engine of [inner, ce]) {
      const name = engine === ce ? 'g' : 'h';
      ce.declare(name, {
        signature: '(number) -> number',
        derivative: () => {
          engine.box(['D', ['Sin', 'z'], 'z']).evaluate();
          return ce.One;
        },
      } as any);
      expect(ce.box(['D', [name, 'z'], 'z']).evaluate().json).toBe(1);
    }
  });

  test('a call of the replacement keeps its value', () => {
    const ce = engineWith('Sec');
    expect(
      ce.box(['D', ['Multiply', ['Sec', 'z'], 'z'], 'z']).evaluate().json
    ).toBe(7);
  });

  test('the error of a measurement', () => {
    const tan = ['Tan', ['Measurement', 1, 0.1]] as any;
    // Was 4.9
    const value = engineWith('Sec').box(tan).N() as any;
    expect(value.op2.re).toBeCloseTo(0.1 * SEC_SQUARED, 10);
    // `Digamma` is in the derivative of the factorial, which has no other form
    const factorial = ['Factorial', ['Measurement', 3, 0.1]] as any;
    expect(engineWith('Digamma').box(factorial).N().operator).toBe('Factorial');
    expect(new ComputeEngine().box(factorial).N().operator).toBe('Measurement');
  });

  test('a definition that the derivative does not need has no effect', () => {
    // `Mean` replaces a standard operator, `Shift` is a new name
    const ce = engineWith('Mean', 'Shift');
    expect(ce.box(['D', ['Tan', 'z'], 'z']).evaluate().json).toEqual([
      'Power',
      ['Sec', 'z'],
      2,
    ]);
    const f = ['Divide', ['Tan', 'z'], DOUBLE_POLE];
    expect(ce.box(['Residue', f, 'z', 1] as any).N().re).toBeCloseTo(
      SEC_SQUARED,
      10
    );
  });

  test('a copy of the standard definition with another description', () => {
    const definitions = ComputeEngine.getStandardLibrary()
      .flatMap((x) => x.definitions ?? [])
      .find((table) => 'Cos' in table)!;
    const ce = engineWithLibrary({
      Cos: { ...(definitions as any).Cos, description: 'The cosine' },
    });
    expect(ce.box(['D', ['Sin', 'z'], 'z']).evaluate().json).toEqual([
      'Cos',
      'z',
    ]);
  });

  test('a definition that the engine refuses has no effect', () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const ce = new ComputeEngine({
      libraries: [
        ...ComputeEngine.getStandardLibrary(),
        {
          name: 'mine',
          requires: ['trigonometry'],
          definitions: { Cos: SEVEN },
        },
      ],
    } as any);
    error.mockRestore();
    expect(at1(ce, ['D', ['Sin', 'z'], 'z'])).toBeCloseTo(Math.cos(1), 10);
  });
});

import { ComputeEngine } from '../../../src/compute-engine';
import { holdsInferredType } from '../../../src/compute-engine/boxed-expression/validate';

function normalizeAtom(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeAtom);
  if (typeof value !== 'string') return value;
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1);
  return value;
}

describe('Validation Entrypoints', () => {
  test('a shared subtree is checked once per inference query (CE-2866)', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    const shared = ce.box(['Sin', 'x']);
    const pair = ce.function('Tuple', [shared, shared]);
    const reads = jest.spyOn(shared, 'ops', 'get');
    try {
      expect(holdsInferredType(pair)).toBe(false);
      expect(reads).toHaveBeenCalledTimes(1);
      expect(holdsInferredType(pair)).toBe(false);
      expect(reads).toHaveBeenCalledTimes(2);
    } finally {
      reads.mockRestore();
    }
    const inferred = ce.box(['Sin', 'y']);
    const mixed = ce.function('Tuple', [pair, inferred, inferred]);
    expect(holdsInferredType(mixed)).toBe(true);
  });

  test('invalid symbol preserves error shape', () => {
    const ce = new ComputeEngine();
    const result = ce.symbol('+').toMathJson();

    expect(result).toEqual([
      'Error',
      ['ErrorCode', 'invalid-symbol', 'invalid-first-char'],
      '+',
    ]);
  });

  test('error() wraps LaTeX where as LatexString', () => {
    const ce = new ComputeEngine();
    const result = normalizeAtom(ce.error('missing', '$x+1$').toMathJson());

    expect(result).toEqual(['Error', 'missing', ['LatexString', 'x+1']]);
  });

  test('typeError() includes expected and actual types', () => {
    const ce = new ComputeEngine();
    const result = normalizeAtom(
      ce.typeError('number', ce.type('boolean'), '$x$').toMathJson()
    );

    expect(result).toEqual([
      'Error',
      ['ErrorCode', 'incompatible-type', 'number', 'boolean'],
      ['LatexString', 'x'],
    ]);
  });

  test('typeError() without actual keeps stable shape', () => {
    const ce = new ComputeEngine();
    const result = normalizeAtom(ce.typeError('number', undefined).toMathJson());

    expect(result).toEqual(['Error', ['ErrorCode', 'incompatible-type', 'number']]);
  });

  test('parse type mismatch preserves incompatible-type payload', () => {
    const ce = new ComputeEngine();
    const result = normalizeAtom(ce.parse('1+(2=2)+3')?.canonical.toMathJson());

    expect(result).toEqual([
      'Add',
      1,
      [
        'Error',
        ['ErrorCode', 'incompatible-type', 'number', 'true'],
        ['Equal', 2, 2],
      ],
      3,
    ]);
  });
});

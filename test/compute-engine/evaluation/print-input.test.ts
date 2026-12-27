import { ComputeEngine } from '../../../src/compute-engine';

//
// `Print` and `Input` — host console I/O. Epsil writes them `print` and
// `input`, but that spelling is a property of the Epsil language (resolved
// by `resolveLibraryNames` before a program is boxed); the engine itself has
// no `print`/`input` binding, which the tests below pin.
//
// Both operators reach the host through the `console` handler of the
// capability registry (`ce.effects`). This file exercises the DEFAULT
// handler — the real `console.log`, the real input sources — which is why it
// patches globals; `effects-registry.test.ts` covers replaced and denied
// handlers.
//
// `Input` is exercised through the browser `prompt()` path only: the default
// handler's Node path does a BLOCKING synchronous read of stdin, which in a
// jest worker (stdin is an open pipe that never delivers data) would deadlock
// the worker. Each `Input` test removes `process.getBuiltinModule` for its
// duration so the default `readLine` falls through to the `prompt()` branch.
//

const ce = new ComputeEngine();

describe('Print', () => {
  let logged: string[];
  let spy: jest.SpyInstance;

  beforeEach(() => {
    logged = [];
    spy = jest
      .spyOn(console, 'log')
      .mockImplementation((...args: unknown[]) => {
        logged.push(args.join(' '));
      });
  });
  afterEach(() => spy.mockRestore());

  test('prints operands space-separated, strings without quotes', () => {
    const result = ce
      .box(['Print', { str: 'x is' }, ['Add', 40, 2]])
      .evaluate();
    expect(logged).toEqual(['x is 42']);
    expect(result.symbol).toBe('Nothing');
  });

  test('prints the booleans and the absence markers as words, not as strings (CE-2072)', () => {
    ce.box([
      'Print',
      'True',
      'False',
      'Nothing',
      'Missing',
      ['List', 'True', 'Nothing'],
      { str: 'True' },
    ]).evaluate();
    expect(logged).toEqual(['true false nothing missing [true,nothing] True']);
  });

  test('console output and ordinary text have separate limits', () => {
    ce.box(['Print', ['Range', 1, 30]]).evaluate();
    expect(logged).toEqual([
      '[' + Array.from({ length: 30 }, (_, i) => i + 1).join(',') + ']',
    ]);
    expect(ce.box(['Range', 1, 30]).toString()).toBe('[1,2,3,4,5,...,26,27,28,29,30]');
  });

  test('an error retains the syntax of its context', () => {
    ce.box([
      'Print',
      ['List', ['Error', { str: 'bad' }, ['Range', 1, 3, 1]]],
    ]).evaluate();
    expect(logged).toEqual(['[Error("bad", 1..3)]']);
  });

  test('no operands prints an empty line', () => {
    ce.box(['Print']).evaluate();
    expect(logged).toEqual(['']);
  });

  test('operands are evaluated before printing', () => {
    ce.box(['Print', ['Multiply', 6, 7]]).evaluate();
    expect(logged).toEqual(['42']);
  });

  test('is impure and carries the console effect label', () => {
    const expr = ce.box(['Print', { str: 'hi' }]);
    expect(expr.isPure).toBe(false);
    expect(expr.effects).toContain('console');
  });

  test('the Epsil spelling `print` is not an engine name', () => {
    // The lowercase spelling belongs to the Epsil language (resolved by
    // `resolveLibraryNames` before a program is boxed); MathJSON writes
    // `Print`. A bare `["print", …]` is an unknown function, as any other
    // undeclared lowercase head is.
    expect(ce.operatorInfo('print')).toBeUndefined();
    expect(ce.box(['print', { str: 'hi' }]).operator).toBe('print');
  });
});

describe('Input', () => {
  // Disable the Node stdin path (see the module comment) and install a
  // mock `prompt()`; restore both afterwards.
  const proc = globalThis.process as unknown as Record<string, unknown>;
  let savedGetBuiltin: unknown;
  beforeEach(() => {
    savedGetBuiltin = proc.getBuiltinModule;
    delete proc.getBuiltinModule;
  });
  afterEach(() => {
    if (savedGetBuiltin !== undefined)
      proc.getBuiltinModule = savedGetBuiltin;
    delete (globalThis as Record<string, unknown>).prompt;
  });

  test('reads a line via prompt(), passing the prompt string', () => {
    const seen: string[] = [];
    (globalThis as Record<string, unknown>).prompt = (p: string) => {
      seen.push(p);
      return 'Arno';
    };
    const result = ce.box(['Input', { str: 'Who? ' }]).evaluate();
    expect(result.string).toBe('Arno');
    expect(seen).toEqual(['Who? ']);
  });

  test('canceled dialog (null) evaluates to Nothing', () => {
    (globalThis as Record<string, unknown>).prompt = () => null;
    const result = ce.box(['Input']).evaluate();
    expect(result.symbol).toBe('Nothing');
  });

  test('no interactive input available: stays unevaluated', () => {
    const result = ce.box(['Input', { str: 'Who? ' }]).evaluate();
    expect(result.operator).toBe('Input');
  });

  test('is impure and carries the console effect label', () => {
    const expr = ce.box(['Input']);
    expect(expr.isPure).toBe(false);
    expect(expr.effects).toContain('console');
  });

  test('the Epsil spelling `input` is not an engine name', () => {
    expect(ce.operatorInfo('input')).toBeUndefined();
  });
});

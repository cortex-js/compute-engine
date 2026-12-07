/**
 * The self-registration slot (`globalThis[Symbol.for('io.cortexjs.compute-engine')]`)
 * is the discovery channel for bundle-external consumers that may only
 * `import type` from this package (e.g. Tycho resolves every CE value export
 * through it at runtime). Its shape is an ADDITIVE contract: consumers
 * feature-detect each name, so entries may be added but never removed or
 * change meaning. This test locks the current contract.
 */
import '../../../src/compute-engine';

const slot = (globalThis as Record<symbol, unknown>)[
  Symbol.for('io.cortexjs.compute-engine')
] as Record<string, unknown>;

describe('global registration slot', () => {
  it('is populated by importing the full entry point', () => {
    expect(slot).toBeDefined();
  });

  it('carries every name of the additive contract', () => {
    const contract: Record<string, 'function' | 'string' | 'object'> = {
      ComputeEngine: 'function',
      version: 'string',
      LatexSyntax: 'function',
      LATEX_DICTIONARY: 'object',
      isExpression: 'function',
      isNumber: 'function',
      isSymbol: 'function',
      isFunction: 'function',
      isString: 'function',
      isCharacter: 'function',
      isTensor: 'function',
      isDictionary: 'function',
      isObject: 'function',
      isCollection: 'function',
      isIndexedCollection: 'function',
      numericValue: 'function',
      sym: 'function',
      compile: 'function',
      canCompile: 'function',
      functionLiteralKey: 'function',
      createDocumentEnvironment: 'function',
      mapsEveryOperand: 'function',
    };
    for (const [name, type] of Object.entries(contract))
      expect(`${name}: ${typeof slot[name]}`).toBe(`${name}: ${type}`);
  });

  it('slot compile is the standalone wrapper, usable without an engine', () => {
    const compile = slot.compile as (expr: unknown) => {
      success: boolean;
      run: (args: Record<string, number>) => number;
    };
    const result = compile('x + 1');
    expect(result.success).toBe(true);
    expect(result.run({ x: 2 })).toBe(3);
  });

  it('slot functionLiteralKey keys two literals of the same text apart', () => {
    const functionLiteralKey = slot.functionLiteralKey as (
      value: unknown
    ) => object | undefined;
    const ComputeEngine = slot.ComputeEngine as new () => {
      box: (json: unknown) => unknown;
    };
    const ce = new ComputeEngine();
    const f = ce.box(['Function', ['Add', 'x', 1], 'x']);
    const g = ce.box(['Function', ['Add', 'x', 1], 'x']);
    expect(functionLiteralKey(f)).toBeDefined();
    expect(functionLiteralKey(f)).toBe(functionLiteralKey(f));
    expect(functionLiteralKey(f)).not.toBe(functionLiteralKey(g));
  });

  it('slot mapsEveryOperand answers for an operator definition', () => {
    const mapsEveryOperand = slot.mapsEveryOperand as (def: unknown) => boolean;
    const ComputeEngine = slot.ComputeEngine as new () => {
      lookupDefinition: (name: string) => { operator?: unknown } | undefined;
    };
    const ce = new ComputeEngine();
    expect(mapsEveryOperand(ce.lookupDefinition('Sin')?.operator)).toBe(true);
    expect(mapsEveryOperand(ce.lookupDefinition('Take')?.operator)).toBe(false);
    expect(mapsEveryOperand(undefined)).toBe(false);
  });

  it('slot canCompile answers for a string, usable without an engine', () => {
    const canCompile = slot.canCompile as (
      expr: unknown,
      options?: unknown
    ) => { ok: boolean };
    expect(canCompile('x + 1', { to: 'glsl' }).ok).toBe(true);
  });
});

describe('main entry exports', () => {
  it('exports canCompile beside compile', async () => {
    const mod = await import('../../../src/compute-engine');
    expect(typeof mod.canCompile).toBe('function');
    expect(mod.canCompile('x + 1', { to: 'glsl' }).ok).toBe(true);
  });
});

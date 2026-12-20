import {
  ComputeEngine,
  createDocumentEnvironment,
} from '../../../src/compute-engine';

// CE-3694: an assignment to `f` in a pushed scope must not write the function
// `g` of an outer scope, which calls the outer `f`. The repair of the
// definitions that wait on `f` (`repairProvisionalDependents()`) took `g`, and
// the write threw when `g` was sealed by `createImports()`.

type Literals = Record<string, unknown>;

const param = (typed: boolean) => (typed ? ['Typed', 'a', "'integer'"] : 'a');

const functions = (typed: boolean): Literals => ({
  f: ['Function', ['Add', 'a', 1], param(typed)],
  g: ['Function', ['Multiply', 2, ['f', 'a']], param(typed)],
});

/** Declare the functions, sealed or not, then declare `name` again in a pushed
 * scope and assign `x ↦ x + 100`. Give the values at 1 of the inner `name`
 * and of `g`, then of `g` when the inner scope is popped, and whether the
 * literal of the outer `g` is the one it had before. */
function assignAgain(name: 'f' | 'g', sealed: boolean, typed: boolean) {
  const ce = new ComputeEngine();
  const declareFunctions = (): void => {
    const declarations = Object.entries(functions(typed)).map(([id, x]) => [
      'Declare',
      id,
      "'function'",
      x,
    ]);
    ce.expr(['Program', ...declarations] as any).evaluate();
  };
  if (sealed) {
    const imports = createDocumentEnvironment(ce, () => {}).createImports(
      declareFunctions
    );
    ce.pushScope(imports.prepare([], {} as any).scope);
  } else declareFunctions();

  const outer = ce.expr('g').value;
  ce.pushScope();
  ce.declare(name, 'function');
  ce.assign(name, ce.expr(['Function', ['Add', 'x', 100], 'x'] as any));
  const inner = ce.expr([name, 1] as any).evaluate().json;
  ce.popScope();
  return {
    inner,
    g: ce.expr(['g', 1]).evaluate().json,
    kept: ce.expr('g').value === outer,
  };
}

describe('CE-3694 ASSIGNMENT OVER A FUNCTION THAT AN OUTER FUNCTION CALLS', () => {
  test.each([
    ['f', true, true],
    ['f', true, false],
    ['f', false, true],
    ['f', false, false],
    ['g', true, true],
    ['g', false, true],
  ] as const)('assign %s, sealed: %s, typed: %s', (name, sealed, typed) => {
    expect(assignAgain(name, sealed, typed)).toEqual({
      inner: 101,
      g: 4,
      kept: true,
    });
  });
});

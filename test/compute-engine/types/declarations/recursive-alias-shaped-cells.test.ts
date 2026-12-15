/**
 * CE-2984: the cells of a list with dimensions cannot be lists
 * (`cellTypeMayCarryDimensions` in `src/common/type/primitive.ts`). The type
 * builder accepts a reference with no definition as a cell type, because it
 * cannot tell yet what the reference denotes: the recursive `list<tree^2>`
 * in the body of `tree`, or a forward reference. The declaration of an
 * alias that gives such a reference its definition applies the rule again,
 * and refuses a definition that holds a list. A list without a length stays
 * valid.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

function errors(ce: ComputeEngine, source: string): string[] {
  return executeEpsil(ce, source)
    .diagnostics.filter((d) => d.severity === 'error')
    .map((d) => JSON.stringify(d.message));
}

function declare(ce: ComputeEngine, name: string, type: string, alias = true) {
  ce.declareType(name, type, { alias });
}

describe('CE-2984: a recursive alias as the cell type of a list with dimensions', () => {
  test('the binary tree of the witness is refused at its declaration', () => {
    const ce = new ComputeEngine();
    const found = errors(
      ce,
      'type alias tree = integer | list<type tree^2>\nfunction size(st: list<tree>) -> integer { length(st) }'
    );
    expect(found[0]).toMatch(/invalid-type-declaration/);
    expect(found[0]).toMatch(
      /a cell of `list<tree\^2>` can be a value of the type alias `tree`, whose definition holds a list/
    );
  });

  test.each([
    ['integer | list<t^2>'],
    ['integer | list<type t^2>'],
    ['integer | vector<t>'],
    ['integer | matrix<t^(2x2)>'],
    ['integer | tensor<t>'],
    ['integer | list<(t | string)^2>'],
  ])('`type alias t = %s` is refused', (body) => {
    const ce = new ComputeEngine();
    expect(() => declare(ce, 't', body)).toThrow(/cannot be lists/);
    // The refused declaration declares nothing.
    expect(() => ce.type('t')).toThrow();
  });

  test('an unshaped recursive list stays valid', () => {
    const ce = new ComputeEngine();
    expect(
      errors(
        ce,
        'type alias tree = integer | list<type tree>\nfunction size(st: list<tree>) -> integer { length(st) }'
      )
    ).toEqual([]);
    expect(
      ce
        .expr(['size', ['List', ['List', ['List', 0, 0], ['List', 0, 0]]]])
        .evaluate()
        .toString()
    ).toBe('1');
  });

  test('the name can be declared again without a length after a refusal', () => {
    const ce = new ComputeEngine();
    expect(
      errors(ce, 'type alias tree = integer | list<type tree^2>\n1')
    ).not.toEqual([]);
    expect(
      errors(ce, 'type alias tree = integer | list<type tree>\n1')
    ).toEqual([]);
  });

  test('a recursive alias whose cells hold no list is accepted', () => {
    const ce = new ComputeEngine();
    expect(() => declare(ce, 'p', 'tuple<integer, list<p^2>>')).not.toThrow();
  });

  test('a recursive nominal type is accepted: it is opaque', () => {
    const ce = new ComputeEngine();
    expect(() =>
      declare(ce, 'n', 'integer | list<type n^2>', false)
    ).not.toThrow();
  });
});

describe('CE-2984: a forward reference as the cell type of a list with dimensions', () => {
  test('the alias that defines it with a list is refused', () => {
    const ce = new ComputeEngine();
    declare(ce, 'a', 'list<type b^2>');
    expect(() => declare(ce, 'b', 'list<integer>')).toThrow(
      /a cell of `list<b\^2>` can be a value of the type alias `b`/
    );
  });

  test('the alias that defines it without a list is accepted', () => {
    const ce = new ComputeEngine();
    declare(ce, 'a', 'list<type c^2>');
    expect(() => declare(ce, 'c', 'integer | string')).not.toThrow();
  });

  test('a nominal type that defines it is accepted', () => {
    const ce = new ComputeEngine();
    declare(ce, 'a', 'list<type d^2>');
    expect(() => declare(ce, 'd', 'list<integer>', false)).not.toThrow();
  });

  test('mutual recursion is refused when the cycle closes', () => {
    const ce = new ComputeEngine();
    declare(ce, 'x', 'integer | list<type y^2>');
    expect(() => declare(ce, 'y', 'x')).toThrow(/cannot be lists/);
  });

  test('a graph of aliases that reach the reference by many paths is walked in a bounded time', () => {
    const ce = new ComputeEngine();
    // `Vn` reaches `F` by 2^n paths. A walk of each path takes hours at
    // depth 30.
    const start = Date.now();
    declare(ce, 'V0', 'type F');
    for (let n = 1; n <= 30; n++) {
      declare(ce, `A${n}`, `V${n - 1}`);
      declare(ce, `B${n}`, `V${n - 1} | integer`);
      declare(ce, `V${n}`, `A${n} | B${n}`);
      // The uses of `F` are found through the paths that merge.
      if (n === 3) declare(ce, 'shaped', 'list<V3^2>');
    }
    // A cached parse is reused only when the type reaches no reference with
    // no definition.
    ce.type('list<V30>');
    ce.type('list<V30>');
    expect(() => declare(ce, 'F', 'list<integer>')).toThrow(
      /a cell of `list<V3\^2>` can be a value of the type alias `F`/
    );
    // A guard against a hang only: the work takes milliseconds.
    expect(Date.now() - start).toBeLessThan(30_000);
  }, 60_000);

  test('CE-3041: a cell type that reaches an alias by many paths is checked in a bounded time', () => {
    // `Vn` reaches `V0` by 2^n paths. A walk of each path took about 2
    // seconds at depth 20, and the time doubles with each level.
    const graph = (v0: string): ComputeEngine => {
      const ce = new ComputeEngine();
      declare(ce, 'V0', v0);
      for (let n = 1; n <= 30; n++) {
        declare(ce, `A${n}`, `V${n - 1}`);
        declare(ce, `B${n}`, `V${n - 1} | integer`);
        declare(ce, `V${n}`, `A${n} | B${n}`);
      }
      return ce;
    };
    const start = Date.now();
    expect(graph('integer').type('list<V30^2>').toString()).toBe('list<V30^2>');
    expect(() => graph('integer | list<integer>').type('list<V30^2>')).toThrow(
      /cannot be lists|can be a list/
    );
    // A cycle of aliases below the graph: every path meets `V0` again.
    const cyclic = graph('integer | type W');
    declare(cyclic, 'W', 'V0 | integer');
    expect(cyclic.type('list<V30^2>').toString()).toBe('list<V30^2>');
    const refused = graph('integer | type W');
    declare(refused, 'W', 'V0 | list<integer>');
    expect(() => refused.type('list<V30^2>')).toThrow(
      /cannot be lists|can be a list/
    );
    // A guard against a hang only: the work takes milliseconds.
    expect(Date.now() - start).toBeLessThan(30_000);
  }, 60_000);

  test('CE-3041: a walk that skips an application of a generic alias on the path is not remembered', () => {
    // `P` walks `H` below `G<integer>`, and skips `G<list<integer>>` there;
    // the arm `H` must walk `H` again and find the list.
    expect(
      errors(
        new ComputeEngine(),
        'type alias a = list<(type P | type H)^2>\ntype alias P = type G<integer>\ntype alias H = type G<list<integer>>\ntype alias G<T> = T | type H\n1'
      ).join()
    ).toMatch(/can be a value of the type alias `G`/);
  });

  test('CE-3041: a walk below a generic alias that skips an alias of its path is not remembered', () => {
    // The arm `P` walks `D` with `G<integer>` and `N` on the path, and skips
    // `N` there; the walk of `N` then skips `G<…>`. The arm `D` must walk
    // `D` again, and reach `G<…>` through `N`.
    const graph =
      'type alias P = type G<integer>\ntype alias D = type N | integer\ntype alias G<T> = T | type N\n';
    expect(
      errors(
        new ComputeEngine(),
        'type alias a = list<(type P | type D)^2>\n' +
          graph +
          'type alias N = type D | type G<list<integer>>\n1'
      ).join()
    ).toMatch(/can be a value of the type alias `N`/);
    // The forward reference `F` is reached only through `G<…>` below `N`.
    expect(
      errors(
        new ComputeEngine(),
        graph +
          'type alias N = type D | type G<type F>\ntype alias a = list<(P | D)^2>\ntype alias F = list<integer>\n1'
      ).join()
    ).toMatch(/can be a value of the type alias `F`/);
  });

  test('an alias of another forward reference passes the use on', () => {
    const ce = new ComputeEngine();
    declare(ce, 'a', 'list<type e^2>');
    declare(ce, 'e', 'type f');
    expect(() => declare(ce, 'f', 'list<integer>')).toThrow(
      /a cell of `list<e\^2>` can be a value of the type alias `f`/
    );
  });

  test('a generic alias is checked at the arguments of the use', () => {
    const ce = new ComputeEngine();
    expect(
      errors(
        ce,
        'type alias a = list<type Cell<list<integer>>^2>\ntype alias Cell<T> = T\n1'
      ).join()
    ).toMatch(/can be a value of the type alias `Cell`/);
    expect(
      errors(
        new ComputeEngine(),
        'type alias a = list<type Cell<integer>^2>\ntype alias Cell<T> = T\n1'
      )
    ).toEqual([]);
  });
});

describe('CE-2984: a refused declaration leaves no use behind', () => {
  test('a forward reference can be declared again without a length', () => {
    const ce = new ComputeEngine();
    declare(ce, 'holder', 'list<type t>');
    expect(() => declare(ce, 't', 'integer | list<t^2>')).toThrow(
      /cannot be lists/
    );
    expect(() => declare(ce, 't', 'integer | list<t>')).not.toThrow();
  });

  test('a use that the static pre-pass recorded is checked by the run', () => {
    // The forward reference `b` exists before the run. The pre-pass parses
    // `list<b^2>`, and its rollback removes the use: the run must record it
    // again, not take the parse from a cache.
    const ce = new ComputeEngine();
    expect(errors(ce, 'type alias z = list<type b>\n1')).toEqual([]);
    expect(
      errors(
        ce,
        'type alias a = list<b^2>\ntype alias b = list<integer>\n1'
      ).join()
    ).toMatch(/can be a value of the type alias `b`/);
  });

  test('a refused type string records no use', () => {
    const ce = new ComputeEngine();
    // A list has one axis at most, so this spelling is refused after its
    // cell type `b` is checked.
    expect(() => ce.type('list<type b^(2x2)>')).toThrow();
    expect(() => declare(ce, 'b', 'list<integer>')).not.toThrow();
  });

  test('a declaration refused after the parse of its parameter bounds records no use', () => {
    const ce = new ComputeEngine();
    declare(ce, 'holder', 'list<type b>');
    // `T` is unused, so the declaration is refused after its bound
    // `list<b^2>` recorded a use of `b`.
    expect(() =>
      ce.declareType('bad', 'integer', {
        alias: true,
        typeParams: 'T: list<b^2>',
      })
    ).toThrow(/never used/);
    expect(() => declare(ce, 'b', 'list<integer>')).not.toThrow();
  });

  test('a parse cached before a rollback records the use again', () => {
    const ce = new ComputeEngine();
    declare(ce, 'z', 'list<type b>');
    const rollback = (
      ce as unknown as { _typeRegistryRollbackPoint(): () => void }
    )._typeRegistryRollbackPoint();
    declare(ce, 'b', 'integer');
    declare(ce, 'a', 'list<b^2>');
    rollback();
    declare(ce, 'a2', 'list<b^2>');
    expect(() => declare(ce, 'b', 'list<integer>')).toThrow(/cannot be lists/);
  });
});

describe('CE-2984: a use through a generic alias keeps its arguments', () => {
  test('the arguments of an applied alias reach the reference it names', () => {
    const found = errors(
      new ComputeEngine(),
      [
        'type alias A = type B<list<integer>>',
        'type alias B<T> = type C<T>',
        'type alias shaped = list<A^2>',
        'type alias C<U> = U',
        '1',
      ].join('\n')
    );
    expect(found.join()).toMatch(/can be a value of the type alias `C`/);
  });

  test('a list with a length whose cell is an applied alias that denotes a list is refused', () => {
    // `A` denotes `list<integer>` once `C` is declared, so `list<A^2>` is
    // refused when it is spelled.
    const found = errors(
      new ComputeEngine(),
      [
        'type alias A = type B<list<integer>>',
        'type alias B<T> = type C<T>',
        'type alias C<U> = U',
        'type alias shaped = list<A^2>',
        '1',
      ].join('\n')
    );
    expect(found.join()).toMatch(/cannot be lists/);
    // The advice reads the definition of `A` at its arguments.
    expect(found.join()).toContain('list<list<integer>>');
  });

  test('two arms that apply one alias to different arguments are both kept', () => {
    const found = errors(
      new ComputeEngine(),
      [
        'type alias A = type B<integer> | type B<list<integer>>',
        'type alias B<T> = type C<T>',
        'type alias shaped = list<A^2>',
        'type alias C<U> = U',
        '1',
      ].join('\n')
    );
    expect(found.join()).toMatch(/can be a value of the type alias `C`/);
  });
});

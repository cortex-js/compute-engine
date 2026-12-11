import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { protocolEdges } from '../../src/compute-engine/conformance-store';

//
// CONFORMANCE OF A SUM TYPE — `type shape is Area { … }` where `shape` is a
// sum (user ruling of 2026-09-22).
//
// The sum sugar registers the sum's own name as a transparent ALIAS of its
// variants, and an alias cannot conform to a protocol. The whole-sum spelling
// therefore DESUGARS: it registers one conformance edge per variant, with
// `Self` bound to that variant in each edge, which is exactly what writing the
// block once per variant does. Dispatch, the registry and the compile tier all
// keep seeing only variant edges, so nothing downstream changes.
//
// A sum is declared once per scope: a second `type shape = … | triangle` in
// the same scope, by the same program or a later one, is `type-redefinition`,
// and the conformances of the first declaration stay as they are.
//

/** Run one Epsil program (one batch). */
function run(ce: ComputeEngine, source: string) {
  return executeEpsil(ce, source);
}

/** The diagnostic codes of a batch, in order. */
function codes(ce: ComputeEngine, source: string): string[] {
  return run(ce, source).diagnostics.map((d) =>
    Array.isArray(d.message) ? String(d.message[0]) : String(d.message)
  );
}

const AREA = `protocol Area {
  function area(self: Self) -> number
}`;

const SHAPE = 'type shape = circle(r: number) | square(s: number)';

/** The whole-sum implementation block: one body, dispatching on the variant
 * it is handed. */
const SHAPE_IS_AREA = `type shape is Area {
  function area(self: Self) -> number {
    match self {
      circle(r) => 3 * r * r
      square(s) => s * s
    }
  }
}`;

/** The target keys of every conformance edge of `protocol`, in order. */
function edgeKeys(ce: ComputeEngine, protocol: string): string[] {
  return protocolEdges(ce._protocolRegistry[protocol]).map((c) => c.targetKey);
}

describe('the whole-sum spelling', () => {
  test('registers one edge per variant and dispatches for each', () => {
    const ce = new ComputeEngine();
    expect(codes(ce, `${AREA}\n${SHAPE}\n${SHAPE_IS_AREA}`)).toEqual([]);

    // One edge per VARIANT: the sum's own name never becomes a target.
    expect(edgeKeys(ce, 'Area')).toEqual(['circle', 'square']);
    expect(
      protocolEdges(ce._protocolRegistry.Area).every((c) => !c.pending)
    ).toBe(true);

    // The qualified spelling.
    expect(run(ce, 'Area.area(circle(2))').value.toString()).toBe('12');
    expect(run(ce, 'Area.area(square(3))').value.toString()).toBe('9');
    // The protocol-member call spelling.
    expect(run(ce, 'let c = circle(2)\nc.area()').value.toString()).toBe('12');
    expect(run(ce, 'let s = square(3)\ns.area()').value.toString()).toBe('9');
  });

  test('a block-less whole-sum conformance declares one pending edge per variant', () => {
    const ce = new ComputeEngine();
    const result = run(ce, `${AREA}\n${SHAPE}\ntype shape is Area`);
    expect(result.diagnostics.map((d) => String(d.message[0]))).toEqual([
      'protocol-implementation-pending',
      'protocol-implementation-pending',
    ]);
    expect(edgeKeys(ce, 'Area')).toEqual(['circle', 'square']);
  });

  test('re-running the statement in a LATER batch replaces, and does not report a duplicate', () => {
    const ce = new ComputeEngine();
    expect(codes(ce, `${AREA}\n${SHAPE}\n${SHAPE_IS_AREA}`)).toEqual([]);
    expect(
      codes(
        ce,
        `type shape is Area {
  function area(self: Self) -> number { 1 }
}`
      )
    ).toEqual([]);
    expect(edgeKeys(ce, 'Area')).toEqual(['circle', 'square']);
    expect(run(ce, 'Area.area(circle(2))').value.toString()).toBe('1');
  });
});

describe('a variant that already conforms individually', () => {
  test('is reported as a duplicate implementation, naming the variant', () => {
    const ce = new ComputeEngine();
    const result = run(
      ce,
      `${AREA}
${SHAPE}
type circle is Area {
  function area(self: Self) -> number { 1 }
}
${SHAPE_IS_AREA}`
    );
    // The existing duplicate-implementation diagnostic, reported against the
    // VARIANT the sum block would have implemented a second time.
    const message = result.diagnostics
      .map((d) => JSON.stringify(d.message))
      .join('\n');
    expect(message).toContain('protocol-implementation-duplicate');
    expect(message).toContain('circle');
    expect(message).toContain('Area');
    expect(result.value.toString()).toBe(
      'Error(ErrorCode("protocol-implementation-duplicate", "the type `circle` already has an implementation of the `Area` protocol in this batch"))'
    );
  });

  test('the duplicate registers nothing at all: `square` keeps no edge from the rejected block', () => {
    const ce = new ComputeEngine();
    run(
      ce,
      `${AREA}
${SHAPE}
type circle is Area {
  function area(self: Self) -> number { 1 }
}
${SHAPE_IS_AREA}`
    );
    expect(edgeKeys(ce, 'Area')).toEqual(['circle']);
  });
});

describe('a variant added to the sum LATER in the same scope', () => {
  const GROWN =
    'type shape = circle(r: number) | square(s: number) | triangle(b: number)';

  test('is refused, and the edges are unchanged', () => {
    const ce = new ComputeEngine();
    expect(codes(ce, `${AREA}\n${SHAPE}\n${SHAPE_IS_AREA}`)).toEqual([]);
    expect(run(ce, GROWN).value.toString()).toContain('type-redefinition');
    expect(edgeKeys(ce, 'Area')).toEqual(['circle', 'square']);
    expect(run(ce, 'Area.area(circle(2))').value.toString()).toBe('12');
  });

  test('growing the sum and re-declaring the conformance in ONE later batch: the growth is refused', () => {
    const ce = new ComputeEngine();
    expect(codes(ce, `${AREA}\n${SHAPE}\n${SHAPE_IS_AREA}`)).toEqual([]);
    expect(
      codes(
        ce,
        `${GROWN}
type shape is Area {
  function area(self: Self) -> number { 5 }
}`
      )
    ).toContain('runtime-error');
    // The sum keeps its two variants; the block of the later batch replaces
    // the implementation of each.
    expect(edgeKeys(ce, 'Area')).toEqual(['circle', 'square']);
    expect(run(ce, 'Area.area(square(3))').value.toString()).toBe('5');
  });

  test('a bare re-assertion of the conformance keeps the block', () => {
    const ce = new ComputeEngine();
    expect(
      codes(
        ce,
        `${AREA}
${SHAPE}
type shape is Area {
  function area(self: Self) -> number {
    match self {
      circle(r) => 3 * r * r
      square(s) => s * s
      _ => 0
    }
  }
}`
      )
    ).toEqual([]);
    // Restating the conformance without a block asserts it again; it does not
    // withdraw the implementation.
    expect(codes(ce, 'type shape is Area')).toEqual([]);
    expect(run(ce, 'Area.area(circle(2))').value.toString()).toBe('12');
  });
});

describe('a variant that is not a legal conformance target', () => {
  test('a variant cannot be re-declared as an alias in the same scope', () => {
    const ce = new ComputeEngine();
    run(ce, `${AREA}\n${SHAPE}`);
    // A later program cannot re-declare a variant as a transparent alias, so
    // the whole-sum spelling still conforms every variant.
    expect(run(ce, 'type alias circle = integer').value.toString()).toContain(
      'type-redefinition'
    );
    expect(codes(ce, SHAPE_IS_AREA)).toEqual([]);
    expect(edgeKeys(ce, 'Area')).toEqual(['circle', 'square']);
  });
});


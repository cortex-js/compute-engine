import { ComputeEngine } from '../../../src/compute-engine';
import type { ViewFacts } from '../../../src/compute-engine/types-definitions';

//
// Each lazy view of the library states its facts in its definition
// (`collection.view`, `ViewFacts`). A reader gives the default answer for a
// fact that is not stated, with no error, so this test names the view that
// forgets them.
//

// These are lazy because they hold their elements, or select an operand
// (`If`): they are not views.
const NOT_VIEWS = ['If', 'List', 'Set', 'Tuple'];

type Handlers = {
  view?: ViewFacts;
  isLazy?: unknown;
  walkSteps?: unknown;
  callsCallbackOnRead?: boolean;
};

function lazyViews(): Map<string, Handlers> {
  const ce = new ComputeEngine();
  const result = new Map<string, Handlers>();
  for (let s: any = ce.context.lexicalScope; s; s = s.parent)
    for (const [name, def] of s.bindings) {
      const handlers = (def as any).operator?.collection as Handlers;
      if (handlers?.isLazy && !NOT_VIEWS.includes(name))
        result.set(name, handlers);
    }
  return result;
}

const views = lazyViews();

function where(test: (view: ViewFacts, h: Handlers) => unknown): string[] {
  return [...views]
    .filter(([, h]) => test(h.view ?? {}, h))
    .map(([name]) => name)
    .sort();
}

describe('THE FACTS OF THE LAZY VIEWS', () => {
  test('every lazy view of the library states its facts', () => {
    expect(views.size).toBeGreaterThan(30);
    const silent = [...views].filter(([, h]) => h.view === undefined);
    expect(silent.map(([name]) => name)).toEqual([]);
  });

  test('a view of the host has no facts', () => {
    const ce = new ComputeEngine();
    ce.declare('Mine', {
      signature: '(integer) -> collection<integer>',
      collection: {
        isLazy: () => true,
        count: () => 0,
        iterator: () => undefined,
      },
    });
    const def = ce.lookupDefinition('Mine') as any;
    expect(def.operator.collection.view).toBeUndefined();
  });

  test('an extension that keeps the handlers of a view keeps its facts', () => {
    const facts = (ce: ComputeEngine) =>
      (ce.lookupDefinition('Filter') as any).operator.collection.view;
    const ce = new ComputeEngine();
    const before = facts(ce);
    ce.declare(
      'Filter',
      { evaluateAsync: async () => undefined },
      { extend: true }
    );
    expect(before.count).toBe('walk');
    expect(facts(ce)).toEqual(before);
  });

  test('a copy of a view of the library gives the values of the view', () => {
    const append = (ce: ComputeEngine) => {
      ce.declare('acc', 'collection');
      ce.declare('s', 'collection');
      ce.assign('acc', ce.box(['List', ['List', 1], ['List', 1]]));
      ce.assign('s', ce.box(['Set', 2, 3]));
      return ce
        .box(['Append', 'acc', 's'])
        .evaluate({ materialization: true })
        .toString();
    };
    const copied = new ComputeEngine();
    copied.declare('Append', {
      ...(copied.lookupDefinition('Append') as any).operator,
    });
    const supplied = new ComputeEngine({
      libraries: ComputeEngine.getStandardLibrary().map((l) => ({ ...l })),
    });
    // The set is one element of the list: it does not make the view a set.
    expect(append(new ComputeEngine())).toBe('[[1],[1],Set(2, 3)]');
    expect(append(copied)).toBe('[[1],[1],Set(2, 3)]');
    expect(append(supplied)).toBe('[[1],[1],Set(2, 3)]');
  });

  test('the views that apply a callback when they are read', () => {
    const callback = where((v) => v.callback);
    expect(callback).toEqual([
      'ChunkBy',
      'Comprehension',
      'DropWhile',
      'Filter',
      'FlatMap',
      'Iterate',
      'Map',
      'Scan',
      'Tabulate',
      'TakeWhile',
    ]);
    // `callsCallbackOnRead` is also about the context of a read. These two
    // views do not set it.
    const flagged = where((_, h) => h.callsCallbackOnRead);
    expect(callback.filter((name) => !flagged.includes(name))).toEqual([
      'ChunkBy',
      'Comprehension',
    ]);
    expect(flagged.filter((name) => !callback.includes(name))).toEqual([]);
  });

  test('the count of the views', () => {
    expect(where((v) => v.count === 'walk')).toEqual([
      'ChunkBy',
      'Dedup',
      'DropWhile',
      'Filter',
      'FlatMap',
      'Iterate',
      'TakeWhile',
    ]);
    expect(where((v) => v.count === 'source')).toEqual([
      'DeleteAt',
      'Drop',
      'Insert',
      'Most',
      'ReplaceAt',
      'Rest',
      'Reverse',
      'RotateLeft',
      'RotateRight',
      'Slice',
      'Take',
    ]);
    // Of the views with one of these counts, the ones that can be larger than
    // their source.
    expect(where((v) => v.count && !v.atMostSource)).toEqual([
      'FlatMap',
      'Insert',
      'Iterate',
    ]);
    expect(where((v) => !v.count && v.atMostSource)).toEqual([]);
    // A read of one position walks these from their start, and a read of their
    // count does not show it.
    expect(where((v) => v.positionWalks)).toEqual([
      'FlatMap',
      'Iterate',
      'Scan',
    ]);
  });

  test('the views that read their source by position', () => {
    expect(where((v) => v.reads === 'from-count')).toEqual([
      'Cycle',
      'DeleteAt',
      'Insert',
      'Most',
      'ReplaceAt',
      'Reverse',
      'RotateLeft',
      'RotateRight',
    ]);
    expect(where((v) => v.outOfOrder)).toEqual([
      'Reverse',
      'RotateLeft',
      'RotateRight',
    ]);
    expect(where((v) => v.reads === 'position')).toEqual([
      'Combinations',
      'Differences',
      'Drop',
      'Partition',
      'Permutations',
      'Rest',
      'Slice',
      'SlidingWindow',
      'Take',
    ]);
  });

  test('the views with an asynchronous walk', () => {
    // `givesAsyncWalk()` reads these as views of kind P.
    expect(where((v, h) => h.walkSteps && !v.callback)).toEqual([
      'Append',
      'Cycle',
      'Dedup',
      'Differences',
      'Drop',
      'Join',
      'ListJoin',
      'Most',
      'Partition',
      'Rest',
      'Reverse',
      'RotateLeft',
      'RotateRight',
      'Slice',
      'SlidingWindow',
      'Take',
      'Zip',
    ]);
    expect(where((v, h) => h.walkSteps && !v.refusesUnindexedSource)).toEqual([
      'Append',
      'Cycle',
      'Dedup',
      'Filter',
      'FlatMap',
      'Iterate',
      'Join',
      'ListJoin',
      'SlidingWindow',
      'Tabulate',
    ]);
  });

  test('the views that give a set, and their sources', () => {
    expect(where((v) => v.mergesInSet)).toEqual(['Append', 'Join', 'Map']);
    expect(where((v) => v.sources === 'first')).toEqual([
      'Append',
      'Filter',
      'Scan',
    ]);
    expect(where((v) => v.sources === 'after-callback')).toEqual(['Map']);
  });
});

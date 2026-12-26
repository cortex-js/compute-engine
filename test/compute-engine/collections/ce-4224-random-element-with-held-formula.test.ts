import { ComputeEngine } from '../../../src/compute-engine';
import {
  readUnitEntry,
  UnitEnvironment,
  WalkUnitWrites,
} from '../../../src/compute-engine/binding-unit';
import { peekElementMemo } from '../../../src/compute-engine/boxed-expression/collection-element-memo';
import {
  accumulateObjectDeps,
  beginObjectDeps,
  endObjectDeps,
  objectDepsValid,
  stampObjectDepsAtEnd,
  stampObjectDepsOutsideOperation,
} from '../../../src/compute-engine/boxed-expression/object-deps';
import type { Expression } from '../../../src/compute-engine/global-types';
import type { MathJsonExpression } from '../../../src/math-json/types';

const range: MathJsonExpression = ['Range', 1, 2];

/** `k ↦ body` over `1..2`. */
function mapOf(ce: ComputeEngine, body: MathJsonExpression): Expression {
  return ce.box(['Map', ['Function', body, 'k'], range]);
}

/** The elements of one read of `list`. */
function read(list: Expression): string[] {
  return [...list.each()].map((x) => JSON.stringify(x.json));
}

const integral = (integrand: MathJsonExpression): MathJsonExpression => [
  'Integrate',
  integrand,
  ['Limits', 'x', 0, 1],
];

/** The bodies of a callback that draws and holds a formula. */
const bodies: [name: string, body: MathJsonExpression][] = [
  // An integrand that is held with a raw name.
  ['∫x', ['Add', ['Random'], integral('x')]],
  // An integrand whose evaluation requires that `x` is a number.
  ['∫x^2', ['Add', ['Random'], integral(['Power', 'x', 2])]],
  ['∫sin(x)', ['Add', ['Random'], integral(['Sin', 'x'])]],
  ['∫kx', ['Add', ['Random'], integral(['Multiply', 'k', 'x'])]],
  [
    'the degree of a polynomial',
    ['Add', ['Random'], ['PolynomialDegree', ['Power', 'x', 'k'], 'x']],
  ],
  [
    'an integral in a local',
    [
      'Block',
      ['Declare', 's', 'unknown', integral('x')],
      ['Add', 's', ['Random']],
    ],
  ],
  [
    'a case of a match that draws',
    ['Match', 'k', ['MatchCase', 1, ['Random']], ['MatchCase', '_', 'k']],
  ],
  [
    'a case of a match with a local',
    [
      'Match',
      'k',
      [
        'MatchCase',
        '_',
        [
          'Block',
          ['Declare', 's', 'unknown', ['Random']],
          ['Assign', 's', ['Add', 's', 'k']],
          ['Add', 's', 's'],
        ],
      ],
    ],
  ],
];

describe('CE-4224: the reads of a list with random elements that hold a formula', () => {
  test('the witness of the issue', () => {
    const ce = new ComputeEngine();
    const list = ce.box([
      'Map',
      [
        'Function',
        ['Add', ['Random'], ['Integrate', 'x', ['Limits', 'x', 0, 1]]],
        'k',
      ],
      ['Range', 1, 2],
    ]);
    expect([...list.each()].join() === [...list.each()].join()).toBe(true);
  });

  test.each(bodies)('%s: two reads give one set of draws', (_name, body) => {
    const list = mapOf(new ComputeEngine(), body);
    const first = read(list);
    expect(first).toHaveLength(2);
    expect(read(list)).toEqual(first);
    expect(JSON.stringify(list.at(1)!.json)).toBe(first[0]);
    expect(JSON.stringify(list.at(2)!.json)).toBe(first[1]);
  });

  test.each(bodies)('%s: a first read by position', (_name, body) => {
    const list = mapOf(new ComputeEngine(), body);
    const second = JSON.stringify(list.at(2)!.json);
    expect(read(list)[1]).toBe(second);
  });

  test.each(bodies)('%s: the asynchronous route', async (_name, body) => {
    const list = mapOf(new ComputeEngine(), body);
    const sum = async () =>
      (await list.engine.function('Sum', [list]).evaluateAsync()).N().re;
    const first = await sum();
    expect(first).not.toBeNaN();
    expect(await sum()).toBe(first);
  });

  test('a reader that types names between two elements', () => {
    // The reader is a `Map` in the same operation: it requires that its own
    // names are numbers between two elements of the list.
    const ce = new ComputeEngine();
    const list = mapOf(ce, ['Add', ['Random'], integral(['Power', 'x', 2])]);
    const reader = ce.function('Map', [
      ce.box(['Function', ['Add', 'y', integral(['Sin', 'x'])], 'y']),
      list,
    ]);
    const total = () => ce.function('Sum', [reader]).N().re;
    const first = total();
    expect(first).not.toBeNaN();
    const elements = read(list);
    expect(total()).toBe(first);
    expect(read(list)).toEqual(elements);
  });

  test('a write to a variable of the held formula gives a new read', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 2);
    const list = mapOf(ce, [
      'Add',
      ['Random'],
      ['PolynomialDegree', ['Power', 'x', 'w'], 'x'],
    ]);
    const floors = () => [...list.each()].map((x) => Math.floor(x.N().re));
    expect(floors()).toEqual([2, 2]);
    ce.assign('w', 5);
    expect(floors()).toEqual([5, 5]);
  });

  test('a held formula that writes a variable is computed at each read', () => {
    const ce = new ComputeEngine();
    ce.assign('n', 0);
    ce.declare('bump', {
      signature: '(any) scope -> any',
      evaluate: ce.box([
        'Function',
        ['Block', ['Assign', 'n', ['Add', 'n', 1]], 'n'],
        'y',
      ]),
    });
    const n = () => ce.box('n').evaluate().re;
    for (const body of [
      ['bump', 'k'],
      ['Block', ['Assign', 'n', ['Add', 'n', 1]], 'n'],
    ] as MathJsonExpression[]) {
      const list = mapOf(ce, ['Match', 'k', ['MatchCase', '_', body]]);
      ce.assign('n', 0);
      read(list);
      expect(n()).toBe(2);
      read(list);
      expect(n()).toBe(4);
    }
  });
});

describe('CE-4437: a type that an earlier read wrote does not end a set of draws', () => {
  test('the witness of the issue', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'L',
      ce.box([
        'Map',
        [
          'Function',
          [
            'Add',
            ['Random'],
            ['Integrate', ['Power', 'x', 2], ['Limits', 'x', 0, 1]],
          ],
          'k',
        ],
        ['Range', 1, 2],
      ])
    );
    const e = ce.box(['List', ['At', 'L', 2], ['Sum', 'L']]);
    expect(e.N().toString() === e.N().toString()).toBe(true);
  });

  const values: [
    name: string,
    value: (e: Expression) => Promise<Expression>,
  ][] = [
    ['evaluate()', async (e) => e.evaluate()],
    ['N()', async (e) => e.N()],
    ['evaluateAsync()', (e) => e.evaluateAsync()],
  ];
  const views: [name: string, view: (n: number) => MathJsonExpression][] = [
    ['Map', (n) => ['Map', 'f', ['Range', 1, n]]],
    ['Tabulate', (n) => ['Tabulate', 'f', n]],
    [
      'Comprehension',
      (n) => ['Comprehension', ['f', 'k'], ['Element', 'k', ['Range', 1, n]]],
    ],
    [
      'Filter',
      (n) => [
        'Filter',
        ['Map', 'f', ['Range', 1, n]],
        ['Function', ['Greater', 'z', -5], 'z'],
      ],
    ],
  ];

  describe.each(views)('two lists of one function: %s', (_name, view) => {
    test.each(values)('%s', async (_route, value) => {
      const ce = new ComputeEngine();
      ce.assign(
        'f',
        ce.box([
          'Function',
          ['Add', ['Random'], integral(['Power', 'x', 2])],
          'k',
        ])
      );
      ce.assign('L', ce.box(view(2)));
      ce.assign('M', ce.box(view(3)));
      const read = async (names: string[]) => {
        const list = await value(
          ce.box(['List', ...names.map((x): MathJsonExpression => ['Sum', x])])
        );
        return [...list.each()].map((x) => x.toString());
      };
      const [l, m] = await read(['L', 'M']);
      expect(l).toMatch(/\d/);
      expect(await read(['L', 'M'])).toEqual([l, m]);
      expect(await read(['M'])).toEqual([m]);
      // The walk of `M` is now the first read of the evaluation.
      expect(await read(['M', 'L'])).toEqual([m, l]);
    });
  });

  test.each([
    ['an impure list keeps its elements', ['Random'], true],
    ['a pure list does not keep its elements', 'k', false],
  ] as [string, MathJsonExpression, boolean][])(
    '%s without the type that an earlier read wrote',
    (_name, term, kept) => {
      const ce = new ComputeEngine();
      ce.assign(
        'f',
        ce.box(['Function', ['Add', term, integral(['Power', 'x', 2])], 'k'])
      );
      const l = ce.box(['Map', 'f', range]);
      const m = ce.box(['Map', 'f', ['Range', 1, 3]]);
      ce.function('List', [
        ce.function('Sum', [l]),
        ce.function('Sum', [m]),
      ]).evaluate();
      expect(peekElementMemo(l)?.complete).toBe(true);
      expect(peekElementMemo(m)?.complete).toBe(kept ? true : undefined);
    }
  );

  test('a type that another part of the reader requires', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'f',
      ce.box(['Function', ['Add', ['Random'], ['D', ['Abs', 'x'], 'x']], 'k'])
    );
    ce.assign('L', ce.box(['Map', 'f', range]));
    ce.assign('M', ce.box(['Map', 'f', ['Range', 1, 3]]));
    const read = (ops: MathJsonExpression[]) =>
      [
        ...ce
          .box(['List', ...ops])
          .evaluate()
          .each(),
      ].map((x) => x.toString());
    const [l, m] = read([
      ['Sum', 'L'],
      ['Sum', 'M'],
    ]);
    expect(m).toMatch(/\d\.\d/);
    expect(
      read([
        ['Sum', 'M'],
        ['Add', 'x', 1],
      ])[0]
    ).toBe(m);
    expect(
      read([
        ['Factorial', 'x'],
        ['Sum', 'M'],
        ['Sum', 'L'],
      ]).slice(1)
    ).toEqual([m, l]);
  });

  test('a write to a variable that the elements read gives new draws', () => {
    const ce = new ComputeEngine();
    ce.assign('c', 0);
    ce.assign(
      'f',
      ce.box([
        'Function',
        ['Add', 'c', ['Random'], integral(['Power', 'x', 2])],
        'k',
      ])
    );
    ce.assign('L', ce.box(['Map', 'f', range]));
    ce.assign('M', ce.box(['Map', 'f', range]));
    const e = ce.box(['List', ['Sum', 'L'], ['Sum', 'M']]);
    const before = [...e.N().each()].map((x) => x.re);
    ce.assign('c', 10);
    const after = [...e.N().each()].map((x) => x.re);
    for (const i of [0, 1]) {
      expect(before[i]).toBeLessThan(3);
      expect(after[i]).toBeGreaterThan(20);
    }
  });
});

describe('CE-4224: the writes of a walk in the environment of its operation', () => {
  /** An environment of an operation with the reads of the name `x` in it. */
  function setup() {
    const ce = new ComputeEngine();
    const operation = UnitEnvironment.forOperation(undefined);
    let trial: UnitEnvironment | undefined;
    const context = {
      currentOperation: () => operation,
      trialEnvironment: () => trial,
    };
    const key = {};
    const read = () => readUnitEntry(context, undefined, key, 'x');
    /** Whether the record of `fn` is valid in an operation with no entry. */
    const validInNextOperation = (fn: () => void): boolean => {
      const walk = new WalkUnitWrites(context);
      beginObjectDeps(walk.owns);
      let deps: ReturnType<typeof endObjectDeps>;
      try {
        walk.step(fn);
      } finally {
        deps = endObjectDeps();
      }
      const current = context.currentOperation;
      context.currentOperation = () => UnitEnvironment.forOperation(undefined);
      try {
        return objectDepsValid(deps);
      } finally {
        context.currentOperation = current;
      }
    };
    return {
      context,
      operation,
      key,
      read,
      validInNextOperation,
      real: ce.type('real'),
      integer: ce.type('integer'),
      setTrial: (env: UnitEnvironment | undefined) => (trial = env),
    };
  }

  test('a read that finds a write of the walk is not a dependency', () => {
    const s = setup();
    expect(
      s.validInNextOperation(() => {
        s.operation.set(s.key, 'x', s.real);
        s.read();
      })
    ).toBe(true);
  });

  test('a read that finds an earlier write is a dependency', () => {
    const s = setup();
    s.operation.set(s.key, 'x', s.real);
    expect(s.validInNextOperation(() => s.read())).toBe(false);
  });

  test('the record of an impure collection is valid without an earlier write', () => {
    const s = setup();
    s.operation.set(s.key, 'x', s.real);
    beginObjectDeps();
    s.read();
    const deps = endObjectDeps();
    stampObjectDepsOutsideOperation(deps);
    const next = UnitEnvironment.forOperation(undefined);
    s.context.currentOperation = () => next;
    expect(objectDepsValid(deps)).toBe(true);
    // Another type that an operation writes changes nothing.
    next.set(s.key, 'x', s.integer);
    expect(objectDepsValid(deps)).toBe(true);
  });

  test('a type that the unit requires is a dependency of an impure collection', () => {
    const s = setup();
    const unit = new UnitEnvironment();
    const read = () => readUnitEntry(s.context, unit, s.key, 'x');
    const step = () => {
      beginObjectDeps();
      read();
      const deps = endObjectDeps();
      stampObjectDepsOutsideOperation(deps);
      return deps;
    };
    s.operation.set(s.key, 'x', s.real);
    const first = step();
    const next = UnitEnvironment.forOperation(undefined);
    s.context.currentOperation = () => next;
    expect(objectDepsValid(first)).toBe(true);
    unit.set(s.key, 'x', s.integer);
    expect(objectDepsValid(first)).toBe(false);
    // Two pieces that found two types of the unit: with no type written by the
    // operation, the union is not valid.
    const deps = accumulateObjectDeps(first, step());
    expect(objectDepsValid(deps)).toBe(false);
  });

  test('a type that the reader writes between two steps of an impure walk', () => {
    const s = setup();
    const walk = new WalkUnitWrites(s.context);
    const step = () => {
      beginObjectDeps(walk.owns);
      walk.step(s.read);
      const deps = endObjectDeps();
      stampObjectDepsAtEnd(deps, walk.owns);
      stampObjectDepsOutsideOperation(deps);
      return deps;
    };
    s.operation.set(s.key, 'x', s.real);
    const first = step();
    s.operation.set(s.key, 'x', s.integer);
    const deps = accumulateObjectDeps(first, step());
    const next = UnitEnvironment.forOperation(undefined);
    s.context.currentOperation = () => next;
    expect(objectDepsValid(deps)).toBe(true);
  });

  test('an entry that a rollback put back is not a write of the walk', () => {
    const s = setup();
    s.operation.set(s.key, 'x', s.real);
    expect(
      s.validInNextOperation(() => {
        s.operation.beginJournal();
        s.operation.set(s.key, 'x', s.integer);
        s.operation.set(s.key, 'x', s.real);
        s.operation.undoJournal();
        s.operation.endJournal();
        s.read();
      })
    ).toBe(false);
  });

  test('a second read that finds an earlier write is a dependency', () => {
    const s = setup();
    s.operation.set(s.key, 'x', s.real);
    expect(
      s.validInNextOperation(() => {
        s.operation.beginJournal();
        s.operation.set(s.key, 'x', s.integer);
        s.read();
        s.operation.undoJournal();
        s.operation.endJournal();
        s.read();
      })
    ).toBe(false);
  });

  test('a read in a trial of the walk is not a dependency', () => {
    const s = setup();
    expect(
      s.validInNextOperation(() => {
        s.operation.set(s.key, 'x', s.real);
        s.read();
        const trial = new UnitEnvironment();
        trial.set(s.key, 'x', s.integer);
        s.setTrial(trial);
        s.read();
        s.setTrial(undefined);
      })
    ).toBe(true);
  });

  test('a trial that the reader opens is not one of the walk', () => {
    const s = setup();
    const walk = new WalkUnitWrites(s.context);
    const trial = new UnitEnvironment();
    trial.set(s.key, 'x', s.integer);
    s.setTrial(trial);
    beginObjectDeps(walk.owns);
    walk.step(s.read);
    const deps = endObjectDeps();
    s.setTrial(undefined);
    expect(objectDepsValid(deps)).toBe(false);
  });

  test('a type that the reader writes between two steps is a dependency', () => {
    const s = setup();
    const walk = new WalkUnitWrites(s.context);
    const step = (fn: () => void) => {
      beginObjectDeps(walk.owns);
      walk.step(fn);
      return endObjectDeps();
    };
    const first = step(() => {
      s.operation.set(s.key, 'x', s.real);
      s.read();
    });
    expect(objectDepsValid(first)).toBe(true);
    s.operation.set(s.key, 'x', s.integer);
    const deps = accumulateObjectDeps(first, step(s.read));
    // The second step depends on the type of the reader.
    expect(objectDepsValid(deps)).toBe(true);
    s.operation.set(s.key, 'x', s.real);
    expect(objectDepsValid(deps)).toBe(false);
  });

  test.each([
    ['', false],
    [', after a write of the reader', true],
  ])('a read in a trial keeps an earlier dependency%s', (_name, written) => {
    const s = setup();
    s.operation.set(s.key, 'x', s.real);
    const walk = new WalkUnitWrites(s.context);
    const step = (fn: () => void) => {
      beginObjectDeps(walk.owns);
      walk.step(fn);
      const deps = endObjectDeps();
      stampObjectDepsAtEnd(deps, walk.owns);
      return deps;
    };
    const inTrial = () => {
      const trial = new UnitEnvironment();
      trial.set(s.key, 'x', s.integer);
      s.setTrial(trial);
      s.read();
      s.setTrial(undefined);
    };
    const first = step(s.read);
    if (written) s.operation.set(s.key, 'x', s.integer);
    const deps = accumulateObjectDeps(first, step(inTrial));
    expect(objectDepsValid(deps)).toBe(!written);
    s.operation.set(s.key, 'x', s.integer);
    expect(objectDepsValid(deps)).toBe(false);
  });
});

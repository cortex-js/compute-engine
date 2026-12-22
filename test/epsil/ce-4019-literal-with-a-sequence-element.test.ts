import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

//
// CE-4019, CE-4021: a list literal can have an element that evaluates to a
// `Sequence`: `[g(u)]` with `g` a function that returns `tail(e)`, or the
// spread `[...tail(u)]`. The value of the literal has one element for each
// operand of the sequence. A lazy operator (`map`, `filter`, `sum`) read the
// literal as written, with the call as one element, so `map(w => w * 2,
// [g(u)])` gave the product of the operands of `u`. The literal is evaluated
// once before it is read now.
//

const PRELUDE = `let u = x^2 + sin(y) + 3
function ops(e) { tail(e) }
`;

function printed(source: string): string[] {
  const ce = new ComputeEngine();
  const lines: string[] = [];
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  executeEpsil(ce, PRELUDE + source);
  return lines;
}

describe('CE-4019: A LIST LITERAL WITH A CALL THAT GIVES A SEQUENCE', () => {
  test('the witness', () => {
    expect(
      printed(`print(map(w => w * 2, [ops(u)]))
print([ops(u)], length([ops(u)]))
print(sum([ops(u)]))
print(filter([ops(u)], w => true))`)
    ).toEqual([
      '[2x^2,2sin(y),6]',
      '[x^2,sin(y),3] 3',
      'x^2 + sin(y) + 3',
      '[x^2,sin(y),3]',
    ]);
  });

  test('other readers, and views over the literal', () => {
    expect(
      printed(`print(reduce([ops(u)], (a, b) => a + b, 0))
print(map(w => w * 2, [1, ops(u), 4]))
print(map(w => w * 2, reverse([ops(u)])))
print(map(w => w * 2, take([ops(u)], 2)))
print(sum(map(w => w * 2, [ops(u)])))
let m = map(w => w * 2, [ops(u)])
print(m[1], m[-1], length(m))`)
    ).toEqual([
      'x^2 + sin(y) + 3',
      '[2,2x^2,2sin(y),6,8]',
      '[6,2sin(y),2x^2]',
      '[2x^2,2sin(y)]',
      '2x^2 + 2sin(y) + 6',
      '2x^2 6 3',
    ]);
  });

  test('a conditional or a variable that gives the sequence', () => {
    expect(
      printed(`print(map(w => w * 2, [if x === x { tail(u) } else { 0 }]))
let s = tail(u)
print(map(w => w * 2, [s]))
let h = (e) => sum(map(w => 2 * w, [ops(e)]))
print(h(p + q + r))`)
    ).toEqual(['[2x^2,2sin(y),6]', '[2x^2,2sin(y),6]', '2p + 2q + 2r']);
  });

  test('the elements with an effect run once', () => {
    expect(
      printed(`function noisy(n) { print("run"); tail(n) }
print(map(w => w * 2, [noisy(u)]))
print(sum([noisy(u)]))`)
    ).toEqual(['run', '[2x^2,2sin(y),6]', 'run', 'x^2 + sin(y) + 3']);
  });

  test('an infinite element stays one lazy element', () => {
    expect(
      printed(`function from(n) { n..oo }
print(map(w => first(w), [from(1), from(3)]))
print(map(w => first(w), [from(1), [ops(u)]]))`)
    ).toEqual(['[1,3]', '[1,x^2]']);
  });

  test('an element that fails is one failed cell of the result', () => {
    const ce = new ComputeEngine();
    ce.declare('g', {
      signature: '(number) -> collection',
      evaluate: ([n]) =>
        n.re > 0
          ? ce._fn(
              'Sequence',
              [4, 7].map((x) => ce.number(x))
            )
          : ce.error('no'),
    });
    const value = ce
      .box([
        'Map',
        ['Function', ['Multiply', 'w', 2], 'w'],
        ['List', ['g', 1], ['g', 0], 5],
      ])
      .evaluate({ materialization: true });
    expect(value.count).toBe(4);
    expect([...value.each()].map((x) => x.isValid)).toEqual([
      true,
      true,
      false,
      true,
    ]);
    expect([...value.each()].filter((x) => x.isValid).map((x) => x.re)).toEqual(
      [8, 14, 10]
    );
  });

  test('a call whose type says nothing is evaluated once, before the read', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('ext', {
      signature: '(number) -> any',
      evaluate: ([x]) => {
        calls += 1;
        return x;
      },
    });
    const list = ['List', ...[1, 2, 3, 4, 5].map((i) => ['ext', i])];
    const map = ['Map', ['Function', ['Add', 'w', 1], 'w'], list];
    expect(ce.box(['First', map] as any).evaluate().json).toBe(2);
    expect(calls).toBe(5);

    ce.assign('u', ce.box(['f', 4, 2, 7]));
    ce.declare('ops', {
      signature: '(any) -> any',
      evaluate: ([x]) => ce.box(['Tail', x]).evaluate(),
    });
    const spliced = [
      'Map',
      ['Function', ['Add', 'w', 1], 'w'],
      ['List', ['ops', 'u']],
    ];
    expect(
      ce.box(spliced as any).evaluate({ materialization: true }).json
    ).toEqual(['List', 5, 3, 8]);
  });

  test('a call whose type is precise is still read on demand', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('ext', {
      signature: '(number) -> number',
      evaluate: ([x]) => {
        calls += 1;
        return x;
      },
    });
    const list = ['List', ...[1, 2, 3, 4, 5].map((i) => ['ext', i])];
    const map = ['Map', ['Function', ['Add', 'w', 1], 'w'], list];
    expect(ce.box(['First', map] as any).evaluate().json).toBe(2);
    expect(calls).toBe(1);
  });

  test('two calls whose type says nothing are the bounds of an index', () => {
    const lines = printed(`let fs = [(t) => t + 0]
print(sum(k, k in [fs[1](1), fs[1](5)]))
print(sum(k, k in [1, 5]))
let v = f(1, 5)
let gs = [ops]
print(sum(k, k in [gs[1](v)]))`);
    expect(lines).toEqual(['15', '15', '6']);
  });

  test('a function read from a list or a record (CE-4023)', () => {
    const run = (call: string) => {
      const lines: string[] = [];
      const ce = new ComputeEngine();
      ce.effects = {
        console: {
          log: (line) => void lines.push(line),
          readLine: () => undefined,
        },
      };
      const { diagnostics } = executeEpsil(
        ce,
        `let u = x^2 + sin(y) + 3
function ops(e) { tail(e) }
let fs = [ops]
let r = {f: ops}
print(map(w => w * 2, [${call}]))
print(count(filter([${call}], w => true)))`
      );
      return { lines, errors: diagnostics.length };
    };
    const expected = run('ops(u)');
    expect(expected).toEqual({ lines: ['[2x^2,2sin(y),6]', '3'], errors: 0 });
    expect(run('fs[1](u)')).toEqual(expected);
    expect(run('r.f(u)')).toEqual(expected);
  });

  test('the MathJSON route, synchronous and asynchronous', async () => {
    const ce = new ComputeEngine();
    ce.assign('u', ce.box(['f', 4, 2, 2, 7]));
    ce.assign('g', ce.box(['Function', ['Tail', 'e'], 'e']));
    const literal = ['List', ['g', 'u']];
    const double = ['Function', ['Multiply', 'w', 2], 'w'];
    for (const [expr, expected] of [
      [
        ['Map', double, literal],
        ['List', 8, 4, 4, 14],
      ],
      [
        ['Map', double, ['Set', ['g', 'u']]],
        ['Set', 4, 8, 14],
      ],
      [
        ['Take', ['Map', double, literal], 3],
        ['List', 8, 4, 4],
      ],
      [['Sum', literal], 15],
      [['Sum', 'k', ['Element', 'k', literal]], 15],
      [['ForAll', ['Element', 'k', literal], ['Greater', 'k', 0]], 'True'],
      [
        ['Join', literal, ['List', 1]],
        ['List', 4, 2, 2, 7, 1],
      ],
    ] as any[]) {
      const options = { materialization: true };
      expect(ce.box(expr).evaluate(options).json).toEqual(expected);
      expect((await ce.box(expr).evaluateAsync(options)).json).toEqual(
        expected
      );
    }
  });
});

describe('CE-4019: READS THAT DO NOT EVALUATE THE LITERAL', () => {
  test('the static type of an element is not a type that its value refutes', () => {
    const ce = new ComputeEngine();
    ce.assign('u', ce.box(['f', 4, 2, 2, 7]));
    const at = ce.box(['At', ['List', ['Tail', 'u']], 2]);
    expect(at.type.toString()).toBe('unknown');
    expect(at.evaluate().json).toBe(2);
  });

  test('a read by position before, in and after a `Tail`', () => {
    const ce = new ComputeEngine();
    ce.assign('u', ce.box(['f', 4, 2, 7]));
    const list = ce.box(['List', 0, ['Tail', 'u'], 5]);
    const read = [1, 2, 3, 4, 5, -1, 6].map((i) => list.at(i)?.json);
    expect(read).toEqual([0, 4, 2, 7, 5, 5, undefined]);
  });

  test('a set with an `Element` proposition is not always a comprehension', () => {
    const ce = new ComputeEngine();
    ce.assign('u', ce.box(['f', 4, 2, 7]));
    const set = ce.box(['Set', ['Tail', 'u'], ['Element', 'k', 'Integers']]);
    expect(set.count).toBe(4);
    ce.assign('g', ce.box(['Function', ['Tail', 'e'], 'e']));
    const mapped = ce.box([
      'Map',
      ['Function', 'w', 'w'],
      ['Set', ['g', 'u'], ['Element', 'k', 'Integers']],
    ]);
    expect(mapped.evaluate().count).toBe(4);
  });

  test('an index over calls that stay unevaluated or are impure', () => {
    const ce = new ComputeEngine();
    ce.declare('h', '(number) -> collection');
    ce.declare('lst', {
      signature: '(number) -> collection',
      evaluate: ([n]) => ce.box(['List', n, 5]),
    });
    const calls = ['List', ['h', 1], ['h', 2]];
    expect(
      ce
        .box([
          'Exists',
          ['Element', 'k', calls],
          ['Equal', 'k', ['h', 1]],
        ] as any)
        .evaluate().json
    ).toBe('True');
    const impure = ['List', ['lst', ['Random']], ['lst', 2]];
    expect(
      ce
        .box(['Sum', ['Length', 'k'], ['Element', 'k', impure]] as any)
        .evaluate().json
    ).toBe(4);
  });
});

describe('CE-4021: A LIST LITERAL THAT SPREADS A SEQUENCE', () => {
  test('the witness', () => {
    expect(
      printed(`print([...tail(u)], length([...tail(u)]))
print(map(w => w * 2, [...tail(u)]))
let l = [...tail(u)]
print(length(l), map(w => w * 2, l))`)
    ).toEqual(['[x^2,sin(y),3] 3', '[2x^2,2sin(y),6]', '3 [2x^2,2sin(y),6]']);
  });

  test('a spread of a call, beside other elements', () => {
    expect(
      printed(`print([...ops(u)], map(w => w * 2, [...ops(u)]))
print([0, ...tail(u), 9])
let v = [1, 2, 3]
print([...v], length([...v, 4]))`)
    ).toEqual([
      '[x^2,sin(y),3] [2x^2,2sin(y),6]',
      '[0,x^2,sin(y),3,9]',
      '[1,2,3] 4',
    ]);
  });

  test('beside an infinite spread, the lazy view keeps each operand', () => {
    const ce = new ComputeEngine();
    ce.assign('t', ce.box(['f', ['List', 1, 2], 3]));
    const literal = [
      'List',
      ['Spread', ['Tail', 't']],
      ['Spread', ['Range', 1, 'PositiveInfinity']],
    ];
    const options = { materialization: true };
    const first4 = ['List', ['List', 1, 2], 3, 1, 2];
    expect(ce.box(['Take', literal, 4] as any).evaluate(options).json).toEqual(
      first4
    );
    expect(
      ce
        .box(['Take', ['Map', ['Function', 'w', 'w'], literal], 4] as any)
        .evaluate(options).json
    ).toEqual(first4);
  });

  test('a view over a literal with a failed cell is read cell by cell', async () => {
    const ce = new ComputeEngine();
    ce.declare('bad', {
      signature: '(number) -> collection',
      evaluate: () => ce.error('no'),
    });
    const literal = ['List', 4, 2, 7, ['bad', 1]];
    const double = ['Function', ['Multiply', 'w', 2], 'w'];
    const large = ['Function', ['Greater', 'w', 2], 'w'];
    const failed = ['Error', "'no'"];
    const cases: [unknown, unknown][] = [
      [
        ['Map', double, literal],
        ['List', 8, 4, 14, failed],
      ],
      [
        ['Map', double, ['Reverse', literal]],
        ['List', failed, 14, 4, 8],
      ],
      [
        ['Filter', ['Reverse', literal], large],
        ['List', failed, 7, 4],
      ],
      [
        ['Dedup', ['Rest', literal]],
        ['List', 2, 7, failed],
      ],
      [['Sum', ['Map', double, ['Take', literal, 3]]], 26],
      [
        ['Rest', ['Rest', literal]],
        ['List', 7, failed],
      ],
      [
        ['Rest', ['Rest', ['List', 1, 3, 3, 3, failed]]],
        ['List', 3, 3, failed],
      ],
      [
        ['Map', double, ['Map', double, ['Set', 1, 2, failed]]],
        ['Set', 4, 8, failed],
      ],
    ];
    const options = { materialization: true };
    for (const [input, expected] of cases) {
      const expr = ce.box(input as any);
      expect(expr.evaluate(options).json).toEqual(expected);
      expect((await expr.evaluateAsync(options)).json).toEqual(expected);
    }
  });

  test('CE-4029: a view of a literal with a sequence and a failed cell', () => {
    const run = (source: string): string[] => {
      const ce = new ComputeEngine();
      ce.declare('bad', {
        signature: '(number) -> collection',
        evaluate: () => ce.error('no'),
      });
      const lines: string[] = [];
      ce.effects = {
        console: {
          log: (line) => void lines.push(line),
          readLine: () => undefined,
        },
      };
      executeEpsil(
        ce,
        `let u = x^2 + sin(z) + 3
function ops(e) { tail(e) }
${source}`
      );
      return lines;
    };
    // The witness of the issue, as written.
    expect(run('print(map(w => w * 2, reverse([ops(u), bad(1)])))')).toEqual([
      '[Error("no"),6,2sin(z),2x^2]',
    ]);
    expect(
      run(`print(map(w => w * 2, rest([ops(u), bad(1)])))
print(map(w => w * 2, take([bad(1), ops(u)], 3)))
print(filter(reverse([ops(u), bad(1)]), w => true))
print(map(w => w * 2, map(w => w + 1, [ops(u), bad(1)])))`)
    ).toEqual([
      '[2sin(z),6,Error("no")]',
      '[Error("no"),2x^2,2sin(z)]',
      '[Error("no"),3,sin(z),x^2]',
      '[2(x^2 + 1),2(sin(z) + 1),8,Error("no")]',
    ]);
  });

  test('CE-4029: `Dedup` over such a view keeps the failed cell', async () => {
    const failed = ['Error', "'no'"];
    const double = ['Function', ['Multiply', 'w', 2], 'w'];
    for (const pure of [true, false]) {
      const ce = new ComputeEngine();
      let runs = 0;
      ce.declare('several', {
        signature: '(number) -> collection',
        pure,
        evaluate: () => {
          runs += 1;
          return ce.function('Sequence', [4, 2, 2, 7]);
        },
      });
      ce.declare('bad', {
        signature: '(number) -> collection',
        evaluate: () => ce.error('no'),
      });
      const view = ['Reverse', ['List', ['several', 1], ['bad', 1]]];
      const options = { materialization: true };
      for (const [input, expected] of [
        [
          ['Dedup', view],
          ['List', failed, 7, 2, 4],
        ],
        [
          ['Map', double, ['Dedup', view]],
          ['List', failed, 14, 4, 8],
        ],
        [
          ['Dedup', ['Dedup', view]],
          ['List', failed, 7, 2, 4],
        ],
        [
          ['Dedup', ['Cycle', (view as any)[1]]],
          ['List', 4, 2, 7, failed, 4, 'ContinuationPlaceholder'],
        ],
        // These views compute their elements, so a failed cell is compared.
        [['Dedup', ['Map', double, (view as any)[1]]], failed],
        [['Dedup', ['Filter', view, ['Function', 'True', 'w']]], failed],
      ]) {
        runs = 0;
        expect(ce.box(input as any).evaluate(options).json).toEqual(expected);
        if (!pure) expect(runs).toBe(1);
        expect(
          (await ce.box(input as any).evaluateAsync(options)).json
        ).toEqual(expected);
      }
      // The value does not change when it is evaluated again.
      const value = ce.box(['Dedup', view] as any).evaluate();
      expect(value.evaluate().json).toEqual(['List', failed, 7, 2, 4]);
      // A list is not a view: its failed cell is compared.
      expect(ce.box(['Dedup', view[1]] as any).evaluate().json).toEqual(failed);
    }
  });

  test('CE-4029: `Dedup` over such a view under a numeric request', async () => {
    const ce = new ComputeEngine();
    ce.declare('roots', {
      signature: '(number) -> collection',
      evaluate: () =>
        ce.function('Sequence', [
          // `1/2` and `0.5` are the same number under a numeric request.
          ['Rational', 1, 2],
          0.5,
          ['Sqrt', 2],
          ['Sqrt', 3],
        ]),
    });
    ce.declare('bad', {
      signature: '(number) -> collection',
      evaluate: () => ce.error('no'),
    });
    const expr = ce.box([
      'Dedup',
      ['Reverse', ['List', ['roots', 1], ['bad', 1]]],
    ]);
    for (const materialization of [false, true]) {
      const options = { numericApproximation: true, materialization };
      for (const value of [
        expr.evaluate(options),
        await expr.evaluateAsync(options),
      ]) {
        const [first, ...rest] = [...value.each()];
        expect(first.isValid).toBe(false);
        // Each element is a number, not `Sqrt(3)`.
        expect(rest.some((x) => Array.isArray(x.json))).toBe(false);
        expect(rest.map((x) => x.re)).toEqual([
          expect.closeTo(Math.sqrt(3)),
          expect.closeTo(Math.sqrt(2)),
          0.5,
        ]);
      }
    }
    // The same comparison over an infinite source.
    const endless = ce.box([
      'Dedup',
      ['Cycle', ['List', ['roots', 1], ['bad', 1]]],
    ]);
    for (const materialization of [false, true]) {
      const options = { numericApproximation: true, materialization };
      for (const value of [
        endless.evaluate(options),
        await endless.evaluateAsync(options),
      ]) {
        expect(value.at(1)?.re).toBe(0.5);
        expect(value.at(2)?.re).toBeCloseTo(Math.sqrt(2));
        expect(value.at(3)?.re).toBeCloseTo(Math.sqrt(3));
      }
    }
  });

  test('CE-4029: a source with an effect gives exact elements, and has a size bound', () => {
    const ce = new ComputeEngine();
    ce.declare('roots', {
      signature: '(number) -> collection',
      pure: false,
      evaluate: () =>
        ce.function('Sequence', [
          ['Sqrt', 3],
          ['Sqrt', 6],
        ]),
    });
    ce.declare('bad', {
      signature: '(number) -> collection',
      evaluate: () => ce.error('no'),
    });
    const failed = ['Error', "'no'"];
    const literal = ['List', ['roots', 1], ['bad', 1]];
    const square = ['Function', ['Floor', ['Multiply', 'w', 'w']], 'w'];
    const value = ce
      .box(['Map', square, ['Reverse', literal]] as any)
      .evaluate({ numericApproximation: true, materialization: true });
    const elements = [...value.each()];
    expect(elements[0].isValid).toBe(false);
    expect(elements.slice(1).map((x) => x.re)).toEqual([6, 3]);
    // The elements of the long view are not all listed.
    expect(
      ce.box(['Dedup', ['Join', literal, ['Range', 1, 1e9]]] as any).evaluate()
        .json
    ).toEqual(failed);
  });

  test('CE-4029: a long or infinite view stays lazy', () => {
    const ce = new ComputeEngine();
    ce.declare('several', {
      signature: '(number) -> collection',
      evaluate: () => ce.function('Sequence', [4, 2]),
    });
    ce.declare('bad', {
      signature: '(number) -> collection',
      evaluate: () => ce.error('no'),
    });
    const failed = ['Error', "'no'"];
    const literal = ['List', ['several', 1], ['bad', 1]];
    const double = ['Function', ['Multiply', 'w', 2], 'w'];
    const long = ['Join', literal, ['Range', 1, 1e9]];
    const first = (x: unknown, n: number) => {
      const value = ce.box(x as any).evaluate();
      return Array.from({ length: n }, (_, i) => value.at(i + 1)?.json);
    };
    expect(first(['Map', double, long], 5)).toEqual([8, 4, failed, 2, 4]);
    expect(
      first(['Dedup', ['Rest', ['Take', ['Cycle', literal], 1e9]]], 4)
    ).toEqual([2, failed, 4, 2]);
    expect(first(['Map', double, ['Cycle', literal]], 5)).toEqual([
      8,
      4,
      failed,
      8,
      4,
    ]);
  });

  test('a view over a literal with an error has the type of a list', () => {
    const ce = new ComputeEngine();
    const failed = ['Error', "'no'"];
    const reversed = ['Reverse', ['List', 1, 2, failed]];
    // `Reverse` keeps the type of a list. It was typed `string`.
    expect(ce.box(reversed as any).type.matches('list')).toBe(true);
    const double = ['Function', ['Multiply', 'w', 2], 'w'];
    expect(
      ce.box(['Map', double, reversed] as any).evaluate({
        materialization: true,
      }).json
    ).toEqual(['List', failed, 4, 2]);
  });

  test('an element with an effect runs once beside a failed cell', () => {
    const ce = new ComputeEngine();
    let runs = 0;
    ce.declare('e', {
      signature: '(number) -> collection',
      pure: false,
      evaluate: ([k]) => {
        runs += 1;
        return ce.box(['List', k]);
      },
    });
    ce.declare('bad', {
      signature: '(number) -> collection',
      evaluate: () => ce.error('no'),
    });
    const literal = ['List', ['e', 1], ['e', 2], ['bad', 1]];
    const length = ['Function', ['Length', 'w'], 'w'];
    const value = ce
      .box(['Map', length, ['Reverse', literal]] as any)
      .evaluate({ materialization: true });
    expect(value.json).toEqual(['List', ['Error', "'no'"], 1, 1]);
    expect(runs).toBe(2);

    runs = 0;
    const everything = ['Function', 'True', 'w'];
    const set = ['Filter', ['Set', ['e', 1], ['bad', 1]], everything];
    expect(
      ce.box(['Map', length, set] as any).evaluate({ materialization: true })
        .json
    ).toEqual(['Set', 1, ['Error', "'no'"]]);
    expect(runs).toBe(1);

    runs = 0;
    const spread = [
      'List',
      ['Spread', literal],
      ['Spread', ['Range', 1, 'PositiveInfinity']],
    ];
    const same = ['Function', 'w', 'w'];
    expect(
      ce
        .box(['Take', ['Map', same, spread], 5] as any)
        .evaluate({ materialization: true }).json
    ).toEqual(['List', ['List', 1], ['List', 2], ['Error', "'no'"], 1, 2]);
    expect(runs).toBe(2);
  });

  test('a spread that fails gives its own error under a lazy operator', () => {
    const ce = new ComputeEngine();
    ce.declare('bad', {
      signature: '(number) -> collection',
      evaluate: () => ce.error('no'),
    });
    const value = ce
      .box(['Map', ['Function', 'w', 'w'], ['List', ['Spread', ['bad', 1]], 1]])
      .evaluate();
    expect(value.operator).toBe('Error');
    expect(JSON.stringify(value.json)).toContain('no');
    expect(JSON.stringify(value.json)).not.toContain('incompatible-type');
  });

  test('an operand that is a list is one element', () => {
    const ce = new ComputeEngine();
    ce.assign('t', ce.box(['f', ['List', 1, 2], 3]));
    const spread = ce.box(['List', ['Spread', ['Tail', 't']]]);
    expect(spread.evaluate().json).toEqual(['List', ['List', 1, 2], 3]);
  });
});

import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();
const evalStr = (e: any) => ce.box(e).evaluate().toString();

describe('Free names in a wildcard match (CE-5257)', () => {
  test.each([
    ['sin(t)', 'map(t => t + _x, [1])', '[t + 1]'],
    ['sin(t)', 'map(s => s + _x, [1])', '[t + 1]'],
    ['sin(t)', '(t => t + _x)(1)', 't + 1'],
    ['1 + sin(t)', '(t => t + _x)(1)', 't + 2'],
    ['sin(t)', 'D(_x^2, _x)', '2t'],
  ])('%s with %s', (target, rhs, expected) => {
    const source = `replaceAll(${target}, Rule(sin(_x), ${rhs}))`;
    expect(executeEpsil(new ComputeEngine(), source).value?.toString()).toBe(
      expected
    );
  });

  test('structural rules can still introduce a binder', () => {
    const result = ce.box(['Sin', 't']).replace([
      {
        match: ['Sin', '_x'],
        replace: ['Map', ['Function', ['Add', 't', '_x'], 't'], ['List', 1]],
      },
    ]);
    expect(result?.evaluate().toString()).toBe('[2]');
  });
});

describe('ReplaceAll with a compound left side', () => {
  test('a compound part inside a list', () => {
    expect(
      evalStr([
        'ReplaceAll',
        ['List', 'x', ['Power', 'x', 2]],
        ['Rule', ['Power', 'x', 2], 'y'],
      ])
    ).toBe('[x,y]');
  });

  test('a compound part at depth', () => {
    expect(
      evalStr(['ReplaceAll', ['f', ['g', 'x']], ['Rule', ['g', 'x'], 'y']])
    ).toBe('f(y)');
    expect(
      evalStr([
        'ReplaceAll',
        ['f', ['h', ['g', 'x']]],
        ['Rule', ['g', 'x'], 'y'],
      ])
    ).toBe('f(h(y))');
  });

  test('a call in a sum', () => {
    expect(
      evalStr([
        'ReplaceAll',
        ['Add', ['Sin', 'x'], 1],
        ['Rule', ['Sin', 'x'], 'y'],
      ])
    ).toBe('y + 1');
  });

  test('wildcards capture in the replacement', () => {
    expect(
      evalStr([
        'ReplaceAll',
        ['List', ['g', 'a'], ['h', ['g', 'b']]],
        ['Rule', ['g', '_a'], ['k', '_a']],
      ])
    ).toBe('[k(a),h(k(b))]');
  });

  test('the outer match wins and its replacement is not searched', () => {
    const rules = ['List', ['Rule', ['f', '_'], 1], ['Rule', ['g', 'x'], 2]];
    expect(evalStr(['ReplaceAll', ['f', ['g', 'x']], rules])).toBe('1');
  });

  test('a replacement is not matched again', () => {
    const rule = ['Rule', ['g', '_a'], ['g', ['g', '_a']]];
    expect(evalStr(['ReplaceAll', ['g', 'a'], rule])).toBe('g(g(a))');
    expect(
      evalStr(['ReplaceAll', ['List', ['g', 'a'], ['h', ['g', 'b']]], rule])
    ).toBe('[g(g(a)),h(g(g(b)))]');
  });

  test('one rule does not see the output of another', () => {
    const rules = [
      'List',
      ['Rule', ['g', '_a'], ['k', '_a']],
      ['Rule', ['k', '_a'], ['g', '_a']],
    ];
    expect(
      evalStr(['ReplaceAll', ['List', ['g', 'a'], ['k', 'b']], rules])
    ).toBe('[k(a),g(b)]');
    // `f(2)` only exists after `g(x) -> 2`; the top-down pass never sees it.
    expect(
      evalStr([
        'ReplaceAll',
        ['f', ['g', 'x']],
        ['List', ['Rule', ['g', 'x'], 2], ['Rule', ['f', 2], 3]],
      ])
    ).toBe('f(2)');
  });

  test('rules as extra arguments and as a List agree', () => {
    const target = ['List', ['g', 'a'], ['k', 'b']];
    const r1 = ['Rule', ['g', '_a'], ['k', '_a']];
    const r2 = ['Rule', ['k', '_a'], ['g', '_a']];
    expect(evalStr(['ReplaceAll', target, r1, r2])).toBe(
      evalStr(['ReplaceAll', target, ['List', r1, r2]])
    );
  });

  test('a symbol rule is unchanged', () => {
    expect(
      evalStr([
        'ReplaceAll',
        ['List', 'x', ['Power', 'x', 2]],
        ['Rule', 'x', 3],
      ])
    ).toBe('[3,9]');
  });

  test('a binder is not disturbed', () => {
    expect(
      evalStr([
        'ReplaceAll',
        [
          'Add',
          ['Sin', 'x'],
          ['Sum', ['Power', 'i', 2], ['Triple', 'i', 1, 3]],
        ],
        ['Rule', ['Sin', 'x'], 'y'],
      ])
    ).toBe('y + 14');
  });

  test('a rule for a name and a rule for a part are applied in one pass', () => {
    const target = ['Add', 'x', ['Power', 'x', 2]];
    const r1 = ['Rule', 'x', 2];
    const r2 = ['Rule', ['Power', 'x', 2], 'y'];
    expect(evalStr(['ReplaceAll', target, ['List', r1, r2]])).toBe('y + 2');
    expect(evalStr(['ReplaceAll', target, ['List', r2, r1]])).toBe('y + 2');
  });

  test('a rule for a name does not see the replacement of a part', () => {
    expect(
      evalStr([
        'ReplaceAll',
        ['Add', 'x', ['Power', 'x', 2]],
        ['List', ['Rule', 'x', 2], ['Rule', ['Power', 'x', 2], 'x']],
      ])
    ).toBe('x + 2');
    expect(
      evalStr([
        'ReplaceAll',
        ['f', 'x', ['g', 'x']],
        ['List', ['Rule', 'x', 'a'], ['Rule', ['g', '_u'], ['h', '_u']]],
      ])
    ).toBe('f(a, h(x))');
  });

  test('the first rule for a name wins', () => {
    expect(
      evalStr([
        'ReplaceAll',
        ['Add', 'x', ['Sin', 'x']],
        ['List', ['Rule', 'x', 1], ['Rule', 'x', 2], ['Rule', ['Sin', 'x'], 0]],
      ])
    ).toBe('1');
  });

  test('a rule for a name keeps the index of a binder', () => {
    // `x` in the sum is its index: the rule for `x` does not replace it.
    expect(
      evalStr([
        'ReplaceAll',
        [
          'Add',
          'x',
          ['Sin', 'x'],
          ['Sum', ['Power', 'x', 2], ['Limits', 'x', 1, 3]],
        ],
        ['List', ['Rule', 'x', 2], ['Rule', ['Sin', 'x'], 'y']],
      ])
    ).toBe('y + 16');
    // A pattern rule replaces a part in the body of the sum.
    expect(
      evalStr([
        'ReplaceAll',
        [
          'Add',
          'k',
          ['Sum', ['Multiply', ['Sin', 'x'], 'x'], ['Limits', 'x', 1, 3]],
        ],
        ['List', ['Rule', 'k', 2], ['Rule', ['Sin', '_a'], 1]],
      ])
    ).toBe('8');
    // A sum over one point keeps its index.
    expect(
      evalStr([
        'ReplaceAll',
        ['Sum', ['Sin', 'x'], ['Limits', 'x', 1, 1]],
        ['List', ['Rule', 'k', 2], ['Rule', ['Sin', '_a'], ['Power', '_a', 2]]],
      ])
    ).toBe('1');
  });

  test('a binder with a match inside that binds a name of a rule stays unevaluated', () => {
    const unevaluated = (target: any, rules: any) =>
      ce.box(['ReplaceAll', target, rules]).evaluate().operator;
    // `k → x` under the sum over `x` would need a rename of the index.
    expect(
      unevaluated(
        ['Sum', ['Multiply', 'k', ['Sin', 'x']], ['Limits', 'x', 1, 3]],
        [
          'List',
          ['Rule', 'k', 'x'],
          ['Rule', ['Sin', '_a'], ['Power', '_a', 2]],
        ]
      )
    ).toBe('ReplaceAll');
    // A rule for the index of the sum.
    expect(
      unevaluated(
        ['Sum', ['Multiply', 'x', ['Sin', 'x']], ['Limits', 'x', 1, 3]],
        ['List', ['Rule', 'x', 2], ['Rule', ['Sin', '_a'], 1]]
      )
    ).toBe('ReplaceAll');
    // A set builder binds `x`, and no scope lists it.
    expect(
      unevaluated(
        ['Set', ['Power', 'x', 2], ['Element', 'x', ['Range', 1, 'x']]],
        ['List', ['Rule', 'x', 3], ['Rule', ['Power', '_a', 2], ['Sin', '_a']]]
      )
    ).toBe('ReplaceAll');
    // A held sum has no scope.
    expect(
      unevaluated(
        [
          'Hold',
          ['Sum', ['Multiply', 'x', ['Sin', 'x']], ['Limits', 'x', 1, 3]],
        ],
        ['List', ['Rule', 'x', 2], ['Rule', ['Sin', '_a'], 1]]
      )
    ).toBe('ReplaceAll');
  });

  test('a rule for a name that is a property of an object', () => {
    for (const name of ['constructor', '__proto__'])
      expect(
        evalStr([
          'ReplaceAll',
          ['Add', name, ['Sin', 'x']],
          ['List', ['Rule', name, 2], ['Rule', ['Sin', 'x'], 1]],
        ])
      ).toBe('3');
  });

  test('the first rule for a name wins with no pattern rule', () => {
    expect(
      evalStr([
        'ReplaceAll',
        ['Add', 'x', 1],
        ['List', ['Rule', 'x', 1], ['Rule', 'x', 2]],
      ])
    ).toBe('2');
  });

  test('N() agrees with evaluate()', () => {
    const e = ce.box([
      'ReplaceAll',
      ['Add', ['Sin', 'x'], 1],
      ['Rule', ['Sin', 'x'], 2],
    ]);
    expect(e.N().toString()).toBe(e.evaluate().toString());
    expect(e.N().re).toBe(3);
  });
});

describe('ReplaceAll in a block with a local variable', () => {
  const block = (...body: any[]) => [
    'Block',
    ['Declare', 'a', 'integer'],
    ...body,
  ];

  test('a pattern rule keeps the value of the local', () => {
    const target = ce.box(
      block(['Assign', 'a', 5], ['Add', 'a', ['Sin', 'b']])
    );
    const rule = ce.box(['Rule', ['Sin', '_a'], 1]);
    expect(
      ce.function('ReplaceAll', [target, rule]).evaluate().toString()
    ).toBe('6');
    // The rebuilt block shares the scope of `target`: `target` keeps its
    // value, and a second replacement gives the same result.
    expect(target.evaluate().toString()).toBe('sin(b) + 5');
    expect(
      ce.function('ReplaceAll', [target, rule]).evaluate().toString()
    ).toBe('6');
  });

  test('a pattern rule and a rule for a name', () => {
    expect(
      evalStr([
        'ReplaceAll',
        block(['Assign', 'a', 5], ['Add', 'a', ['Sin', 'b']]),
        ['List', ['Rule', 'b', 3], ['Rule', ['Sin', '_a'], 1]],
      ])
    ).toBe('6');
  });

  test('a replacement in the value that the local is assigned', () => {
    expect(
      evalStr([
        'ReplaceAll',
        block(['Assign', 'a', ['Sin', 'b']], ['Add', 'a', 1]),
        ['Rule', ['Sin', '_a'], 4],
      ])
    ).toBe('5');
  });
});

// CE-2058: a variable can supply a rule or an explicit target value.
describe('ReplaceAll with an operand held in a variable', () => {
  const value = (source: string) =>
    executeEpsil(new ComputeEngine(), source).value?.toString();

  test('the expression', () => {
    expect(value('let e = x + f(x); replaceAll(Evaluate(e), Rule(x, 5))')).toBe(
      '5 + f(5)'
    );
    expect(
      value('let e = f(5); replaceAll(Evaluate(e), Rule(f(_x), f(_x + 1)))')
    ).toBe('f(6)');
  });

  test('the rules', () => {
    expect(value('let r1 = Rule(f(_x), _x^2); replaceAll(f(3), r1)')).toBe('9');
    expect(
      value('let rules = [Rule(f(_x), _x^2)]; replaceAll(f(3), rules)')
    ).toBe('9');
    expect(
      value(
        'let e = x + 1; let r = Rule(x, 2); replaceAll(Evaluate(e), r, Rule(y, 3))'
      )
    ).toBe('3');
    expect(
      value(
        'let r1 = Rule(x, 5); let r2 = Rule(y, 1); replaceAll(x + y, [r1, r2])'
      )
    ).toBe('6');
  });

  test('a const binding', () => {
    expect(value('const e = x + 1; replaceAll(Evaluate(e), Rule(x, 5))')).toBe(
      '6'
    );
    expect(value('const r = Rule(f(_x), _x^2); replaceAll(f(3), r)')).toBe('9');
  });

  test('a variable assigned by the host', () => {
    const ce2 = new ComputeEngine();
    ce2.assign('p', ce2.box(['Add', 'x', ['Sin', 'x']]));
    expect(
      ce2
        .box(['ReplaceAll', ['Evaluate', 'p'], ['Rule', 'x', 0]])
        .evaluate()
        .toString()
    ).toBe('0');
  });

  test('a symbol with no value, a constant and a function stay a symbol', () => {
    expect(value('replaceAll(x + 1, Rule(x, 5))')).toBe('6');
    expect(value('replaceAll(x, Rule(x, 5))')).toBe('5');
    expect(value('replaceAll(Pi, Rule(Pi, 3))')).toBe('3');
    expect(value('function h(a) { a }; replaceAll(h, Rule(h, k))')).toBe('k');
  });

  test('a variable that holds a number supplies that number', () => {
    expect(value('let x = 2; replaceAll(x, Rule(x, 5))')).toBe('2');
    expect(value('let x = 2; replaceAll(x, Rule(2, 5))')).toBe('5');
    expect(value('let x = 2; replaceAll(Evaluate(x), Rule(x, 5))')).toBe('2');
  });
});

// CE-2056: the third operand of `Rule` is a predicate of the captures of the
// named wildcards, in the order of their first occurrence.
describe('ReplaceAll with a rule predicate', () => {
  const f123 = ['Add', ['f', 1], ['f', 2], ['f', 3]];
  const fn = (body: any, ...params: string[]) => ['Function', body, ...params];

  test('a predicate that rejects every match', () => {
    expect(
      evalStr(['ReplaceAll', f123, ['Rule', ['f', '_x'], 10, fn('False', 'x')]])
    ).toBe('f(1) + f(2) + f(3)');
  });

  test('a predicate selects the matches', () => {
    const p = fn(['Or', ['Equal', 'x', 2], ['Equal', 'x', 3]], 'x');
    expect(evalStr(['ReplaceAll', f123, ['Rule', ['f', '_x'], 10, p]])).toBe(
      '20 + f(1)'
    );
  });

  test('a sequence wildcard is passed as a list', () => {
    const target = ['Add', ['f', 1, 4], ['f', 1, 2, 4]];
    const p = fn(['GreaterEqual', ['Length', 'm'], 2], 'm');
    expect(
      evalStr([
        'ReplaceAll',
        target,
        ['Rule', ['f', '__x', 4], ['g', '__x'], p],
      ])
    ).toBe('g(1, 2) + f(1, 4)');
  });

  test('an empty optional sequence is an empty list', () => {
    const target = ['List', ['f', 4], ['f', 1, 4]];
    const p = fn(['Equal', ['Length', 'm'], 0], 'm');
    expect(
      evalStr(['ReplaceAll', target, ['Rule', ['f', '___x', 4], 'z', p]])
    ).toBe('[z,f(1, 4)]');
  });

  test('one argument per named wildcard', () => {
    const target = ['Add', ['f', 1, 2], ['f', 3, 1]];
    const p = fn(['Less', 'a', 'b'], 'a', 'b');
    expect(
      evalStr(['ReplaceAll', target, ['Rule', ['f', '_a', '_b'], 'q', p]])
    ).toBe('q + f(3, 1)');
  });

  test('an undecided predicate does not replace', () => {
    const target = ['Add', ['f', 'y'], ['f', 2]];
    expect(
      evalStr([
        'ReplaceAll',
        target,
        ['Rule', ['f', '_x'], 10, fn(['Greater', 'x', 0], 'x')],
      ])
    ).toBe('f(y) + 10');
  });

  test('with a rule for a name', () => {
    const target = ['Add', ['f', 1], ['f', 2], 'x'];
    const rules = [
      'List',
      ['Rule', ['f', '_x'], 10, fn(['Greater', 'x', 1], 'x')],
      ['Rule', 'x', 7],
    ];
    expect(evalStr(['ReplaceAll', target, rules])).toBe('17 + f(1)');
  });

  test('a third operand that is not a function leaves the call unevaluated', () => {
    expect(evalStr(['ReplaceAll', f123, ['Rule', ['f', '_x'], 10, 3]])).toBe(
      'ReplaceAll(f(1) + f(2) + f(3), Rule(f(_x), 10, 3))'
    );
  });

  test('CE-3808: a predicate that refuses a factor is asked for the others', () => {
    const lines: string[] = [];
    const engine = new ComputeEngine();
    engine.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    executeEpsil(
      engine,
      `print(replaceAll(3 * b * c, Rule(_k * __v, Multiply(__v))))
print(replaceAll(3 * b * c, Rule(_k * __v, Multiply(__v), (k, v) => k is integer)))
print(replaceAll(3 * b, Rule(_k * __v, Multiply(__v), (k, v) => k is integer)))`
    );
    expect(lines).toEqual(['3b', 'b * c', 'b']);
  });

  test('CE-3808: the arguments are in the order of the pattern as written', () => {
    // The canonical form of the pattern is `__v * _k`.
    const rule = (...params: string[]) => [
      'Rule',
      ['Multiply', '_k', '__v'],
      '_k',
      fn(['Equal', 'k', 3], ...params),
    ];
    expect(evalStr(['ReplaceAll', ['Multiply', 3, 'b'], rule('k', 'v')])).toBe(
      '3'
    );
    expect(evalStr(['ReplaceAll', ['Multiply', 3, 'b'], rule('v', 'k')])).toBe(
      '3b'
    );
  });
});

// CE-2060. A sum and a product take their operands in any order and in any
// grouping, so a rule for `p*q` applies to the factors `p` and `q` of `p*q*r`.
describe('ReplaceAll with a rule for some operands of a sum or a product', () => {
  const fn = (body: any, ...params: string[]) => ['Function', body, ...params];
  const contract = [
    'Rule',
    ['Multiply', ['t', '_x', '_a'], ['t', '_a', '_w']],
    ['t', '_x', '_w'],
  ];
  const contractAny = [
    'Rule',
    ['Multiply', ['t', '___x', '_a'], ['t', '_a', '___w']],
    ['t', '___x', '___w'],
  ];

  test('two factors of a product of three', () => {
    expect(
      evalStr([
        'ReplaceAll',
        ['Multiply', ['t', 1, 12], ['t', 12, 11], ['u', 5]],
        contract,
      ])
    ).toBe('u(5) * t(1, 11)');
  });

  test('two terms of a sum of three', () => {
    const rule = [
      'Rule',
      ['Add', ['g', '_x', '_a'], ['g', '_a', '_w']],
      ['g', '_x', '_w'],
    ];
    expect(
      evalStr([
        'ReplaceAll',
        ['Add', ['g', 1, 12], ['g', 12, 11], ['u', 5]],
        rule,
      ])
    ).toBe('u(5) + g(1, 11)');
  });

  test('a product of exactly the factors of the rule', () => {
    expect(
      evalStr([
        'ReplaceAll',
        ['Multiply', ['t', 1, 12], ['t', 12, 11]],
        contract,
      ])
    ).toBe('t(1, 11)');
  });

  test('each call replaces one group of factors of a product', () => {
    const trace = ['Multiply', ['t', 1, 12], ['t', 12, 11], ['t', 11, 13, 10]];
    expect(evalStr(['ReplaceAll', trace, contractAny])).toBe(
      't(1, 11) * t(11, 13, 10)'
    );
    expect(
      evalStr(['ReplaceAll', ['ReplaceAll', trace, contractAny], contractAny])
    ).toBe('t(1, 13, 10)');
    // Two pairs that do not share a factor: the second pair is left.
    expect(
      evalStr([
        'ReplaceAll',
        ['Multiply', ['t', 1, 2], ['t', 2, 3], ['t', 5, 6], ['t', 6, 7]],
        contract,
      ])
    ).toBe('t(1, 3) * t(5, 6) * t(6, 7)');
  });

  test('terms with no wildcard', () => {
    expect(
      evalStr([
        'ReplaceAll',
        ['Add', 'p', 1, 'q'],
        ['Rule', ['Add', 'p', 1], 'r'],
      ])
    ).toBe('q + r');
    expect(
      evalStr([
        'ReplaceAll',
        ['Multiply', 2, 'p', 'q', 'r'],
        ['Rule', ['Multiply', 'p', 'q'], 's'],
      ])
    ).toBe('2r * s');
  });

  test('a number of the rule is a factor to find, not a divisor', () => {
    const rule = ['Rule', ['Multiply', 2, ['t', '_a']], ['v', '_a']];
    expect(evalStr(['ReplaceAll', ['Multiply', 2, ['t', 1], 'p'], rule])).toBe(
      'p * v(1)'
    );
    expect(evalStr(['ReplaceAll', ['Multiply', 6, ['t', 1], 'p'], rule])).toBe(
      '6p * t(1)'
    );
  });

  test('in a part of the expression', () => {
    const target = [
      'Add',
      ['f', ['Multiply', 'p', 'q', 'r']],
      ['Divide', ['Multiply', 'p', 'q', 's'], 'w'],
    ];
    expect(
      evalStr(['ReplaceAll', target, ['Rule', ['Multiply', 'p', 'q'], 'z']])
    ).toBe('(s * z) / w + f(r * z)');
    expect(
      evalStr([
        'ReplaceAll',
        ['Sum', ['Multiply', 'p', 'q', 'j'], ['Limits', 'j', 1, 3]],
        ['Rule', ['Multiply', 'p', 'q'], 'z'],
      ])
    ).toBe('6z');
  });

  test('the other rules apply to the operands that the rule leaves', () => {
    const rules = [
      'List',
      ['Rule', ['Multiply', 'p', 'q'], 'z'],
      ['Rule', ['g', '_u'], ['h', '_u']],
    ];
    expect(
      evalStr([
        'ReplaceAll',
        ['Multiply', 'p', 'q', ['Sin', ['g', 'x']]],
        rules,
      ])
    ).toBe('z * sin(h(x))');
  });

  test('with a rule for a name', () => {
    const product = ['Multiply', 'p', 'q', 'w'];
    const r1 = ['Rule', ['Multiply', 'p', 'q'], 'z'];
    const r2 = ['Rule', 'w', 3];
    expect(evalStr(['ReplaceAll', product, ['List', r1, r2]])).toBe('3z');
    expect(evalStr(['ReplaceAll', product, ['List', r2, r1]])).toBe('3z');
    const rules = [
      'List',
      r1,
      ['Rule', ['g', '_u'], ['h', '_u']],
      ['Rule', 'x', 7],
    ];
    expect(
      evalStr([
        'ReplaceAll',
        ['Multiply', 'p', 'q', ['Sin', ['g', 'x']], 'x'],
        rules,
      ])
    ).toBe('7z * sin(h(x))');
  });

  test('the first rule that matches a part replaces it', () => {
    const product = ['Multiply', 'p', 'q', 'r'];
    const two = ['Rule', ['Multiply', 'p', 'q'], 'z'];
    const three = ['Rule', ['Multiply', 'p', 'q', 'r'], 'w'];
    expect(evalStr(['ReplaceAll', product, ['List', two, three]])).toBe(
      'r * z'
    );
    expect(evalStr(['ReplaceAll', product, ['List', three, two]])).toBe('w');
  });

  test('a predicate that refuses a group does not end the search', () => {
    const product = ['Multiply', ['k', 1], ['k', 2], ['k', 3]];
    const rule = (bound: number) => [
      'Rule',
      ['Multiply', ['k', '_x'], ['k', '_y']],
      ['f', ['Add', '_x', '_y']],
      fn(['Greater', ['Add', 'x', 'y'], bound], 'x', 'y'),
    ];
    expect(evalStr(['ReplaceAll', product, rule(4)])).toBe('k(1) * f(5)');
    expect(evalStr(['ReplaceAll', product, rule(9)])).toBe(
      'k(1) * k(2) * k(3)'
    );
  });

  test('a rule with a wildcard operand replaces a whole part only', () => {
    // `_x` takes one factor: the rule does not choose a factor of `2*p*q`.
    expect(
      evalStr([
        'ReplaceAll',
        ['Multiply', 2, 'p', 'q'],
        ['Rule', ['Multiply', 2, '_x'], ['f', '_x']],
      ])
    ).toBe('2p * q');
    // `__c` takes all the other factors.
    expect(
      evalStr([
        'ReplaceAll',
        ['Multiply', 'p', 'q', 'r', 's'],
        ['Rule', ['Multiply', 'p', 'q', '__c'], ['f', '__c']],
      ])
    ).toBe('f(r * s)');
  });

  test('a rule that gives the operands it matched replaces nothing', () => {
    expect(
      evalStr([
        'ReplaceAll',
        ['Multiply', 'p', 'q', 'r'],
        ['Rule', ['Multiply', 'p', 'q'], ['Multiply', 'q', 'p']],
      ])
    ).toBe('p * q * r');
  });

  test('the search of one part has a limit', () => {
    // Only the last two terms satisfy the predicate. With 12 terms the
    // search reaches them. With 150 terms it compares more than 10,000
    // pairs of a term of the sum and a term of the rule first, so the sum is
    // not replaced: this bounds the time for a sum that no rule matches.
    const sum = (n: number) => [
      'Add',
      ...Array.from({ length: n }, (_, j) => ['k', j]),
    ];
    const rule = (bound: number) => [
      'Rule',
      ['Add', ['k', '_x'], ['k', '_y']],
      'z',
      fn(['Greater', ['Add', 'x', 'y'], bound], 'x', 'y'),
    ];
    const short = ce.box(['ReplaceAll', sum(12), rule(20)]).evaluate();
    expect(short.has('z')).toBe(true);
    expect(short.nops).toBe(11);
    const long = ce.box(['ReplaceAll', sum(150), rule(296)]).evaluate();
    expect(long.has('z')).toBe(false);
    expect(long.nops).toBe(150);
  });
});

describe('ReplaceAll with a rule for a product of matrices', () => {
  // The matrix product keeps the order of its factors, so a rule for two
  // factors does not choose them in a longer product: `B*A*C` has no factor
  // `A*C` to move in front of `B`. Its own engine: the test declares the
  // types of its symbols.
  const engine = new ComputeEngine();
  for (const name of ['A', 'B', 'C', 'D']) engine.declare(name, 'matrix');
  const evalStr = (e: any) => engine.box(e).evaluate().toString();
  const product = ['Multiply', 'B', 'A', 'C'];

  test('a product of three matrices is not replaced in part', () => {
    for (const pair of [
      ['A', 'C'],
      ['B', 'A'],
      ['B', 'C'],
    ])
      expect(
        evalStr(['ReplaceAll', product, ['Rule', ['Multiply', ...pair], 'D']])
      ).toBe('B * A * C');
  });

  test('with a rule for a name', () => {
    const rules = [
      'List',
      ['Rule', ['Multiply', 'A', 'C'], 'D'],
      ['Rule', 'x', 2],
    ];
    expect(
      evalStr(['ReplaceAll', ['Multiply', 'x', 'B', 'A', 'C'], rules])
    ).toBe('2B * A * C');
  });

  test('a sum of matrices is replaced in part', () => {
    expect(
      evalStr([
        'ReplaceAll',
        ['Add', 'B', 'A', 'C'],
        ['Rule', ['Add', 'A', 'C'], 'D'],
      ])
    ).toBe('B + "D"');
  });

  // CE-2227. `C*A` and `A*C` are two different values, so a rule for one
  // does not replace the other.
  test('a product of matrices in another order is not replaced', () => {
    const rule = ['Rule', ['Multiply', 'A', 'C'], 'D'];
    expect(evalStr(['ReplaceAll', ['Multiply', 'C', 'A'], rule])).toBe('C * A');
    expect(evalStr(['ReplaceAll', ['Multiply', 'A', 'C'], rule])).toBe('"D"');
    expect(
      evalStr([
        'ReplaceAll',
        product,
        ['Rule', ['Multiply', 'C', 'B', 'A'], 'D'],
      ])
    ).toBe('B * A * C');
    expect(
      evalStr([
        'ReplaceAll',
        product,
        ['Rule', ['Multiply', 'B', 'A', 'C'], 'D'],
      ])
    ).toBe('"D"');
    expect(
      evalStr([
        'ReplaceAll',
        ['Add', ['Multiply', 'A', 'C'], ['Multiply', 'C', 'A']],
        rule,
      ])
    ).toBe('C * A + "D"');
  });

  test('a scalar factor of the rule is taken at any place', () => {
    const subject = ['Multiply', 2, 'x', 'A', 'C'];
    expect(
      evalStr([
        'ReplaceAll',
        subject,
        ['Rule', ['Multiply', 'A', 2, 'C', 'x'], 'D'],
      ])
    ).toBe('"D"');
    expect(
      evalStr([
        'ReplaceAll',
        subject,
        ['Rule', ['Multiply', 'C', 2, 'A', 'x'], 'D'],
      ])
    ).toBe('2x * A * C');
  });

  test('a wildcard of the rule keeps its place between the matrices', () => {
    expect(
      evalStr([
        'ReplaceAll',
        product,
        ['Rule', ['Multiply', 'B', '_x', 'C'], '_x'],
      ])
    ).toBe('A');
    expect(
      evalStr([
        'ReplaceAll',
        product,
        ['Rule', ['Multiply', '_x', 'B', 'C'], '_x'],
      ])
    ).toBe('B * A * C');
  });
});

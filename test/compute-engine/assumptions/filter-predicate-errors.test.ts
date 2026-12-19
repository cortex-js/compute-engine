import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

/**
 * A predicate can fail on the ELEMENT rather than on the predicate itself: the
 * callback parameter's `Typed` annotation (installed by the operator's
 * contextual `callback<S>` slot) rejects an element whose type was retracted. That used to be reported as
 * `Filter predicate must return "True" or "False".` followed by a spell-check
 * hint about the LAMBDA'S OWN PARAMETER (`Unknown symbol "n". Did you mean
 * "i"?`).
 *
 * The predicate consumers now surface the element's `Error` value, the way
 * `Map` does — into the output stream for `Filter`, as the operator's result
 * for the scalar-valued consumers.
 */

/** `["Function", <body>, ["Typed", <param>, <type>]]` — the shape the
 * contextual stamp produces once the element type is known. */
const annotatedPredicate = (param: string, type: string) => [
  'Function',
  ['Greater', param, 0],
  ['Typed', param, `'${type}'`],
];

describe('Filter with an Error-valued predicate result', () => {
  test('the retraction repro surfaces the element error, not a spell-check hint', () => {
    const ce = new ComputeEngine();
    ce.assign('ds', ce.box(['List', 1, 2, 3]));
    const f = ce.box(['Filter', 'ds', ['Function', ['Greater', 'n', 0], 'n']]);

    // First evaluation auto-annotates the parameter with `integer`.
    expect(f.evaluate().toString()).toBe('[1,2,3]');

    // Retract the source to floats. The annotation was solved from the value
    // of `ds`, so the call is boxed again after the assignment, the new
    // annotation admits the floats, and no element is rejected (ROADMAP
    // CE-464). Before, every element was rejected by the old annotation.
    ce.assign('ds', ce.box(['List', 1.5, 2.5]));
    const result = f.evaluate().toString();
    expect(result).toBe('[1.5,2.5]');
    expect(result).not.toContain('Did you mean');
    expect(result).not.toContain('must return');
  });

  test('the error value is emitted per element, as Map does', () => {
    const ce = new ComputeEngine();
    const xs = ['List', 1.5, 2.5];
    const filtered = ce
      .box(['Filter', xs, annotatedPredicate('n', 'integer')])
      .evaluate();
    const mapped = ce
      .box([
        'Map',
        ['Function', ['Add', 'n', 0], ['Typed', 'n', "'integer'"]],
        xs,
      ])
      .evaluate();
    expect(filtered.toString()).toBe(mapped.toString());
    expect(filtered.toString()).toBe(
      '[Error(ErrorCode("incompatible-type", "integer", "1.5"), 1.5),' +
        'Error(ErrorCode("incompatible-type", "integer", "2.5"), 2.5)]'
    );
  });

  test('a genuine non-boolean predicate is rejected at CANONICALIZATION', () => {
    // Compatibility admission (`docs/TYPE-SYSTEM.md`): `Filter` uses an honest
    // arrow slot, so a
    // provably non-boolean predicate no longer reaches evaluation — the
    // program could only ever throw per element.
    const ce = new ComputeEngine();
    const e = ce.box(['Filter', ['List', 1, 2, 3], ['Function', ['Add', 'k', 1], 'k']]);
    expect(e.isValid).toBe(false);
    expect(e.toString()).toContain('incompatible-type');
  });

  test('a valid unannotated Filter is unchanged', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box([
          'Filter',
          ['List', 1, 2, 3, 4],
          ['Function', ['Greater', 'k', 2], 'k'],
        ])
        .evaluate()
        .toString()
    ).toBe('[3,4]');
  });
});

describe('Sibling predicate consumers with an Error-valued result', () => {
  for (const op of [
    'CountIf',
    'Find',
    'Position',
    'IndexWhere',
    'Partition',
  ] as const) {
    test(`${op} returns the element error`, () => {
      const ce = new ComputeEngine();
      const result = ce
        .box([
          op,
          ['List', 1.5, 2.5],
          annotatedPredicate('n', 'integer'),
        ])
        .evaluate();
      expect(result.operator).toBe('Error');
      expect(result.toString()).toContain('incompatible-type');
      expect(result.toString()).not.toContain('Did you mean');
    });

    test(`${op} rejects a genuine non-boolean predicate at canonicalization`, () => {
      // Compatibility admission (`docs/TYPE-SYSTEM.md`): a provably
      // non-boolean predicate is
      // rejected at CANONICALIZATION — the program could only ever throw
      // `must return "True" or "False"` per element. The E3 sweep converted
      // the whole family.
      const ce = new ComputeEngine();
      const e = ce.box([
        op,
        ['List', 1, 2, 3],
        ['Function', ['Add', 'k', 1], 'k'],
      ]);
      expect(e.isValid).toBe(false);
      expect(e.toString()).toContain('incompatible-type');
    });
  }

  test('CountIf over valid elements is unchanged', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box([
          'CountIf',
          ['List', 1, 2, 3, 4],
          ['Function', ['Greater', 'k', 2], 'k'],
        ])
        .evaluate()
        .toString()
    ).toBe('2');
  });
});

/**
 * `Any`/`All` are the SHORT-CIRCUITING members of the scalar-consumer family,
 * so they need the sibling contract stated twice over: an element-valued
 * predicate failure is the operator's RESULT (it used to be absorbed into the
 * "undetermined" branch, discarding the error and leaving the quantifier
 * inert), AND the interaction with the short circuit is decided by ENUMERATION
 * ORDER — whichever the walk meets first wins.
 */
describe('Any/All with an Error-valued predicate result', () => {
  for (const op of ['Any', 'All'] as const) {
    test(`${op} returns the element error`, () => {
      const ce = new ComputeEngine();
      const result = ce
        .box([
          op,
          ['List', 1.5, 2.5],
          annotatedPredicate('n', 'integer'),
        ])
        .evaluate();
      expect(result.operator).toBe('Error');
      expect(result.toString()).toContain('incompatible-type');
      expect(result.toString()).not.toContain('Did you mean');
      expect(result.toString()).not.toContain('must return');
    });

    test(`${op} decides on a decision met AFTER the error`, () => {
      // `n > 0`: the float element fails its annotation at index 1, and the
      // element that decides (`7` → True for `Any`; `-1` → False for `All`)
      // sits AFTER it. The answer does not depend on the order of the
      // elements (three-valued logic, `docs/ERROR-MODEL.md` §3), so the
      // decision wins.
      const ce = new ComputeEngine();
      expect(
        ce
          .box([
            op,
            ['List', 1.5, op === 'Any' ? 7 : -1],
            annotatedPredicate('n', 'integer'),
          ])
          .evaluate()
          .toString()
      ).toBe(op === 'Any' ? '"True"' : '"False"');
    });

    test(`${op} answers the error when no element decides`, () => {
      // `1.5` fails its annotation, and the element after it does not
      // decide: `-3 > 0` is False for `Any`, `3 > 0` is True for `All`. The
      // answer is the error of the failed element.
      const ce = new ComputeEngine();
      const result = ce
        .box([
          op,
          ['List', 1.5, op === 'Any' ? -3 : 3],
          annotatedPredicate('n', 'integer'),
        ])
        .evaluate();
      expect(result.operator).toBe('Error');
      expect(result.toString()).toContain('incompatible-type');
    });

    test(`${op} still short-circuits on a decision met BEFORE the error`, () => {
      // The same two elements, swapped: the walk answers and never looks at
      // the failing element — the family's laziness, unchanged.
      const ce = new ComputeEngine();
      expect(
        ce
          .box([
            op,
            ['List', op === 'Any' ? 7 : -1, 1.5],
            annotatedPredicate('n', 'integer'),
          ])
          .evaluate()
          .toString()
      ).toBe(op === 'Any' ? '"True"' : '"False"');
    });

    test(`${op} over valid elements is unchanged`, () => {
      const ce = new ComputeEngine();
      expect(
        ce
          .box([op, ['List', 1, 2, 3], ['Function', ['Greater', 'k', 0], 'k']])
          .evaluate()
          .toString()
      ).toBe('"True"');
    });

    test(`${op} rejects a genuine non-boolean predicate at canonicalization`, () => {
      // Design E §9 Q3 (E3 sweep): a provably non-boolean predicate is a
      // can-only-fail program — the quantifiers' historical inertness moves
      // to a canonicalization-time rejection.
      const ce = new ComputeEngine();
      const e = ce.box([
        op,
        ['List', 1, 2, 3],
        ['Function', ['Add', 'k', 1], 'k'],
      ]);
      expect(e.isValid).toBe(false);
      expect(e.toString()).toContain('incompatible-type');
    });
  }

  test('the retraction repro surfaces the element error', () => {
    const ce = new ComputeEngine();
    ce.assign('ds', ce.box(['List', 1, 2, 3]));
    const f = ce.box(['Any', 'ds', ['Function', ['Greater', 'n', 0], 'n']]);

    // First evaluation auto-annotates the parameter with `integer`.
    expect(f.evaluate().toString()).toBe('"True"');

    // Retract the source to floats. The annotation was solved from the value
    // of `ds`, so the call is boxed again after the assignment and the new
    // annotation admits the floats (ROADMAP CE-464). Before, the old
    // annotation rejected every element.
    ce.assign('ds', ce.box(['List', 1.5, 2.5]));
    const result = f.evaluate().toString();
    expect(result).toBe('"True"');
    expect(result).not.toContain('Did you mean');
    expect(result).not.toContain('must return');
  });
});

/**
 * The While family stops (or stops dropping) at the first element the
 * predicate does not answer `True` for. An Error-VALUED result used to be
 * absorbed by that "not True" branch, so an undecidable element was
 * indistinguishable from a legitimate `False`: `TakeWhile` silently truncated
 * and `DropWhile` silently passed the element through as a value.
 *
 * Both now EMIT the element's `Error` in its place, as `Filter` does, at the
 * boundary the predicate stopped at:
 *  - `TakeWhile` emits it, then terminates (no later element can be in the
 *    prefix);
 *  - `DropWhile` emits it, then passes the rest of the source through (the
 *    predicate is never applied past the first non-True element).
 */
/** The failing element's value is now appended to the error, right after
 * `ErrorCode`, so the four call sites below each pass their own site value.
 * The site value appears twice: a number literal's type is its literal type,
 * so the actual-type slot of the message spells the same number. */
const ERR = (site: string) =>
  'Error(ErrorCode("incompatible-type", "integer", ' +
  `"${site}"), ${site})`;

describe('While family with an Error-valued predicate result', () => {
  test('TakeWhile emits the error, then stops', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box([
          'TakeWhile',
          ['List', 1.5, 2.5],
          annotatedPredicate('n', 'integer'),
        ])
        .evaluate()
        .toString()
    ).toBe(`[${ERR('1.5')}]`);
  });

  test('TakeWhile keeps the valid prefix before the error', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box([
          'TakeWhile',
          ['List', 1, 2.5, 3, 4],
          annotatedPredicate('n', 'integer'),
        ])
        .evaluate()
        .toString()
    ).toBe(`[1,${ERR('2.5')}]`);
  });

  test('TakeWhile reports the error prefix as non-empty, of length 1', () => {
    const ce = new ComputeEngine();
    const expr = ce.box([
      'TakeWhile',
      ['List', 1.5, 2.5],
      annotatedPredicate('n', 'integer'),
    ]);
    expect(expr.isEmptyCollection).toBe(false);
    expect(expr.count).toBe(1);
  });

  test('TakeWhile with a genuine False stop is unchanged', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box([
          'TakeWhile',
          ['List', 1, 2, -3, 4],
          ['Function', ['Greater', 'k', 0], 'k'],
        ])
        .evaluate()
        .toString()
    ).toBe('[1,2]');
    expect(
      ce
        .box([
          'TakeWhile',
          ['List', 1, 2, 3],
          ['Function', ['Greater', 'k', 0], 'k'],
        ])
        .evaluate()
        .toString()
    ).toBe('[1,2,3]');
  });

  test('DropWhile emits the error in place, then passes the rest through', () => {
    const ce = new ComputeEngine();
    // The first element is already undecidable: the error stands in for it,
    // and the remaining elements follow unfiltered.
    expect(
      ce
        .box([
          'DropWhile',
          ['List', 1.5, 2.5],
          annotatedPredicate('n', 'integer'),
        ])
        .evaluate()
        .toString()
    ).toBe(`[${ERR('1.5')},2.5]`);
  });

  test('DropWhile drops the valid True run before the error', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box([
          'DropWhile',
          ['List', 1, 2.5, 3, 4],
          annotatedPredicate('n', 'integer'),
        ])
        .evaluate()
        .toString()
    ).toBe(`[${ERR('2.5')},3,4]`);
  });

  test('DropWhile with a genuine False stop is unchanged', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box([
          'DropWhile',
          ['List', 1, 2, -3, 4],
          ['Function', ['Greater', 'k', 0], 'k'],
        ])
        .evaluate()
        .toString()
    ).toBe('[-3,4]');
    expect(
      ce
        .box([
          'DropWhile',
          ['List', 1, 2, 3],
          ['Function', ['Greater', 'k', 0], 'k'],
        ])
        .evaluate()
        .toString()
    ).toBe('[]');
  });
});

/**
 * `Filter`'s `contains` handler mapped every non-`True` predicate result to a
 * definite `false`. For an Error-VALUED result that is an unsound answer: the
 * predicate could not judge the element, so membership is UNDECIDED and the
 * handler must decline by returning `undefined` (the documented "cannot be
 * determined" signal of `CollectionHandlers.contains`).
 */
describe('Filter contains with an Error-valued predicate result', () => {
  test('membership is undecided, not false', () => {
    const ce = new ComputeEngine();
    const filtered = ce.box([
      'Filter',
      ['List', 1.5, 2.5],
      annotatedPredicate('n', 'integer'),
    ]);
    expect(filtered.contains(ce.number(1.5))).toBe(undefined);
    // ...and the `Element` query stays symbolic instead of answering False.
    expect(
      ce
        .box([
          'Element',
          1.5,
          [
            'Filter',
            ['List', 1.5, 2.5],
            annotatedPredicate('n', 'integer'),
          ],
        ])
        .evaluate().operator
    ).toBe('Element');
  });

  test('True and False answers are unchanged', () => {
    const ce = new ComputeEngine();
    const predicate = ['Function', ['Greater', 'k', 2], 'k'];
    const filtered = ce.box(['Filter', ['List', 1, 2, 3], predicate]);
    expect(filtered.contains(ce.number(3))).toBe(true);
    // In the source, but rejected by the predicate.
    expect(filtered.contains(ce.number(1))).toBe(false);
    // Not in the source at all.
    expect(filtered.contains(ce.number(9))).toBe(false);
    expect(
      ce
        .box(['Element', 3, ['Filter', ['List', 1, 2, 3], predicate]])
        .evaluate().symbol
    ).toBe('True');
    expect(
      ce
        .box(['Element', 1, ['Filter', ['List', 1, 2, 3], predicate]])
        .evaluate().symbol
    ).toBe('False');
  });
});

/**
 * A `contains` handler answers with THREE values: `true`, `false`, and
 * `undefined` for "membership cannot be determined" (`CollectionHandlers`,
 * `types-definitions.ts`). Several handlers collapsed an undecided sub-query
 * into a definite `false` — `?? false` on the source's own verdict, or an
 * `Array.prototype.some()`/`||` over sub-queries — so
 * `Element(x, Reverse(ys))` answered `False` for a source that had answered
 * "I don't know".
 */
describe('contains propagates an undecided source verdict', () => {
  /** A symbolic collection: declared, never assigned, so `contains` on it is
   * undecided. */
  const symbolicSource = (ce: ComputeEngine) => {
    ce.declare('ys', 'list<number>');
    return 'ys';
  };

  test('Filter over a symbolic source is undecided, not false', () => {
    const ce = new ComputeEngine();
    const ys = symbolicSource(ce);
    const predicate = ['Function', ['Greater', 'k', 2], 'k'];
    // The source itself cannot decide...
    expect(ce.symbol('ys').contains(ce.symbol('x'))).toBe(undefined);
    // ...so neither can the filter of it.
    expect(ce.box(['Filter', ys, predicate]).contains(ce.symbol('x'))).toBe(
      undefined
    );
    // ...and the `Element` query stays symbolic instead of answering False.
    expect(
      ce.box(['Element', 'x', ['Filter', ys, predicate]]).evaluate().operator
    ).toBe('Element');
  });

  test('Filter over a definitely-refuting source still answers false', () => {
    const ce = new ComputeEngine();
    const predicate = ['Function', ['Greater', 'k', 2], 'k'];
    const filtered = ce.box(['Filter', ['List', 1, 2, 3], predicate]);
    // Not in the source at all: a DEFINITE `false` from the source.
    expect(filtered.contains(ce.number(9))).toBe(false);
    expect(
      ce
        .box(['Element', 9, ['Filter', ['List', 1, 2, 3], predicate]])
        .evaluate().symbol
    ).toBe('False');
  });

  // Reverse/RotateLeft/RotateRight are permutations of the source and Cycle
  // repeats it, so each one's membership is EXACTLY the source's — including
  // the source's undecided verdict (these all had `?? false`).
  for (const [op, args] of [
    ['Reverse', []],
    ['RotateLeft', [2]],
    ['RotateRight', [2]],
    ['Cycle', []],
  ] as const) {
    test(`${op} propagates an undecided source verdict`, () => {
      const ce = new ComputeEngine();
      const ys = symbolicSource(ce);
      expect(ce.box([op, ys, ...args]).contains(ce.symbol('x'))).toBe(
        undefined
      );
      // A concrete source still decides both ways.
      expect(
        ce.box([op, ['List', 1, 2, 3], ...args]).contains(ce.number(2))
      ).toBe(true);
      expect(
        ce.box([op, ['List', 1, 2, 3], ...args]).contains(ce.number(9))
      ).toBe(false);
    });
  }

  test('Join is a three-valued OR over its operands', () => {
    const ce = new ComputeEngine();
    const ys = symbolicSource(ce);
    // One operand cannot decide: the whole query cannot either (`.some()`
    // used to report a definite `false`).
    expect(ce.box(['Join', ['List', 1, 2], ys]).contains(ce.symbol('x'))).toBe(
      undefined
    );
    // ...unless another operand settles it affirmatively.
    expect(ce.box(['Join', ['List', 1, 2], ys]).contains(ce.number(1))).toBe(
      true
    );
    expect(
      ce.box(['Join', ['List', 1, 2], ['List', 3]]).contains(ce.number(3))
    ).toBe(true);
    expect(
      ce.box(['Join', ['List', 1, 2], ['List', 3]]).contains(ce.number(9))
    ).toBe(false);
  });

  test('Append defers to the source when no appended operand matches', () => {
    const ce = new ComputeEngine();
    const ys = symbolicSource(ce);
    // `op1.contains(target) || …` turned the source's `undefined` into
    // `false`.
    expect(ce.box(['Append', ys, 5]).contains(ce.symbol('x'))).toBe(undefined);
    // An appended operand that matches settles the query outright.
    expect(ce.box(['Append', ys, 5]).contains(ce.number(5))).toBe(true);
    expect(ce.box(['Append', ['List', 1, 2], 5]).contains(ce.number(2))).toBe(
      true
    );
    expect(ce.box(['Append', ['List', 1, 2], 5]).contains(ce.number(9))).toBe(
      false
    );
  });
});

/**
 * A genuinely non-boolean predicate result is a MALFORMED predicate, and every
 * other `Filter` facet says so out loud: `each()`, `count`, `isEmptyCollection`
 * and `isEqual` all throw `Filter predicate must return "True" or "False".`,
 * as do the five sibling predicate consumers (`Find`, `CountIf`, `Position`,
 * `IndexWhere`, `Partition`). Only `contains` answered `false` — a definite
 * membership verdict derived from a predicate that never produced one.
 *
 * The throw surfaces where the loud siblings' does (out of `evaluate()`) and
 * leaves boxing/canonicalization and the assumptions machinery untouched.
 */
describe('Filter contains with a non-boolean predicate result', () => {
  /** `k ↦ k + 1` — well-formed as a function, useless as a predicate. */
  const nonBoolean = ['Function', ['Add', 'k', 1], 'k'];
  const filter = ['Filter', ['List', 1, 2, 3], nonBoolean];
  // Design E §9 Q3 (phase E2): the predicate is rejected at CANONICALIZATION,
  // so a facet query runs against an INVALID Filter — the throw carries the
  // static `incompatible-type` diagnostic, never a spell-check hint computed
  // over the error payload.
  const MESSAGE = 'incompatible-type';

  test('the Filter itself is invalid at canonicalization', () => {
    const ce = new ComputeEngine();
    expect(ce.box(filter).isValid).toBe(false);
  });

  test('contains reports the malformed predicate instead of answering false', () => {
    const ce = new ComputeEngine();
    expect(() => ce.box(filter).contains(ce.number(2))).toThrow(MESSAGE);
  });

  test('the other Filter facets degrade honestly', () => {
    const ce = new ComputeEngine();
    // `count` walks and throws the static diagnostic; emptiness of an
    // INVALID collection is simply unknown — a definite answer about an
    // expression that cannot evaluate would be unsound either way.
    expect(() => ce.box(filter).count).toThrow(MESSAGE);
    expect(ce.box(filter).isEmptyCollection).toBeUndefined();
  });

  test('an Element query surfaces it as an error VALUE', () => {
    const ce = new ComputeEngine();
    // Evaluation of a query over the invalid Filter yields an `Error`
    // value — `Contains` carries the full compatibility diagnostic.
    expect(ce.box(['Element', 2, filter]).evaluate().operator).toBe('Error');
    expect(ce.box(['Contains', filter, 2]).evaluate().toString()).toContain(
      MESSAGE
    );
  });

  test('boxing and canonicalization are unaffected', () => {
    const ce = new ComputeEngine();
    // `contains` is not consulted while boxing, so the malformed predicate
    // does not corrupt canonicalization.
    expect(ce.box(['Element', 2, filter]).operator).toBe('Element');
    expect(ce.box(['Element', 2, filter]).simplify().operator).toBe('Element');
  });

  test('a well-formed predicate is unaffected', () => {
    const ce = new ComputeEngine();
    const ok = ce.box([
      'Filter',
      ['List', 1, 2, 3],
      ['Function', ['Greater', 'k', 2], 'k'],
    ]);
    expect(ok.contains(ce.number(3))).toBe(true);
    expect(ok.contains(ce.number(1))).toBe(false);
  });
});

/**
 * GitHub #593: the membership of a numeric constant in a literal
 * `Set` of numbers is decided by `isEqual`, so a `Filter` predicate that tests
 * it is `True` or `False`. A membership of an unknown stays undecided.
 */
describe('membership of a numeric constant in a literal Set', () => {
  const ev = (ce: ComputeEngine, json: unknown) =>
    ce.box(json as any).evaluate().toString();
  const filterContains = (target: string) => [
    'Length',
    [
      'Filter',
      ['List', ['Set', 1, 2, 3], ['Set', 3]],
      ['Function', ['Contains', 'b', target], 'b'],
    ],
  ];

  test('a constant that is not an element is refuted', () => {
    const ce = new ComputeEngine();
    expect(ev(ce, ['Contains', ['Set', 1, 2, 3], 'ExponentialE'])).toBe(
      '"False"'
    );
    expect(ev(ce, ['Element', 'ExponentialE', ['Set', 1, 2]])).toBe('"False"');
    expect(ev(ce, ['Element', 'Pi', ['Set', 1, 2]])).toBe('"False"');
    expect(ev(ce, ['Element', 1, ['Set', 'Pi', 2]])).toBe('"False"');
    expect(ev(ce, ['Element', 'Pi', ['Set', 1, 'Pi']])).toBe('"True"');
  });

  test('the Filter of the issue gives 0 instead of throwing', () => {
    const ce = new ComputeEngine();
    expect(ev(ce, filterContains('ExponentialE'))).toBe('0');
    expect(ev(ce, filterContains('e'))).toBe('0');
  });

  test('an unknown stays undecided', () => {
    const ce = new ComputeEngine();
    expect(ev(ce, ['Contains', ['Set', 1, 2], 'x'])).toBe(
      'Contains(Set(1, 2), x)'
    );
    expect(ev(ce, ['Element', 'ExponentialE', ['Set', 1, 'x']])).toBe(
      'Element(e, Set(1, x))'
    );
    expect(ce.box(filterContains('x')).evaluate().operator).toBe('Length');
  });

  test('a large Set (the indexed search) answers the same', () => {
    const ce = new ComputeEngine();
    const big = ['Set', ...Array.from({ length: 40 }, (_, i) => i + 1)];
    expect(ev(ce, ['Element', 'ExponentialE', big])).toBe('"False"');
    expect(ev(ce, ['Element', 41, [...big, 'Pi']])).toBe('"False"');
    expect(ev(ce, ['Element', 'Pi', [...big, 'Pi']])).toBe('"True"');
    expect(ce.box(['Element', 'x', big]).evaluate().operator).toBe('Element');
  });

  test('the index of a large Set follows a later assignment', () => {
    const ce = new ComputeEngine();
    const pad = Array.from({ length: 40 }, (_, i) => 1000 + i);
    const big = ce.box(['Set', 'z', ...pad]);
    const small = ce.box(['Set', 'z', 1000]);
    const five = ce.number(5);
    expect(big.contains(five)).toBeUndefined();
    expect(small.contains(five)).toBeUndefined();
    ce.assign('z', 5);
    expect(big.contains(five)).toBe(true);
    expect(small.contains(five)).toBe(true);
  });
});

/**
 * `color` is a concrete leaf primitive, so it is admitted by the element-type
 * gate of the per-application lambda-parameter inference: an inline callback
 * over a `list<color>` gets its parameter stamped `(c: color)`.
 */
describe('color is an admissible inferred element type', () => {
  /** A two-element `list<color>`, built through the public `Color` operator. */
  const colorList = (ce: ComputeEngine) =>
    ce.box(['List', ['Color', "'red'"], ['Color', "'blue'"]]).evaluate();

  test('a Map callback over a color list is stamped (c: color)', () => {
    const ce = new ComputeEngine();
    ce.assign('cs', colorList(ce));
    const expr = ce.box([
      'Map',
      ['Function', ['ColorToString', 'c'], 'c'],
      'cs',
    ]);
    expect(expr.ops[0].type.toString()).toBe('(c: color) -> string');
    // The inferred annotation is observed on request; it is not in the default serialization.
    expect(expr.toMathJson({ inferredAnnotations: true })).toEqual([
      'Map',
      ['Function', ['ColorToString', 'c'], ['Typed', 'c', "'color'"]],
      'cs',
    ]);
    expect(expr.evaluate().toString()).toBe('["#d7170b","#0d80f2"]');
  });

  test('a Filter callback over a color list is stamped and evaluates', () => {
    const ce = new ComputeEngine();
    ce.assign('cs', colorList(ce));
    const expr = ce.box([
      'Filter',
      'cs',
      ['Function', ['Equal', ['ColorToString', 'c'], "'#d7170b'"], 'c'],
    ]);
    expect(expr.ops[1].type.toString()).toBe('(c: color) -> boolean');
    expect(expr.evaluate().count).toBe(1);
  });
});

/**
 * `FlatMap`'s finiteness facet (reviewed 2026-08-09): a FINITE source is not
 * on its own enough — a callback returning an INFINITE inner collection makes
 * the flattened stream infinite, and every finite-guarded consumer (`Reduce`,
 * `Sum`, …) enumerates on the strength of this facet.
 */
describe('FlatMap isFiniteCollection', () => {
  test('a fixed-extent callback result over a finite source is finite', () => {
    const ce = new ComputeEngine();
    const fm = ce.box([
      'FlatMap',
      ['List', 1, 2],
      ['Function', ['List', 'n', ['Multiply', 10, 'n']], 'n'],
    ]);
    expect(fm.isFiniteCollection).toBe(true);
    // The pinned fold survives.
    expect(
      ce
        .box(['Reduce', fm, ['Function', ['Add', 'a', 'x'], 'a', 'x'], 0])
        .evaluate()
        .toString()
    ).toBe('33');
  });

  test('a SCALAR callback result over a finite source is finite', () => {
    const ce = new ComputeEngine();
    const fm = ce.box([
      'FlatMap',
      ['List', 1, 2],
      ['Function', ['Multiply', 2, 'n'], 'n'],
    ]);
    expect(fm.isFiniteCollection).toBe(true);
    expect(fm.evaluate().toString()).toBe('[2,4]');
  });

  test('an INFINITE callback result is not claimed finite', () => {
    const ce = new ComputeEngine();
    const fm = ce.box([
      'FlatMap',
      ['List', 1, 2],
      ['Function', ['Range', 1, 'PositiveInfinity'], 'n'],
    ]);
    expect(fm.isFiniteCollection).toBe(undefined);
  });

  test('an unprovable callback result type is not claimed finite', () => {
    const ce = new ComputeEngine();
    ce.declare('h', 'function');
    expect(
      ce.box(['FlatMap', ['List', 1, 2], 'h']).isFiniteCollection
    ).toBe(undefined);
  });

  test('a provably infinite source still reports false', () => {
    const ce = new ComputeEngine();
    const fm = ce.box([
      'FlatMap',
      ['Range', 1, 'PositiveInfinity'],
      ['Function', ['List', 'n'], 'n'],
    ]);
    expect(fm.isFiniteCollection).toBe(false);
  });
});

/**
 * `Count(xs, f)` names `Count` and the first element for which `f` gives a
 * value that is not a boolean (CE-3317). When the type check rejects `f`, it
 * is applied to no element, and the message gives the two types.
 */
describe('Count with a function that does not give True or False', () => {
  const run = (source: string): string =>
    executeEpsil(new ComputeEngine(), source).value.toString();
  const error = (message: string): string =>
    new ComputeEngine().error(message).toString();

  test('a function rejected for its result type: the two types', () => {
    const expected = error(
      'The function of `Count` must give `True` or `False`: expected `boolean`, got `number`.'
    );
    expect(
      run(`function visit(x) { if x > 0 { 1 } }
count([1, -2, 3], x => visit(x))`)
    ).toBe(expected);
    expect(run('count([1, -2, 3], x => x + 1)')).toBe(expected);
  });

  test('a local function: the first element that fails, with no hint', () => {
    expect(
      run(`function f(xs) scope {
  let n = 0
  function visit(x) { if x > 0 { n = n + 1 } }
  count(xs, x => visit(x))
  n
}
f([1, -2, 3])`)
    ).toBe(
      error(
        'The function of `Count` must give `True` or `False`, but it gave `Nothing` for `1`.'
      )
    );
  });

  test('a function that gives Missing does not select the element', () => {
    const program = (xs: string) => `function visit(x) { if x > 0 { true } }
count(${xs}, x => visit(x))`;
    expect(run(program('[1, -2, 3]'))).toBe('2');
    expect(run(program('[-2]'))).toBe('0');
  });

  test('evaluateAsync() gives the same messages', async () => {
    const ce = new ComputeEngine();
    const count = (body: unknown) =>
      ce
        .box(['Count', ['List', 1, 2], ['Function', body, 'k']] as any)
        .evaluateAsync();
    await expect(count(['Add', 'k', 1])).rejects.toThrow(
      'expected `boolean`, got `number`'
    );
    await expect(count(['Foo', 'k'])).rejects.toThrow(
      'it gave `Foo(1)` for `1`'
    );
  });

  test('a function rejected for its parameter names Count', () => {
    const value = run('count([1, 2], (x: string) => true)');
    expect(value).toContain('Invalid `Count` predicate');
    expect(value).toContain('(x: string) -> boolean');
  });

  test('an empty or an infinite source applies no function', () => {
    expect(run('count([], x => x + 1)')).toBe('0');
    expect(run('count(filter([1, 2], x => x > 5), x => x + 1)')).toBe('0');
    expect(run('count(1..oo, x => x + 1)')).toContain('Count(');
  });

  test('a long value is cut', () => {
    const value = run(`function f(xs, p) { count(xs, x => p(x)) }
f(["${'a'.repeat(200)}"], x => x)`);
    expect(value).toContain('a…');
    expect(value).not.toContain('a'.repeat(100));
  });
});

describe('The spelling hint of a predicate error', () => {
  const run = (source: string): string =>
    executeEpsil(new ComputeEngine(), source).value.toString();

  test.each(['count', 'countIf', 'find', 'indexWhere'])(
    '%s: a local function is a known name',
    (op) => {
      const value = run(`function f(xs) scope {
  let n = 0
  function visit(x) { if x > 0 { n = n + 1 } }
  ${op}(xs, x => visit(x))
}
f([1, -2, 3])`);
      expect(value).toContain('must');
      expect(value).not.toContain('Unknown symbol');
    }
  );

  test('a parameter that holds a function is a known name', () => {
    const value = run(`function f(xs, p) { count(xs, x => p(x)) }
f([1, 2], x => x + 1)`);
    expect(value).toContain('it gave `2` for `1`');
    expect(value).not.toContain('Unknown symbol');
  });

  test('a name in the scope of a returned function literal is known', () => {
    const program = (op: string) => `function make(t) {
  function visit(x) { t }
  x => visit(x)
}
${op}([1, 2], make(7))`;
    expect(run(program('countIf'))).toContain('must return');
    expect(run(program('countIf'))).not.toContain('Unknown symbol');
    expect(run(program('count'))).not.toContain('Unknown symbol');
  });

  test('a name with no definition keeps the hint', () => {
    expect(run('count([1, 2], x => Foo(x))')).toContain(
      'it gave `Foo(1)` for `1`. Unknown symbol `Foo`. Did you mean'
    );
    expect(run('countIf([1, 2], x => Foo(x))')).toContain(
      'Unknown symbol `Foo`. Did you mean'
    );
  });
});

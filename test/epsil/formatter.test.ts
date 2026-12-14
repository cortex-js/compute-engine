import { operand } from '../../src/math-json/utils';
import { serializeEpsil } from '../../src/epsil/serialize-epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import {
  ChoiceBlock,
  Formatter,
  FormattingBlock,
  LineBlock,
  StackBlock,
  WrapBlock,
} from '../../src/epsil/formatter';
import { MathJsonExpression } from '../../src/math-json/types';

//
// Formatter coverage (Phase 3, item 3).
//
// `formatter.ts` had no unit tests of its own. These exercise it through
// `serializeEpsil` at small margins (to force wrapping) and with
// `fancySymbols` (to exercise the alternate operator/separator spacing). The
// first block is a regression test for the continuation-line indentation bug
// (a stacked collection indented its first item by one level and every
// following item by two).
//

const NARROW = { margin: 15, softMargin: 10 } as const;

function leadingSpaces(line: string): number {
  return /^ */.exec(line)![0].length;
}

describe('EPSIL FORMATTER — wrapping', () => {
  test('a long list wraps one item per line, uniformly indented', () => {
    const list: MathJsonExpression = [
      'List',
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      8,
    ];
    const out = serializeEpsil(list, NARROW);
    const lines = out.split('\n');

    // Opening/closing fences on their own lines.
    expect(lines[0]).toBe('[');
    expect(lines[lines.length - 1]).toBe(']');

    // Every item line is indented to the SAME column (2 spaces). Before the
    // fix, the first item was at 2 and the rest at 4.
    const itemIndents = lines.slice(1, -1).map(leadingSpaces);
    expect(new Set(itemIndents).size).toBe(1);
    expect(itemIndents[0]).toBe(2);

    // Each item is present, in order.
    expect(lines.slice(1, -1).map((l) => l.trim().replace(/,$/, ''))).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
    ]);
  });

  test('a nested stacked collection indents by one level (2 spaces) per depth', () => {
    const expr: MathJsonExpression = [
      'List',
      'aaaaaaaa',
      ['List', 111, 222, 333, 444, 555],
    ];
    const out = serializeEpsil(expr, { margin: 12, softMargin: 8 });
    const lines = out.split('\n');

    // Outer items (the symbol and the inner `[`) at column 2.
    expect(lines[0]).toBe('['); // outer open at column 0
    expect(leadingSpaces(lines[1])).toBe(2); // aaaaaaaa,
    // The inner open `[` is the second bracket-only line (skip the outer one).
    const innerOpen = lines.findIndex((l, i) => i > 0 && l.trim() === '[');
    expect(leadingSpaces(lines[innerOpen])).toBe(2);

    // Inner (depth-2) items at column 4, uniformly.
    const innerNumberIndents = lines
      .filter((l) => /\d/.test(l))
      .map(leadingSpaces);
    expect(new Set(innerNumberIndents)).toEqual(new Set([4]));
  });

  test('a list that fits on one line is not wrapped', () => {
    expect(serializeEpsil(['List', 1, 2, 3])).toBe('[1, 2, 3]');
  });
});

describe('EPSIL FORMATTER — interpolated strings', () => {
  test('a short interpolation stays inline', () => {
    expect(serializeEpsil(['String', "'value: '", ['Add', 'x', 'y']])).toBe(
      '"value: {x + y}"'
    );
  });

  test('a long interpolation still serializes to a single string literal', () => {
    const expr: MathJsonExpression = [
      'String',
      "'the sum is '",
      ['Add', 'alpha', 'beta', 'gamma', 'delta'],
      "' and that is all'",
    ];
    const out = serializeEpsil(expr, NARROW);
    // The interpolation must remain a well-formed `"…"` literal (opening and
    // closing double quotes, escaped interpolation).
    expect(out.startsWith('"')).toBe(true);
    expect(out.endsWith('"')).toBe(true);
    expect(out).toContain('{alpha + beta + gamma + delta}');
  });
});

describe('EPSIL FORMATTER — fancySymbols spacing', () => {
  const INFIX = '\u205f'; // Medium Mathematical Space around infix operators
  const REL = '\u2005'; // Four-Per-Em Space around relational operators
  const SEP = '\u2009'; // Thin Space after separators

  test('infix operator uses the fancy surrounding space', () => {
    expect(serializeEpsil(['Add', 'a', 'b'], { fancySymbols: true })).toBe(
      `a${INFIX}+${INFIX}b`
    );
    expect(
      serializeEpsil(['Multiply', 'a', 'b'], { fancySymbols: true })
    ).toBe(`a${INFIX}×${INFIX}b`);
  });

  test('relational operator uses the fancy relational space + glyph', () => {
    expect(
      serializeEpsil(['LessEqual', 'a', 'b'], { fancySymbols: true })
    ).toBe(`a${REL}⩽${REL}b`);
  });

  test('separator uses the fancy thin space', () => {
    expect(serializeEpsil(['List', 1, 2], { fancySymbols: true })).toBe(
      `[1,${SEP}2]`
    );
  });

  test('fancy spacing survives wrapping at a small margin', () => {
    const out = serializeEpsil(['List', 'aa', 'bb', 'cc', 'dd', 'ee'], {
      fancySymbols: true,
      margin: 8,
      softMargin: 5,
    });
    // Wrapped, but the thin separator space that used to dangle at the end of
    // each item line is now trimmed (see the trailing-whitespace regression
    // below); the items and fences are intact.
    expect(out.split('\n')[0]).toBe('[');
    expect(out).toContain('aa,');
    expect(out).toContain('ee,');
  });
});

describe('EPSIL FORMATTER — no trailing whitespace', () => {
  // The stacked/wrapped layout used to leave the separator/operator padding
  // (a plain or "fancy" space) dangling before each line break. Assert every
  // line of a wrapped output is free of trailing whitespace, for both the
  // default and the fancySymbols spacing.
  const TRAILING = /[ \t\u2005\u2009\u205f]$/;

  test('default spacing: no line ends with whitespace when wrapped', () => {
    const out = serializeEpsil(['List', 1, 2, 3, 4, 5, 6, 7, 8], NARROW);
    expect(out).toContain('\n'); // actually wrapped
    for (const line of out.split('\n')) expect(TRAILING.test(line)).toBe(false);
  });

  test('fancySymbols spacing: no line ends with whitespace when wrapped', () => {
    const out = serializeEpsil(['List', 'aa', 'bb', 'cc', 'dd', 'ee'], {
      fancySymbols: true,
      margin: 8,
      softMargin: 5,
    });
    expect(out).toContain('\n'); // actually wrapped
    for (const line of out.split('\n')) expect(TRAILING.test(line)).toBe(false);
  });
});

describe('EPSIL FORMATTER — a wrapped operator chain has no dangling operator', () => {
  // An UNFENCED list (`fmt.list`) is an infix-operator chain, and its separator
  // is the operator itself. The wrapped layout used to emit the separator after
  // EVERY element, including the last — with no closing fence to absorb it, the
  // output ended in a dangling operator and did not re-parse at all
  // (`a +\nb + c +` → `unexpected-symbol "+"`). Fenced lists are unaffected: a
  // trailing `,` before `]` or `;` before `}` is legal and stays.
  const TRAILING_OPERATOR = /[-+*/%^&|<>=!]+$/;

  test('a wrapped Add chain ends with an operand, not an operator', () => {
    const out = serializeEpsil(
      ['Add', 'accumulator', 'someLongVariableName', 'x', 'y'],
      { margin: 30 }
    );
    expect(out).toContain('\n'); // actually wrapped
    expect(TRAILING_OPERATOR.test(out)).toBe(false);
  });

  test('the wrapped output re-parses', () => {
    for (const expr of [
      ['Add', 'accumulator', 'someLongVariableName', 'x', 'y'],
      ['Multiply', 'alpha', 'betaLongName', 'gammaName', 'd'],
      ['And', 'firstCondition', 'secondCondition', 'thirdCondition'],
    ] as MathJsonExpression[]) {
      const out = serializeEpsil(expr, { margin: 25 });
      expect(out).toContain('\n');
      const [, diagnostics] = parseEpsil(out);
      expect(diagnostics).toEqual([]);
    }
  });

  test('a fenced list keeps its trailing separator (which re-parses)', () => {
    const out = serializeEpsil(['List', 1, 2, 3, 4, 5, 6, 7, 8], NARROW);
    expect(out.split('\n').slice(-2)[0].trim()).toBe('8,');
    expect(parseEpsil(out)[1]).toEqual([]);
  });
});

describe('EPSIL FORMATTER — the `if` block form stacks conventionally', () => {
  // A `StackBlock` aligns continuation lines to the column where the stack
  // BEGINS. Handing the branches to `fencedList` anchors the body at the `{`,
  // which for a statement block staircases it far to the right. The block form
  // instead builds an outer stack anchored at the `if`, so the body sits one
  // indent in and the closing braces line up under the `if`.
  const longBody: MathJsonExpression = [
    'Block',
    ['Assign', 'accumulator', ['Add', 'accumulator', 'someLongVariableName']],
    ['Multiply', 'accumulator', 2],
  ];

  test('a long if/else stacks with a 2-space body indent', () => {
    const out = serializeEpsil([
      'If',
      ['Greater', 'someLongVariableName', 0],
      longBody,
      ['Block', 0],
    ]);
    expect(out.split('\n')).toEqual([
      'if someLongVariableName > 0 {',
      '  accumulator := accumulator + someLongVariableName',
      '  accumulator * 2',
      '} else {',
      '  0',
      '}',
    ]);
  });

  test('an else-if chain keeps every clause at the same column', () => {
    const out = serializeEpsil([
      'If',
      ['Greater', 'n', 0],
      longBody,
      ['If', ['Less', 'n', 0], ['Block', ['Negate', 'n']], ['Block', 0]],
    ]);
    const heads = out.split('\n').filter((l) => /^[^ ]/.test(l));
    expect(heads).toEqual(['if n > 0 {', '} else if n < 0 {', '} else {', '}']);
  });

  test('a nested if indents one level per depth', () => {
    const out = serializeEpsil(
      [
        'If',
        'outerCondition',
        [
          'Block',
          [
            'If',
            'innerCondition',
            ['Block', ['Assign', 'x', 1], ['Add', 'x', 1]],
            ['Block', 2],
          ],
        ],
        ['Block', 3],
      ],
      { margin: 30 }
    );
    expect(out.split('\n')).toEqual([
      'if outerCondition {',
      '  if innerCondition {',
      '    x := 1',
      '    x + 1',
      '  } else {',
      '    2',
      '  }',
      '} else {',
      '  3',
      '}',
    ]);
  });

  test('a short if still fits on one line', () => {
    expect(serializeEpsil(['If', 'c', ['Block', 1], ['Block', 2]])).toBe(
      'if c {1} else {2}'
    );
  });

  // `do { … }` is the other keyword-introduced statement block and gets the
  // same layout: anchored at the keyword, not at the brace.
  test('a nested do-block stacks under its keyword', () => {
    const out = serializeEpsil(
      [
        'someFunctionName',
        ['Block', ['Assign', 'x', 1], ['Add', 'x', 1], ['Multiply', 'x', 2]],
      ],
      // 26, not 24: the assignment serializes as `:=`, one column wider than
      // the old bare `=`, and at this indent a 24 margin wraps it — which
      // would test the wrap rather than the do-block indentation this test is
      // about. The expression is still far too wide to fit on one line.
      { margin: 26 }
    );
    expect(out.split('\n')).toEqual([
      'someFunctionName(do {',
      '                   x := 1',
      '                   x + 1',
      '                   x * 2',
      '                 })',
    ]);
    expect(parseEpsil(out)[1]).toEqual([]);
  });

  test('every stacked layout re-parses', () => {
    for (const margin of [80, 30, 24]) {
      const out = serializeEpsil(
        ['If', 'condition', longBody, ['Block', 0]],
        { margin }
      );
      expect(parseEpsil(out)[1]).toEqual([]);
    }
  });
});

describe('EPSIL FORMATTER — string literals keep interior spaces', () => {
  // The trailing-whitespace trim operates only at stacked-fragment ends. A
  // string literal is always emitted as a single inline `"…"` block (interior
  // line breaks are escaped to `\n`), so spaces at the end of a line inside a
  // `"""` multi-line literal must survive serialization and a round-trip.
  test('spaces before an escaped newline are preserved', () => {
    const [value] = parseEpsil('"""\nhello   \nworld\n"""');
    // The multi-line literal keeps the three spaces at the end of the first
    // interior line.
    expect((operand(value, 1) as { str: string }).str).toBe('hello   \nworld');

    const out = serializeEpsil(value);
    expect(out).toBe('"hello   \\nworld"');

    // Round-trip: re-parsing the serialized literal yields the same string.
    const [reparsed] = parseEpsil(out);
    expect((operand(reparsed, 1) as { str: string }).str).toBe('hello   \nworld');
  });
});

describe('EPSIL FORMATTER — time is not exponential in nesting depth', () => {
  // Regression test for issue #379. A `ChoiceBlock` asks each alternative
  // for its cost, then asks the chosen one again for its next column and its
  // text, and the same child block appears in more than one alternative.
  // Before the formatter cached these queries for each starting column, each
  // level of nesting multiplied the work by about 3.6: a chain of 8 nested
  // `Add` took more than 3 seconds, and a chain of 10 took about 40 seconds.
  // With the cache, a chain of 10 takes about a millisecond.
  //
  // The depth is 10 and not larger on purpose. Serialization is synchronous,
  // so jest cannot stop it at a timeout: if the exponential time came back, a
  // deeper chain would block the test run for hours instead of failing. At
  // depth 10 a regression makes each test run for about a minute and then
  // fail on the 5-second limit. The test timeout is larger than that minute,
  // so that the limit, and not the timeout, reports the failure.
  function chain(op: string, depth: number): MathJsonExpression {
    let node: MathJsonExpression = 'x';
    for (let i = 0; i < depth; i++) node = [op, node, 'y'];
    return node;
  }

  test.each(['Add', 'Multiply', 'List', 'f'])(
    'a 10-deep %s chain serializes quickly and round-trips',
    (op) => {
      const expr = chain(op, 10);
      const start = Date.now();
      const wide = serializeEpsil(expr);
      const narrow = serializeEpsil(expr, { margin: 20, softMargin: 12 });
      // The time depends on the load of the machine, so the limit is asserted
      // only in a `CE_PERF=1` run. The round-trip checks below do not depend
      // on time.
      if (process.env.CE_PERF === '1')
        expect(Date.now() - start).toBeLessThan(5000);
      for (const out of [wide, narrow]) {
        const [reparsed] = parseEpsil(out);
        expect(serializeEpsil(reparsed)).toBe(wide);
      }
    },
    300_000
  );

  test('a 10-deep Add chain wraps at a narrow margin', () => {
    expect(serializeEpsil(chain('Add', 10))).toBe(
      'x + y + y + y + y + y + y + y + y + y + y'
    );
    expect(
      serializeEpsil(chain('Add', 10), { margin: 20, softMargin: 12 })
    ).toBe('x + y + y + y + y +\ny + y + y + y + y + y');
  }, 300_000);
});

describe('EPSIL FORMATTER — stack frames for each level of nesting', () => {
  // A query of a block (`cost()`, `nextCol()`) recurses into its children,
  // so the depth of nesting that the formatter accepts before "Maximum call
  // stack size exceeded" is the size of the stack divided by the frames that
  // a level adds. A callback in a query (a `compute` function given to the
  // cache, `reduce`, `forEach`) adds frames: with them, a chain of 140 nested
  // function applications overflowed the stack in a new Jest worker. The
  // frame count, unlike the depth at which the stack overflows, does not
  // depend on the state of the JIT or on the load of the machine.

  /** A leaf that records the deepest stack from which it is queried. */
  class ProbeBlock extends FormattingBlock {
    maxFrames = 0;
    private record(): void {
      const frames = new Error().stack!.split('\n').length;
      if (frames > this.maxFrames) this.maxFrames = frames;
    }
    debug(): string {
      return 'Probe';
    }
    serialize(_offset: number): string {
      this.record();
      return 'x';
    }
    nextCol(offset: number): number {
      this.record();
      return offset + 1;
    }
    cost(_offset: number): number {
      this.record();
      return 0;
    }
  }

  function framesPerLevel(
    nest: (fmt: Formatter, inner: FormattingBlock) => FormattingBlock
  ): number {
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = Infinity;
    try {
      const frames = (depth: number): number => {
        const fmt = new Formatter();
        const leaf = new ProbeBlock(fmt);
        let block: FormattingBlock = leaf;
        for (let i = 0; i < depth; i++) block = nest(fmt, block);
        block.serialize(0);
        return leaf.maxFrames;
      };
      return (frames(20) - frames(10)) / 10;
    } finally {
      Error.stackTraceLimit = limit;
    }
  }

  test('a choice between a line and a stack adds 3 frames', () => {
    // `ChoiceBlock.choice()` → `LineBlock.cost()` → `ChoiceBlock.cost()`
    expect(
      framesPerLevel(
        (fmt, inner) =>
          new ChoiceBlock(
            fmt,
            new LineBlock(fmt, fmt.text('('), inner),
            new StackBlock(fmt, fmt.text('('), inner)
          )
      )
    ).toBe(3);
  });

  test('a wrap adds 3 frames', () => {
    // `WrapBlock.serialize()` → `StackBlock.serialize()` →
    // `LineBlock.serialize()`, the blocks of its solution
    expect(
      framesPerLevel((fmt, inner) => new WrapBlock(fmt, fmt.text('('), inner))
    ).toBe(3);
  });
});

describe('EPSIL FORMATTER — deep indentation', () => {
  // Each level applies a function literal, whose body aligns under the open
  // parenthesis, and holds the next level in a call of a function with a
  // name of 61 characters, whose argument aligns under its open parenthesis.
  // A level indents by about 55 columns, so at depth 40 a line starts past
  // column 2000. The formatter recurses for each level, and the depth stays
  // far from the limit of the call stack: a chain of the same structure with
  // a short function name overflows between 240 and 280 levels in a new Jest
  // worker.
  const LONG_NAME = 'f' + '_long'.repeat(12);
  function chain(depth: number): MathJsonExpression {
    let node: MathJsonExpression = ['Add', 'x0', 1];
    for (let i = depth; i >= 1; i--) {
      const v = `variable${i}`;
      node = [
        'Apply',
        ['Function', ['List', [LONG_NAME, node], ['Multiply', v, v], 'z'], v],
        ['Add', `x${i}`, ['Multiply', 2, `y${i}`]],
      ];
    }
    return node;
  }

  test('a 40-deep application chain indents past column 2000', () => {
    const lines = serializeEpsil(chain(40)).split('\n');
    expect(Math.max(...lines.map(leadingSpaces))).toBeGreaterThan(2000);
    for (const line of lines) expect(/[ \t]$/.test(line)).toBe(false);
  });

  // A `/[…]+$/` regex retries from every space of a run of indentation, which
  // is quadratic: 0.5 s on a run of 40,000 spaces in Node.js, so about 6
  // minutes on this run of 1,000,000. A scan back from the end does not look
  // inside the run. The time bound is a hang guard: far above the time of the
  // work and above a stall of a worker in a full run, and far below the
  // quadratic time. The test timeout is larger than the quadratic time, so
  // that the limit, and not the timeout, reports the failure.
  test('the trim does not look inside a run of indentation', () => {
    const fmt = new Formatter();
    const text = 'a\n' + ' '.repeat(1_000_000) + 'b';
    const stack = new StackBlock(fmt, fmt.text(text + '  '));
    const start = Date.now();
    expect(stack.serialize(0)).toBe(text);
    expect(Date.now() - start).toBeLessThan(30_000);
  }, 900_000);

  test('the output round-trips', () => {
    const out = serializeEpsil(chain(20));
    const [reparsed] = parseEpsil(out);
    expect(serializeEpsil(reparsed)).toBe(out);
  });
});

describe('EPSIL FORMATTER — a partial `cost` option', () => {
  const expr: MathJsonExpression = [
    'List',
    ...Array.from({ length: 30 }, (_, i) => i + 1000),
  ];

  test('overrides only the costs it names', () => {
    expect(serializeEpsil(expr, { ...NARROW, cost: { linebreak: 2 } })).toBe(
      serializeEpsil(expr, NARROW)
    );
  });

  test('a large line break cost keeps the list on one line', () => {
    const out = serializeEpsil(expr, { cost: { linebreak: 1000 } });
    expect(out.split('\n').length).toBe(1);
    expect(serializeEpsil(expr).split('\n').length).toBeGreaterThan(1);
  });
});

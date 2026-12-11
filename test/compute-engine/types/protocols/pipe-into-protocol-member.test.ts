import { ComputeEngine } from '../../../../src/compute-engine';
import {
  executeEpsil,
  executeEpsilAsync,
} from '../../../../src/epsil/execute-epsil';

// A value piped into a call of a function member of a protocol by its bare
// name (`g |> tint(2)`). The function that a protocol installs under the name
// of a member declares every parameter as `any`, so its signature does not
// say where the piped value goes. The pipe completes the call for the
// function that the call reaches: the piped value is the receiver of the
// member when its type conforms, and it takes the parameter that the library
// function gives it when the member has the name of a library function and
// the type does not conform.
//
// Protocols are engine-global, so each program runs on its own engine.

const GRID = `protocol GridOps {
  function tint(self: Self, c: integer) -> integer
  function paint(self: Self, c: any) -> integer
  function blend(self: Self, other: Self) -> integer
  function stroke(self: Self, c: integer = 7) -> integer
}
type Grid = tuple<width: integer, cells: list> is GridOps {
  function tint(self: Grid, c: integer) -> integer { self.width + c }
  function paint(self: Grid, c: any) -> integer { self.width + c }
  function blend(self: Grid, other: Grid) -> integer { 10 * self.width + other.width }
  function stroke(self: Grid, c: integer = 7) -> integer { self.width + c }
}
function shade(self: Grid, c: integer) -> integer { self.width + c }
`;

// Members with the names of the library functions `take`, `filter`, `map`
// and `fill`.
const STACK = `protocol StackOps {
  function take(self: Self, n: integer) -> integer
  function filter(self: Self, f: any) -> integer
  function map(self: Self, f: any) -> integer
  function fill(self: Self, c: any) -> integer
}
type Stack = tuple<depth: integer, cells: list> is StackOps {
  function take(self: Stack, n: integer) -> integer { self.depth + n }
  function filter(self: Stack, f: any) -> integer { self.depth }
  function map(self: Stack, f: any) -> integer { self.depth + 100 }
  function fill(self: Stack, c: any) -> integer { self.depth * c }
}
`;

/** The value of `program` after `prelude` on a new engine, and the codes of
 * the diagnostics of the run. */
function run(prelude: string, program: string): [string, string[]] {
  const ce = new ComputeEngine();
  const result = executeEpsil(ce, prelude + program);
  return [
    String(result.value),
    result.diagnostics.map((d) =>
      Array.isArray(d.message) ? String(d.message[0]) : String(d.message)
    ),
  ];
}

/** The value of `program`, which must run with no diagnostic. */
function value(prelude: string, program: string): string {
  const [result, diagnostics] = run(prelude, program);
  expect(diagnostics).toEqual([]);
  return result;
}

describe('A VALUE PIPED INTO A MEMBER OF ITS TYPE', () => {
  test('is the receiver of the member', () => {
    expect(value(GRID, 'Grid(1, []) |> tint(2)')).toBe('3');
    // The same call written in the other ways.
    expect(value(GRID, 'Grid(1, []).tint(2)')).toBe('3');
    expect(value(GRID, 'tint(Grid(1, []), 2)')).toBe('3');
    expect(value(GRID, 'Grid(1, []) |> tint(_, 2)')).toBe('3');
    // A function with the parameters of the member.
    expect(value(GRID, 'Grid(1, []) |> shade(2)')).toBe('3');
  });

  test('is the receiver in a function given to `map`', () => {
    const grids = '[Grid(1, []), Grid(2, [])]';
    expect(value(GRID, `${grids} |> map(g => g |> tint(2))`)).toBe('[3,4]');
    expect(value(GRID, `${grids} |> map(g => tint(g, 2))`)).toBe('[3,4]');
    expect(value('', '[[1, 2, 3], [4, 5, 6]] |> map(r => r |> take(2))')).toBe(
      '[[1,2],[4,5]]'
    );
  });

  test('is the receiver when another parameter is declared `any`', () => {
    expect(value(GRID, 'Grid(1, []) |> paint(2)')).toBe('3');
  });

  test('is the receiver when another parameter has its type', () => {
    // `g |> blend(h)` is `g.blend(h)`.
    expect(value(GRID, 'Grid(1, []) |> blend(Grid(2, []))')).toBe('12');
    expect(value(GRID, 'Grid(1, []).blend(Grid(2, []))')).toBe('12');
  });

  test('gives the pipe the type of the member call', () => {
    expect(value(GRID, 'let k: integer = Grid(1, []) |> tint(2)\nk')).toBe('3');
    const [, diagnostics] = run(
      GRID,
      'let k: string = Grid(1, []) |> tint(2)\nk'
    );
    expect(diagnostics).toEqual(['static-type-error']);
  });

  test('reports a written argument of the wrong type as the direct call does', () => {
    const [piped] = run(GRID, 'Grid(1, []) |> tint("a")');
    const [direct] = run(GRID, 'tint(Grid(1, []), "a")');
    expect(piped).toBe(direct);
    expect(piped).toContain('incompatible-type');
  });

  test('a call that is complete without the piped value is not rewritten', () => {
    // `stroke(2)` has every required argument: the pipe applies its value.
    const [result] = run(GRID, 'Grid(1, []) |> stroke(2)');
    expect(result).toContain('protocol-implementation-missing');
    expect(value(GRID, 'Grid(1, []) |> stroke()')).toBe('8');
    expect(value(GRID, 'Grid(1, []) |> stroke')).toBe('8');
  });

  test('two protocols declare the member with different numbers of parameters', () => {
    const prelude = `protocol A {
  function tint(self: Self, c: integer) -> integer
}
protocol B {
  function tint(self: Self) -> integer
}
type Grid = tuple<width: integer, cells: list> is A {
  function tint(self: Grid, c: integer) -> integer { self.width + c }
}
type Dot = tuple<r: integer> is B {
  function tint(self: Dot) -> integer { self.r }
}
`;
    // The call is completed for the protocol of the piped value: `tint(2)`
    // is complete for `B` only, and a `Grid` does not conform to `B`.
    expect(value(prelude, 'Grid(1, []) |> tint(2)')).toBe('3');
    expect(value(prelude, 'Dot(4) |> tint')).toBe('4');
  });

  test('a member that the host declares, through MathJSON', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Shifted', {
      functions: { shift: '(self: Self, c: integer) -> integer' },
    });
    // Only a string has the member: `shift(2, "a")` has no implementation.
    ce.declareProtocolImplementation('string', 'Shifted', {
      functions: { shift: (_self, c) => c.re + 100 },
    });
    const pipe = ce.box(['Pipe', { str: 'a' }, ['shift', 2]]);
    expect(pipe.evaluate().toString()).toBe('102');
    expect(pipe.type.toString()).toBe('integer');
  });
});

describe('A VALUE OF UNKNOWN TYPE PIPED INTO A MEMBER', () => {
  // A parameter with no declared type has no static type. The evaluation of
  // the pipe places it by the value that it receives.
  test('is the receiver when no library function has the name', () => {
    expect(
      value(GRID, 'function recolor(g) { g |> tint(2) }\nrecolor(Grid(1, []))')
    ).toBe('3');
    expect(
      value(
        GRID,
        'function recolor(g, c) { g |> paint(c) }\nrecolor(Grid(1, []), 2)'
      )
    ).toBe('3');
    expect(
      value(
        GRID,
        'function mix(g, h) { g |> blend(h) }\nmix(Grid(1, []), Grid(2, []))'
      )
    ).toBe('12');
  });

  test('takes the parameter of the library function when one has the name', () => {
    // `g |> fill(2)` is `fill(g, 2)` for the library function too, so the
    // member serves a conforming value.
    expect(
      value(STACK, 'function twice(s) { s |> fill(2) }\ntwice(Stack(3, []))')
    ).toBe('6');
    expect(value(STACK, 'function twice(s) { s |> fill(2) }\ntwice(5)')).toBe(
      '[5,5]'
    );
  });

  test('a parameter is placed by the value it receives (CE-1973)', () => {
    // `map` takes its collection last, so the type of the parameter alone
    // would place `s` after the callback. The pipe reads the value of the
    // parameter: a `Stack` is the receiver of the member, as with a
    // declared type or `s.map(f)`, and a list is the collection of the
    // library function.
    const program = 'function f(s) { s |> map(k => 2 * k) }\n';
    expect(value(STACK, program + 'f(Stack(1, []))')).toBe('101');
    expect(value(STACK, program + 'f([1, 2])')).toBe('[2,4]');
    expect(value('', program + 'f([1, 2])')).toBe('[2,4]');
    expect(
      value(STACK, 'function f(s: Stack) { s |> map(k => k) }\nf(Stack(1, []))')
    ).toBe('101');
    expect(
      value(STACK, 'function f(s) { s.map(k => k) }\nf(Stack(1, []))')
    ).toBe('101');
    // A value of a type that conforms to no protocol of a member with no
    // library function of its name is not the receiver, as when it is
    // piped directly (`2 |> tint(Grid(1, []))`).
    expect(value(GRID, 'function r(g) { g |> tint(Grid(1, [])) }\nr(2)')).toBe(
      '3'
    );
  });

  test('an element or a call is placed by its value (CE-2335)', () => {
    // The type of `s[1]` and of `same(s)` is not decided, and they are not
    // names: the pipe evaluates them once and places the value.
    const same = 'function same(x) { x }\n';
    const element = 'function f(s) { s[1] |> map(k => 2 * k) }\n';
    expect(value(STACK, element + 'f([Stack(1, [])])')).toBe('101');
    expect(value(STACK, element + 'f([[1, 2]])')).toBe('[2,4]');
    const call = same + 'function f(s) { same(s) |> map(k => 2 * k) }\n';
    expect(value(STACK, call + 'f(Stack(1, []))')).toBe('101');
    expect(value(STACK, call + 'f([1, 2])')).toBe('[2,4]');
    // `take` evaluates its arguments, as the member does.
    const take = same + 'function f(s) { same(s) |> take(2) }\n';
    expect(value(STACK, take + 'f(Stack(1, []))')).toBe('3');
    expect(value(STACK, take + 'f([5, 6, 7])')).toBe('[5,6]');
  });

  test('an element reaches a member that takes more arguments than its library function (CE-2335)', () => {
    // `floor(2)` is a complete call of the library function `floor`, which
    // takes one argument, and an incomplete call of the member.
    const box = `protocol Rounds {
  function floor(self: Self, n: integer) -> integer
}
type Box = tuple<w: integer> is Rounds {
  function floor(self: Box, n: integer) -> integer { self.w + n }
}
`;
    expect(value(box, 'function f(s) { s[1] |> floor(2) }\nf([Box(1)])')).toBe(
      '3'
    );
    expect(
      value(
        box,
        'function same(x) { x }\nfunction f(s) { same(s) |> floor(2) }\nf(Box(1))'
      )
    ).toBe('3');
    // Another protocol declares the member with one parameter: the value
    // selects the requirement of `Box`.
    const two =
      box +
      `protocol Floors {
  function floor(self: Self) -> integer
}
type Cell = tuple<v: integer> is Floors {
  function floor(self: Cell) -> integer { self.v }
}
`;
    expect(value(two, 'function f(s) { s[1] |> floor(2) }\nf([Box(1)])')).toBe(
      '3'
    );
  });

  test('a piped call with an effect is evaluated once (CE-2335)', () => {
    const bump = 'let n = 0\nfunction bump(s) scope { n = n + 1; s }\n';
    const map = bump + 'function f(s) scope { bump(s) |> map(k => 2 * k) }\n';
    expect(value(STACK, map + '[f(Stack(1, [])), n]')).toBe('[101,1]');
    expect(value(STACK, map + '[f([1, 2]), n]')).toBe('[[2,4],1]');
    const take = bump + 'function f(s) scope { bump(s) |> take(2) }\n';
    expect(value(STACK, take + '[f(Stack(1, [])), n]')).toBe('[3,1]');
    expect(value(STACK, take + '[f([5, 6, 7]), n]')).toBe('[[5,6],1]');
  });

  test('an element is placed by its value under evaluateAsync (CE-2335)', async () => {
    const ce = new ComputeEngine();
    const result = await executeEpsilAsync(
      ce,
      STACK +
        'function f(s) { s[1] |> map(k => k) }\n[f([Stack(1, [])]), f([[1, 2]])]'
    );
    expect(result.diagnostics).toEqual([]);
    expect(String(result.value)).toBe('[101,[1,2]]');
  });

  test('a later stage of a chain is given the value of the stage before it', () => {
    // A chain evaluates each stage in turn, so the stage `map(…)` places a
    // value whose type is decided: a `Stack` is the receiver of the member,
    // and a list is the collection of the library function.
    const same = 'function same(x) { x }\n';
    expect(
      value(
        STACK,
        same + 'function f(s) { s |> same |> map(k => k) }\nf(Stack(1, []))'
      )
    ).toBe('101');
    expect(
      value(
        STACK,
        same + 'function f(s: list) { s |> same |> map(k => 2 * k) }\nf([1, 2])'
      )
    ).toBe('[2,4]');
  });
});

describe('A VALUE PIPED INTO A MEMBER NAMED AS A LIBRARY FUNCTION', () => {
  const programs: [program: string, expected: string][] = [
    ['[1, 2, 3] |> take(2)', '[1,2]'],
    ['"abc" |> take(2)', '"ab"'],
    ['[1, 2, 3, 4] |> filter(k => k > 2)', '[3,4]'],
    ['[1, 2, 3] |> map(k => k * 2)', '[2,4,6]'],
    ['[5, 6, 7] |> take(2) |> map(k => k + 1)', '[6,7]'],
    ['3 |> fill(2)', '[2,2,2]'],
    ['[1, 2, 3] |> take(_, 2)', '[1,2]'],
    ['[1, 2, 3] |> std::take(2)', '[1,2]'],
    [
      'function firstTwo(xs: list) { xs |> take(2) }\nfirstTwo([7, 8, 9])',
      '[7,8]',
    ],
  ];

  test.each(programs)(
    'a value of another type calls the library function: %s',
    (program, expected) => {
      // The value without the protocol, then with it.
      expect(value('', program)).toBe(expected);
      expect(value(STACK, program)).toBe(expected);
    }
  );

  test('a value of a conforming type calls the member', () => {
    expect(value(STACK, 'Stack(1, []) |> take(2)')).toBe('3');
    expect(value(STACK, 'Stack(1, []) |> filter(k => k > 2)')).toBe('1');
    expect(value(STACK, 'Stack(1, []) |> map(k => k * 2)')).toBe('101');
    expect(value(STACK, 'Stack(2, []) |> fill(3)')).toBe('6');
    expect(value(STACK, 'let n: integer = Stack(1, []) |> take(2)\nn')).toBe(
      '3'
    );
  });
});

describe('A VALUE OF ANOTHER TYPE PIPED INTO A MEMBER', () => {
  // No library function has the name `tint`, and an integer conforms to no
  // protocol that declares it: the piped value is not the receiver. It takes
  // the last parameter, as it does in a function with untyped parameters.
  test('is not the receiver', () => {
    expect(value(GRID, '2 |> tint(Grid(1, []))')).toBe('3');
    const [result] = run(GRID, '5 |> tint(2)');
    expect(result).toContain('protocol-implementation-missing');
  });
});

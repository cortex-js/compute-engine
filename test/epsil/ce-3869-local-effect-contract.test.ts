import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil, executeEpsil } from '../../src/epsil';

//
// CE-3869: a `function` statement of a block or of a function body could
// break the effects that its literal states, and neither `epsil check` nor
// the run gave an error: such a statement makes a local of the block and
// installs no clause, so the effect contract was not checked. The run now
// refuses the statement with the error of a top-level definition, and the
// check reports it at the nested statement.
//

type Found = { code: string | undefined; text: string; line: number };

function found(
  source: string,
  diagnostics: readonly {
    code?: string;
    message: readonly unknown[];
    range: readonly number[];
  }[]
): Found[] {
  return diagnostics.map((d) => ({
    code: d.code,
    text: String(d.message[1]),
    line: source.slice(0, d.range[0]).split('\n').length,
  }));
}

function check(source: string): Found[] {
  return found(source, checkEpsil(new ComputeEngine(), source).diagnostics);
}

function run(source: string): { diagnostics: Found[]; value: string } {
  const result = executeEpsil(new ComputeEngine(), source);
  return {
    diagnostics: found(source, result.diagnostics),
    value: String(result.value),
  };
}

const refused = (label: string, line: number): Found => ({
  code: 'incompatible-type',
  text: `expected \`pure effects\`, got \`${label} effects\``,
  line,
});

const REFUSED_VALUE =
  'Error(ErrorCode("incompatible-type", "pure effects", "random effects"))';

describe('CE-3869: A LOCAL FUNCTION THAT BREAKS THE EFFECTS IT STATES', () => {
  test('the witness in a block', () => {
    const source = `do {
  function bad() pure -> real { random() }
  bad()
}`;
    expect(check(source)).toEqual([refused('random', 2)]);
    expect(run(source)).toEqual({
      diagnostics: [refused('random', 2)],
      value: REFUSED_VALUE,
    });
  });

  test('the witness in a function body', () => {
    const source = `function outer() { function bad() pure -> real { random() }; bad() }
outer()`;
    expect(check(source)).toEqual([refused('random', 1)]);
    expect(run(source)).toEqual({
      diagnostics: [refused('random', 1)],
      value: REFUSED_VALUE,
    });
  });

  test('the same definition at the top level', () => {
    const source = 'function bad() pure -> real { random() }\nbad()';
    expect(check(source)).toEqual([refused('random', 1)]);
  });

  test.each([
    [
      'a call of a local function with a `random` contract',
      'do {\n  function u() random -> real { random() }\n  function bad() pure -> real { u() }\n  bad()\n}',
      'random',
      3,
    ],
    [
      'a call of a local function defined later',
      'do {\n  function bad() pure -> real { u() }\n  function u() -> real { random() }\n  bad()\n}',
      'random',
      2,
    ],
    [
      'a write of a local of the block',
      'do {\n  let c = 0\n  function inc() pure { c = c + 1 }\n  inc()\n  c\n}',
      'scope',
      3,
    ],
    [
      'a call of a parameter with a `random` contract',
      'function outer(h: () random -> real) {\n  function bad() pure -> real { h() }\n  bad()\n}\n1',
      'random',
      2,
    ],
    [
      'a loop body',
      'for i in 1..3 {\n  function bad() pure -> real { random() }\n  bad()\n}',
      'random',
      2,
    ],
    [
      'a call of a top-level function defined later',
      'function outer() {\n  function bad() pure -> real { g() }\n  bad()\n}\nfunction g() -> real { random() }\nouter()',
      'random',
      2,
    ],
    [
      'a block in a function literal',
      'let f = (x) => do {\n  function bad() pure -> real { random() }\n  bad() + x\n}\nf(1)',
      'random',
      2,
    ],
    [
      'a block that initializes a `let`',
      'let x = do {\n  function bad() pure -> real { random() }\n  bad()\n}\nx',
      'random',
      2,
    ],
    [
      'a case of a `match`',
      'match 1 {\n  _ => {\n    function bad() pure -> real { random() }\n    bad()\n  }\n}',
      'random',
      3,
    ],
    [
      'a member of a conformance',
      'protocol Summable { function total(self: Self) -> number }\ntype Box = object{n: integer} is Summable {\n  function total(self: Self) -> number {\n    function bad() pure -> real { random() }\n    bad() + self.n\n  }\n}\ntotal(Box(n: 5))',
      'random',
      4,
    ],
    [
      'a statement that is not the last one',
      'do {\n  function bad() pure -> real { random() }\n  2\n}\n3',
      'random',
      2,
    ],
  ])('%s', (_, source, label, line) => {
    expect(check(source)).toEqual([refused(label, line)]);
    expect(run(source).diagnostics).toEqual([refused(label, line)]);
  });

  test('two local functions with the same refusal give two errors', () => {
    const source = `function outer() {
  function a() pure -> real { random() }
  function b() pure -> real { random() }
  1
}`;
    expect(check(source)).toEqual([refused('random', 2), refused('random', 3)]);
  });

  test('a body that breaks its contract only by a write to a constant', () => {
    const source = `const k = [1, 2]
do {
  function w() pure -> real { k[1] = 5; 1.0 }
  w()
}`;
    expect(check(source)).toEqual([
      {
        code: 'constant-assignment',
        text: 'cannot assign a value to the constant `k`',
        line: 3,
      },
    ]);
  });

  test.each([
    [
      'a contract that covers the body',
      'do {\n  function ok() random -> real { random() }\n  ok() < 2\n}',
      '"True"',
    ],
    [
      'a declared `scope` effect',
      'do {\n  let c = 0\n  function inc() scope { c = c + 1 }\n  inc()\n  c\n}',
      '1',
    ],
    [
      'no stated effects',
      'do {\n  let c = 0\n  function inc() { c = c + 1 }\n  inc()\n  c\n}',
      '1',
    ],
    [
      'a pure local function that calls itself',
      'do {\n  function fact(n: integer) pure -> integer { if n <= 1 { 1 } else { n * fact(n - 1) } }\n  fact(5)\n}',
      '120',
    ],
    [
      'a pure local function that calls a pure local function',
      'do {\n  function u() -> real { 1.5 }\n  function ok() pure -> real { u() }\n  ok()\n}',
      '1.5',
    ],
    [
      'a pure local function of a function body, called twice',
      'function outer(n) { function sq(x) pure -> real { x * x }; sq(n) }\nouter(3) + outer(4)',
      '25',
    ],
  ])('no error: %s', (_, source, value) => {
    expect(check(source)).toEqual([]);
    expect(run(source)).toEqual({ diagnostics: [], value });
  });
});

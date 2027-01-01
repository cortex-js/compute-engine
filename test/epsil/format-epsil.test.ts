import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parseFormatArguments, CliUsageError } from '../../src/cli/arguments';
import { main, type CliIo } from '../../src/cli/main';
import { formatEpsil } from '../../src/epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';

/** The formatted text of `source`; fails the test when it is not formatted. */
function format(source: string, margin?: number): string {
  const result = formatEpsil(source, { margin });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.text;
}

describe('formatEpsil: the style', () => {
  test('arrow bodies and dictionary values have distinct spacing', () => {
    expect(format('x=>{2}')).toBe('x => { 2 }\n');
    expect(format('x ⇒ {2}')).toBe('x ⇒ { 2 }\n');
    expect(format('x=>({v:x+1,z:-2})')).toBe('x => ({v: x + 1, z: -2})\n');
    expect(format('p && !q')).toBe('p && !q\n');
  });

  test('spaces around operators: `^` and `..` tight, the others spaced', () => {
    expect(
      format(
        'fold((acc, k) => acc + 1/k, 0, 1..10)\nh(x) = x^2 + 2*x + 1\nlet mid = (lo + hi)/2'
      )
    ).toBe(
      'fold((acc, k) => acc + 1 / k, 0, 1..10)\nh(x) = x^2 + 2 * x + 1\nlet mid = (lo + hi) / 2\n'
    );
    expect(format('let y = x ^ 2 + 1 .. 3')).toBe('let y = x^2 + 1..3\n');
  });

  test('a compound unit written tight after a pipe stays tight', () => {
    expect(format('let v = 36 km/h|>m/s')).toBe('let v = 36 km/h |> m/s\n');
    expect(format('h ~> W/(m^2*K) |> print')).toBe('h ~> W/(m^2*K) |> print\n');
    expect(format('f |> kg*m/s^2 == 1 N')).toBe('f |> kg*m/s^2 == 1 N\n');
    // Written with spaces, and names that are not units: the usual spacing.
    expect(format('v |> m / s')).toBe('v |> m / s\n');
    expect(format('xs |> a/b')).toBe('xs |> a / b\n');
    expect(format('xs |> m/b')).toBe('xs |> m / b\n');
  });

  test('a unit written as a string after a pipe formats to itself', () => {
    for (const source of [
      'q |> "min"\n',
      'q |> "km/h" |> quantityMagnitude\n',
      '[30 s, 60 s] |> sum |> "gal/min"\n',
    ])
      expect(format(source)).toBe(source);
  });

  test('the index of an assignment target is spaced as any expression', () => {
    expect(format('let L = [0, 0]\nL[2*1] = L[2*1] + 2*1')).toBe(
      'let L = [0, 0]\nL[2 * 1] = L[2 * 1] + 2 * 1\n'
    );
    expect(
      format(
        'C[b*(n + 1) + bin + 1] = C[b*(n + 1) + bin + 1] + 1\na.b[i+1] = 2\nM[i+1][j*2] += 1\nM[i+1, j*2] := 1'
      )
    ).toBe(
      'C[b * (n + 1) + bin + 1] = C[b * (n + 1) + bin + 1] + 1\na.b[i + 1] = 2\nM[i + 1][j * 2] += 1\nM[i + 1, j * 2] := 1\n'
    );
    expect(format('let x: list<real> = [1]')).toBe('let x: list<real> = [1]\n');
  });

  test('`^` touches a prefix `-` that the lexer splits off', () => {
    expect(format('[[1, 2], [3, 4]] ^ -1')).toBe('[[1, 2], [3, 4]]^-1\n');
  });

  test('`^` against an operator that would join it keeps its spaces', () => {
    expect(format('x! ^ -2')).toBe('x! ^ -2\n');
    expect(format('a ^ +b')).toBe('a ^ +b\n');
    expect(format('2 ^ !-b')).toBe('2 ^ !-b\n');
    expect(format('x ^ -!b')).toBe('x ^ -!b\n');
  });

  test('`epsil fix` writes a power with a negative exponent tight (CE-3778)', () => {
    expect(format('let f = 2^-4\nlet g = x^-k')).toBe(
      'let f = 2^-4\nlet g = x^-k\n'
    );
    expect(format('let f = 2 ^ -4\nlet g = x ^ -k')).toBe(
      'let f = 2^-4\nlet g = x^-k\n'
    );
  });

  test('a list of literals fills its lines; a list of calls has one per line', () => {
    expect(
      format(
        'let table = [(1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"), (90, "XC"), (50, "L"), (40, "XL"), (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I")]\n' +
          '(acronym("Portable Network Graphics"), acronym("Complementary metal-oxide semiconductor"), acronym("Ruby on Rails"))'
      )
    ).toBe(
      [
        'let table = [',
        '  (1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"), (90, "XC"),',
        '  (50, "L"), (40, "XL"), (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I"),',
        ']',
        '(',
        '  acronym("Portable Network Graphics"),',
        '  acronym("Complementary metal-oxide semiconductor"),',
        '  acronym("Ruby on Rails"),',
        ')',
        '',
      ].join('\n')
    );
  });

  test('the last argument of a call, a list or a function with a body, opens on the line of the call', () => {
    expect(
      format(
        'map(isValidIsbn, ["3-598-21508-8", "3-598-21508-9", "3-598-21507-X", "3598215088", "3-598-2X507-9"])'
      )
    ).toBe(
      [
        'map(isValidIsbn, [',
        '  "3-598-21508-8", "3-598-21508-9", "3-598-21507-X", "3598215088",',
        '  "3-598-2X507-9",',
        '])',
        '',
      ].join('\n')
    );
    expect(
      format(
        'any(1..(length(ds) - 1), i => do { let lo = fromDigits(drop(ds, i)); lo > 0 && fromDigits(take(ds, i)) + lo == n })'
      )
    ).toBe(
      [
        'any(1..(length(ds) - 1), i => do {',
        '  let lo = fromDigits(drop(ds, i))',
        '  lo > 0 && fromDigits(take(ds, i)) + lo == n',
        '})',
        '',
      ].join('\n')
    );
    // When the call up to the list does not fit, the arguments break as usual
    // (here they are literals, so they fill the line).
    expect(
      format(
        'someVeryLongFunctionName(anArgumentWithALongName, anotherArgumentWithALongName, [1, 2])'
      )
    ).toBe(
      [
        'someVeryLongFunctionName(',
        '  anArgumentWithALongName, anotherArgumentWithALongName, [1, 2],',
        ')',
        '',
      ].join('\n')
    );
    // A comment inside the body does not change the layout; a comment
    // between the arguments does.
    expect(
      format('map(xs, x => do {\n  // note\n  let y = x + 1\n  y * 2\n})')
    ).toBe('map(xs, x => do {\n  // note\n  let y = x + 1\n  y * 2\n})\n');
    expect(
      format('map(xs, // the values\n  x => do { let y = x + 1; y * 2 })')
    ).toBe(
      [
        'map(',
        '  xs, // the values',
        '  x => do {',
        '    let y = x + 1',
        '    y * 2',
        '  },',
        ')',
        '',
      ].join('\n')
    );
    // Parameters that do not fit on the line of the call: no hug.
    expect(
      format(
        'let r = map(xs, (aaaaaaaaaaaaaaaaaaaaaa, bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb) => do { let y = 1; y })'
      )
    ).toMatch(/^let r = map\(\n  xs,\n/);
    // A body that is not the block itself: no hug.
    expect(
      format(
        'f(xs, x => x + do { let y = 1; let zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz = 2; y })'
      )
    ).toMatch(/^f\(\n  xs,\n/);
    // Two lists: neither opens on the line of the call.
    expect(
      format(
        'zip(["aaaaaaaa", "bbbbbbbbbb", "cccccccccc"], ["dddddddddd", "eeeeeeeeee", "ffffffffff"])'
      )
    ).toBe(
      [
        'zip(',
        '  ["aaaaaaaa", "bbbbbbbbbb", "cccccccccc"],',
        '  ["dddddddddd", "eeeeeeeeee", "ffffffffff"],',
        ')',
        '',
      ].join('\n')
    );
  });

  test('a long right side of `=` moves to the next line when it fits there', () => {
    expect(
      format(
        'let distanceInMeters = sqrt((p.x - q.x)^2 + (p.y - q.y)^2 + (p.z - q.z)^2) * scale\n' +
          'acronym(s) = stringJoin(map(w => toUpperCase(w[1]?!), stringSplit(stringReplace(s, "-", " "))), "")'
      )
    ).toBe(
      [
        'let distanceInMeters =',
        '  sqrt((p.x - q.x)^2 + (p.y - q.y)^2 + (p.z - q.z)^2) * scale',
        'acronym(s) = stringJoin(',
        '  map(w => toUpperCase(w[1]?!), stringSplit(stringReplace(s, "-", " "))),',
        '  "",',
        ')',
        '',
      ].join('\n')
    );
  });

  test('a chain that does not fit breaks before each operator', () => {
    expect(
      format(
        'let isCloseEnough = abs(e[1] - k) < 1e-6 && abs(e[2] - x) < 1e-6 && abs(e[3] - y) < 1e-6 && abs(e[4] - z) < 1e-6'
      )
    ).toBe(
      [
        'let isCloseEnough = abs(e[1] - k) < 1e-6',
        '  && abs(e[2] - x) < 1e-6',
        '  && abs(e[3] - y) < 1e-6',
        '  && abs(e[4] - z) < 1e-6',
        '',
      ].join('\n')
    );
    expect(
      format(
        'readings |> filter(_, r => r > threshold) |> map(r => (r - mean)^2, _) |> sum |> sqrt'
      )
    ).toBe(
      [
        'readings',
        '  |> filter(_, r => r > threshold)',
        '  |> map(r => (r - mean)^2, _)',
        '  |> sum',
        '  |> sqrt',
        '',
      ].join('\n')
    );
  });

  test('a chain whose first operand does not fit after `=` breaks after `=`', () => {
    const sum =
      'neighborTemperature(H, c - 1, r, center, boundary, obstacle) + neighborTemperature(H, c + 1, r, center, boundary, obstacle) + neighborTemperature(H, c, r - 1, center, boundary, obstacle) + neighborTemperature(H, c, r + 1, center, boundary, obstacle)';
    expect(
      format(
        `for c in 1..3 {\n  for r in 1..3 {\n    for k in 1..3 {\n      let neighborSum = ${sum}\n      total = total + neighborSum\n    }\n  }\n}`
      )
    ).toBe(
      [
        'for c in 1..3 {',
        '  for r in 1..3 {',
        '    for k in 1..3 {',
        '      let neighborSum =',
        '        neighborTemperature(H, c - 1, r, center, boundary, obstacle)',
        '        + neighborTemperature(H, c + 1, r, center, boundary, obstacle)',
        '        + neighborTemperature(H, c, r - 1, center, boundary, obstacle)',
        '        + neighborTemperature(H, c, r + 1, center, boundary, obstacle)',
        '      total = total + neighborSum',
        '    }',
        '  }',
        '}',
        '',
      ].join('\n')
    );
    // The first operand fits after `=`: it stays there.
    expect(format(`let neighborSum = ${sum}`)).toBe(
      [
        'let neighborSum = neighborTemperature(H, c - 1, r, center, boundary, obstacle)',
        '  + neighborTemperature(H, c + 1, r, center, boundary, obstacle)',
        '  + neighborTemperature(H, c, r - 1, center, boundary, obstacle)',
        '  + neighborTemperature(H, c, r + 1, center, boundary, obstacle)',
        '',
      ].join('\n')
    );
    // The first operand does not fit on the next line either: its arguments
    // break after `=`.
    expect(format(`let neighborSum = ${sum}`, 50)).toBe(
      [
        'let neighborSum = neighborTemperature(',
        '  H,',
        '  c - 1,',
        '  r,',
        '  center,',
        '  boundary,',
        '  obstacle,',
        ')',
        '  + neighborTemperature(',
        '    H,',
        '    c + 1,',
        '    r,',
        '    center,',
        '    boundary,',
        '    obstacle,',
        '  )',
        '  + neighborTemperature(',
        '    H,',
        '    c,',
        '    r - 1,',
        '    center,',
        '    boundary,',
        '    obstacle,',
        '  )',
        '  + neighborTemperature(',
        '    H,',
        '    c,',
        '    r + 1,',
        '    center,',
        '    boundary,',
        '    obstacle,',
        '  )',
        '',
      ].join('\n')
    );
    // The same for a compound assignment and for `=>`.
    const short =
      'neighborTemperature(H, c - 1, r) + neighborTemperature(H, c + 1, r)';
    expect(format(`total += ${short}`, 40)).toBe(
      [
        'total +=',
        '  neighborTemperature(H, c - 1, r)',
        '  + neighborTemperature(H, c + 1, r)',
        '',
      ].join('\n')
    );
    expect(format(`let g = (c) => ${short}`, 40)).toBe(
      [
        'let g = (c) =>',
        '  neighborTemperature(H, c - 1, r)',
        '  + neighborTemperature(H, c + 1, r)',
        '',
      ].join('\n')
    );
  });

  test('the continuation lines of a condition are indented by 4', () => {
    expect(
      format(
        'if abs(e[1] - k) < 1e-6 && abs(e[2] - x) < 1e-6 && abs(e[3] - y) < 1e-6 && abs(e[4] - z) < 1e-6 { good = false }'
      )
    ).toBe(
      [
        'if abs(e[1] - k) < 1e-6',
        '    && abs(e[2] - x) < 1e-6',
        '    && abs(e[3] - y) < 1e-6',
        '    && abs(e[4] - z) < 1e-6 {',
        '  good = false',
        '}',
        '',
      ].join('\n')
    );
  });

  test('a body with one statement that fits is on one line; several are expanded', () => {
    expect(
      format(
        'for (value, letters) in table {\n  while m >= value { out = "{out}{letters}"; m = m - value }\n}\nfor x in xs {\n  total = total + x\n}\nif c == prev { run = run + 1 } else { run = 1 }'
      )
    ).toBe(
      [
        'for (value, letters) in table {',
        '  while m >= value {',
        '    out = "{out}{letters}"',
        '    m = m - value',
        '  }',
        '}',
        'for x in xs { total = total + x }',
        'if c == prev { run = run + 1 } else { run = 1 }',
        '',
      ].join('\n')
    );
  });

  test('a body has spaces inside its braces; a dictionary has none', () => {
    expect(
      format(
        'if good {count = count + 1}\nlet codons = { AUG: "Methionine", UAA: "STOP" }'
      )
    ).toBe(
      'if good { count = count + 1 }\nlet codons = {AUG: "Methionine", UAA: "STOP"}\n'
    );
  });

  test('anonymous constraints keep the prefix with the type', () => {
    expect(format('match p { (:integer, in xs) => 1; :real => 2 }')).toBe(
      'match p {\n  (:integer, in xs) => 1\n  :real => 2\n}\n'
    );
  });

  test('a prefix on the next line starts another case', () => {
    const source =
      'match x {\n  0 => 1\n  = pi => 2\n  in xs => 3\n  :real => 4\n}\n';
    expect(format(source)).toBe(source);
  });

  // A line that starts with an operator ends a case: a pattern can start
  // with one (`== lim => …`). In a case, outside brackets, a chain breaks
  // after each operator.
  test('a chain too long for the line of its case breaks after each operator', () => {
    const source = [
      'type scheme = upwind | laxWendroff',
      'function step(u: real, a: real, b: real, s: scheme) -> real {',
      '  match s {',
      '    upwind() => u - a * b',
      '    laxWendroff() => u - alpha / 2 * (alphabet - betagamma) + gamma^2 / 2 * (deltaepsilon - 2 * u + b)',
      '  }',
      '}',
    ].join('\n');
    expect(format(source)).toBe(
      [
        'type scheme = upwind | laxWendroff',
        'function step(u: real, a: real, b: real, s: scheme) -> real {',
        '  match s {',
        '    upwind() => u - a * b',
        '    laxWendroff() => u -',
        '      alpha / 2 * (alphabet - betagamma) +',
        '      gamma^2 / 2 * (deltaepsilon - 2 * u + b)',
        '  }',
        '}',
        '',
      ].join('\n')
    );
    // `and`, a chain in a chain, and the condition of an `if`. Inside
    // brackets, the chain breaks before its operators, as elsewhere.
    expect(
      format(
        [
          'match t {',
          '  node(l, r) => isBalancedTree(l) and isBalancedTree(r) and abs(height(l) - height(r)) <= 1 and isOrdered(t)',
          '  node(l) => alphaalpha * betabeta + gammagamma * deltadelta + epsilonepsilon * zetazeta - etaeta * thetatheta',
          '  leaf(l) => f(alphaalpha * betabeta + gammagamma * deltadelta + epsilonepsilon * zetazeta - etaeta * thetatheta)',
          '  _ => if alphaalpha + betabeta + gammagamma + deltadelta + epsilonepsilon > zetazeta { 1 } else { 2 }',
          '}',
        ].join('\n')
      )
    ).toBe(
      [
        'match t {',
        '  node(l, r) => isBalancedTree(l) and',
        '    isBalancedTree(r) and',
        '    abs(height(l) - height(r)) <= 1 and',
        '    isOrdered(t)',
        '  node(l) => alphaalpha * betabeta +',
        '    gammagamma * deltadelta +',
        '    epsilonepsilon * zetazeta -',
        '    etaeta * thetatheta',
        '  leaf(l) => f(',
        '    alphaalpha * betabeta',
        '      + gammagamma * deltadelta',
        '      + epsilonepsilon * zetazeta',
        '      - etaeta * thetatheta',
        '  )',
        '  _ => if alphaalpha + betabeta + gammagamma + deltadelta + epsilonepsilon >',
        '      zetazeta {',
        '    1',
        '  } else {',
        '    2',
        '  }',
        '}',
        '',
      ].join('\n')
    );
  });

  test('the guard of a case and the body after `if match` break before operators', () => {
    const source = [
      'match x {',
      '  x if alphaalphaalphaalpha > 1',
      '    and betabetabetabetabeta > 2',
      '    and gammagammagammagamma > 3 =>',
      '    1',
      '  _ => 2',
      '}',
      'function f(a, b) {',
      '  if match a {',
      '    0 => true',
      '    _ => false',
      '  } {',
      '    let y = alphaalphaalpha',
      '      + betabetabetabeta',
      '      + gammagammagamma',
      '      + deltadeltadelta',
      '      + epsilon',
      '    y',
      '  }',
      '}',
      '',
    ].join('\n');
    expect(format(source)).toBe(source);
  });

  test('a `match` has a case per line', () => {
    expect(format('match n { 0 => "zero"; 1 => "one"; _ => "many" }')).toBe(
      'match n {\n  0 => "zero"\n  1 => "one"\n  _ => "many"\n}\n'
    );
  });

  test('`else do { … }` stays on the line of its condition', () => {
    expect(
      format(
        'quicksort(xs) = xs if length(xs) <= 1 else do {\n  let pivot = first(xs)\n  pivot\n}'
      )
    ).toBe(
      'quicksort(xs) = xs if length(xs) <= 1 else do {\n  let pivot = first(xs)\n  pivot\n}\n'
    );
  });

  test('a comprehension that does not fit has its clauses on lines of their own', () => {
    expect(
      format(
        'saddle(m) = [(i, j) for i in 1..length(m), j in 1..length(m[1]) if m[i, j] == max(m[i]) && m[i, j] == min(t[j])]'
      )
    ).toBe(
      [
        'saddle(m) = [',
        '  (i, j)',
        '  for i in 1..length(m), j in 1..length(m[1])',
        '  if m[i, j] == max(m[i]) && m[i, j] == min(t[j])',
        ']',
        '',
      ].join('\n')
    );
  });

  test('a trailing comma when broken, none on one line; a tuple of one keeps it', () => {
    expect(
      format('let v = [1, 2,]\nf(x,)\nlet t = (1,)\nlet u = (a + b)')
    ).toBe('let v = [1, 2]\nf(x)\nlet t = (1,)\nlet u = (a + b)\n');
  });

  test('the margin is an option', () => {
    expect(format('let total = alpha + beta + gamma', 24)).toBe(
      'let total =\n  alpha + beta + gamma\n'
    );
    expect(format('let total = alpha + beta + gamma', 20)).toBe(
      'let total = alpha\n  + beta\n  + gamma\n'
    );
  });
});

describe('formatEpsil: comments and blank lines', () => {
  test('comments are kept where they are', () => {
    expect(
      format(
        [
          '// header',
          '',
          '',
          'let a = 1   // one',
          '/* block */ let b = 2',
          'let xs = [',
          '  1, // first',
          '  2,',
          '  // before close',
          ']',
          'function f(x) {',
          '  // inside',
          '  x + 1',
          '}',
          'g(x) = x /* inline */ + 1',
          '// end',
        ].join('\n')
      )
    ).toBe(
      [
        '// header',
        '',
        'let a = 1 // one',
        '/* block */ let b = 2',
        'let xs = [',
        '  1, // first',
        '  2,',
        '  // before close',
        ']',
        'function f(x) {',
        '  // inside',
        '  x + 1',
        '}',
        'g(x) = x /* inline */ + 1',
        '// end',
        '',
      ].join('\n')
    );
  });

  test.each([
    [
      'at the end of a branch',
      'if c == 1 { 10 } // one\nelse if c == 2 { 20 } // two\nelse { 30 } // other',
      'if c == 1 {\n  10 // one\n} else if c == 2 {\n  20 // two\n} else {\n  30\n} // other\n',
    ],
    [
      'at the end of a branch with several statements',
      'if c {\n  f()\n  10\n} // one\nelse { 2 }',
      'if c {\n  f()\n  10\n  // one\n} else {\n  2\n}\n',
    ],
    [
      'after another comment of the branch',
      'if c {\n  10 // a\n} // one\nelse { 2 }',
      'if c {\n  10 // a\n  // one\n} else {\n  2\n}\n',
    ],
    [
      'after an empty branch',
      'if c { } // one\nelse { 2 }',
      'if c {\n  // one\n} else {\n  2\n}\n',
    ],
    [
      'on the line before `else`',
      'if c { 1 }\n// about else\nelse { 2 }',
      'if c {\n  1\n} else {\n  // about else\n  2\n}\n',
    ],
    [
      'on both sides of the line break',
      'if c { 1 } // one\n// about else\nelse { 2 }',
      'if c {\n  1 // one\n} else {\n  // about else\n  2\n}\n',
    ],
    [
      'before `else`, with another comment before the body',
      'if c { 1 }\n// about else\nelse { // two\n  2\n}',
      'if c {\n  1\n  // about else\n} else { // two\n  2\n}\n',
    ],
    [
      'control: in the branch of the `else`',
      'if c {\n  1\n} else { // two\n  2\n}',
      'if c {\n  1\n} else { // two\n  2\n}\n',
    ],
    [
      'control: between `}` and `else`',
      'if c { 1 } /* one */ else { 2 }',
      'if c { 1 } /* one */ else { 2 }\n',
    ],
  ])('a comment %s stays with its branch (CE-5560)', (_, source, expected) => {
    expect(format(source)).toBe(expected);
    expect(format(expected)).toBe(expected);
  });

  test('a body that holds only a comment has no blank line', () => {
    const source = 'function f() {\n  // later\n}\n';
    expect(format(source)).toBe(source);
  });

  test('the comments at the end of consecutive lines are aligned', () => {
    expect(
      format(
        'const g = 9.81 // m/s^2\nconst c = 299792458   // m/s\nconst h = 6.62607015e-34 // J s\n\nlet total = 0 // running sum'
      )
    ).toBe(
      [
        'const g = 9.81           // m/s^2',
        'const c = 299792458      // m/s',
        'const h = 6.62607015e-34 // J s',
        '',
        'let total = 0 // running sum',
        '',
      ].join('\n')
    );
  });

  test('a long comment is not wrapped', () => {
    const comment = `// ${'word '.repeat(25).trim()}`;
    expect(format(`${comment}\nx = 0`)).toBe(`${comment}\nx = 0\n`);
  });

  test('at most one blank line, none at the start or end of a body', () => {
    expect(
      format(
        'let a = 1\n\n\n\nlet b = 2\nfunction f(x) {\n\n  let y = 1\n\n  y\n\n}'
      )
    ).toBe('let a = 1\n\nlet b = 2\nfunction f(x) {\n  let y = 1\n\n  y\n}\n');
  });
});

describe('formatEpsil: // epsil-format: off and on', () => {
  test('the statements between the two directives are copied as written', () => {
    const source = [
      'let a=1',
      '// epsil-format: off',
      'let rotation = [',
      '  [cos(t), -sin(t), 0],',
      '  [sin(t),  cos(t), 0],',
      '  [0,       0,      1],',
      ']   // aligned',
      'let b  =  2; let c=3',
      '// epsil-format: on',
      'let d=4',
    ].join('\n');
    const result = formatEpsil(source);
    expect(result).toMatchObject({
      ok: true,
      text: source
        .replace('let a=1', 'let a = 1')
        .replace('let d=4', 'let d = 4')
        .concat('\n'),
    });
    expect(result.ok && result.warnings).toBeFalsy();
  });

  test('`off` without `on` runs to the end of the body', () => {
    expect(
      format(
        'function f(x) {\n  let a=1\n  // epsil-format: off\n  let b  =  2\n}\nlet e=5'
      )
    ).toBe(
      'function f(x) {\n  let a = 1\n  // epsil-format: off\n  let b  =  2\n}\nlet e = 5\n'
    );
  });

  test('a region keeps its alignment when its body moves, and its line breaks become \\n', () => {
    expect(
      format(
        'function g(x) {\n        // epsil-format: off\n        let m = [1,  0,\n                 0,  1]\n}'
      )
    ).toBe(
      'function g(x) {\n  // epsil-format: off\n  let m = [1,  0,\n           0,  1]\n}\n'
    );
    expect(
      format(
        'x  = 1\r\n// epsil-format: off\r\na  =  [1,\r\n  2]\r\n// epsil-format: on\r\nb  = 2\r\n'
      )
    ).toBe(
      'x = 1\n// epsil-format: off\na  =  [1,\n  2]\n// epsil-format: on\nb = 2\n'
    );
  });

  test('a token or a comment that spans lines keeps its text in a region', () => {
    const cases = [
      'function f() {\n// epsil-format: off\nlet m = [1,\n  /* a\n  b */ 2]\n// epsil-format: on\n}\n',
      '// epsil-format: off\r\nlet m = 1 /* a\r\nb */\r\n// epsil-format: on\r\nlet z = 2\r\n',
      '// epsil-format: off\r\nlet x = $a\r\n+b$\r\nlet y  = [1,\r\n 2]\r\n',
      'function g() {\n\t// epsil-format: off\n\tlet m = [1,\n\t\t2]\n\t// epsil-format: on\n}\n',
    ];
    for (const source of cases) {
      const result = formatEpsil(source);
      expect(result.ok).toBe(true);
      if (result.ok) expect(format(result.text)).toBe(result.text);
    }
    expect(format(cases[1])).toBe(
      '// epsil-format: off\nlet m = 1 /* a\r\nb */\n// epsil-format: on\nlet z = 2\n'
    );
  });

  test('the lines of a region outside a multi-line string still move', () => {
    expect(
      format(
        'function f() {\n      // epsil-format: off\n      let a = [1,\n               2]\n      let s = """\n  x\n  """\n}\n'
      )
    ).toBe(
      'function f() {\n  // epsil-format: off\n  let a = [1,\n           2]\n  let s = """\n  x\n  """\n}\n'
    );
  });

  test('a body written against its header holds a region', () => {
    expect(
      format('function f(){\n// epsil-format: off\nlet x  =  [1,2]\n}')
    ).toBe('function f() {\n  // epsil-format: off\n  let x  =  [1,2]\n}\n');
  });

  test('a misspelled `on` inside a region is a warning', () => {
    const result = formatEpsil(
      '// epsil-format: off\na  =  1\n// epsil-format: onn\nb  =  2\n'
    );
    expect(result.ok && result.warnings?.map((w) => w.message[1])).toEqual([
      '// epsil-format: onn',
    ]);
  });

  test('a directive that changes nothing is a warning', () => {
    const result = formatEpsil(
      'let x=1 // epsil-format: off\n// epsil-format: of\nlet y=2\nlet z = [1, // epsil-format: off\n  2]'
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text).toBe(
      'let x = 1 // epsil-format: off\n// epsil-format: of\nlet y = 2\nlet z = [\n  1, // epsil-format: off\n  2,\n]\n'
    );
    expect(result.warnings?.map((w) => [w.message[0], w.range[0]])).toEqual([
      ['format-directive-ignored', 8],
      ['format-directive-ignored', 29],
      ['format-directive-ignored', 69],
    ]);
  });

  test('a directive inside the copied text, or before the end of a body, is not reported', () => {
    const result = formatEpsil(
      '// epsil-format: off\nlet q = [ 1,2 ]\nfunction g(x) {\n  // epsil-format: on\n  let r=1\n}\nlet s = 1\n// epsil-format: on'
    );
    expect(result.ok && result.warnings).toBeFalsy();
  });
});

describe('formatEpsil: forms written as they are', () => {
  test('types keep their spelling', () => {
    expect(
      format(
        [
          'type alias Pair<T> = tuple<T, T>',
          'type point = tuple<x: number, y: number>',
          'let p: string|character = ""',
          'let cs: list<character> = []',
          'function g<T>(xs: list<T>, n: integer) -> list<T> { take(xs, n) }',
          'x is list<number>',
        ].join('\n')
      )
    ).toBe(
      [
        'type alias Pair<T> = tuple<T, T>',
        'type point = tuple<x: number, y: number>',
        'let p: string|character = ""',
        'let cs: list<character> = []',
        'function g<T>(xs: list<T>, n: integer) -> list<T> { take(xs, n) }',
        'x is list<number>',
        '',
      ].join('\n')
    );
  });

  test('a comma inside the `<…>` of a type does not separate items', () => {
    expect(format('function f(x: tuple<real,real>) { x }')).toBe(
      'function f(x: tuple<real,real>) { x }\n'
    );
    expect(
      format(
        'function f(a: tuple<real, real>, b: list<list<integer>>, c: integer, d: string, e: real) { a }'
      )
    ).toBe(
      [
        'function f(',
        '  a: tuple<real, real>,',
        '  b: list<list<integer>>,',
        '  c: integer,',
        '  d: string,',
        '  e: real,',
        ') {',
        '  a',
        '}',
        '',
      ].join('\n')
    );
    expect(format('for x in xs { let p: tuple<real, real> = (1, 2) }')).toBe(
      'for x in xs { let p: tuple<real, real> = (1, 2) }\n'
    );
  });

  test('a comparison written without spaces still has its commas', () => {
    expect(format('[a<b,c]')).toBe('[a < b, c]\n');
    expect(format('f(a<b, x, y)')).toBe('f(a < b, x, y)\n');
    expect(format('let d = {"x": a<b, "y": 2}')).toBe(
      'let d = {"x": a < b, "y": 2}\n'
    );
    expect(format('function f(v) {\n  v is tuple<real, real>\n}')).toBe(
      'function f(v) { v is tuple<real, real> }\n'
    );
    expect(format('f(x is tuple<real,real>)')).toBe(
      'f(x is tuple<real,real>)\n'
    );
  });

  test('the body of a function can start on the line after its type', () => {
    expect(
      format('function f() -> list<list<real>>\n{ let xs = [[1]]; xs }')
    ).toBe('function f() -> list<list<real>> {\n  let xs = [[1]]\n  xs\n}\n');
    expect(format('function f() -> list<real>\n{ 1 }')).toBe(
      'function f() -> list<real> { 1 }\n'
    );
  });

  test('a return type that ends with `>>` or `>?` is followed by the body', () => {
    expect(format('function g(x) -> list<list<real>> {x}')).toBe(
      'function g(x) -> list<list<real>> { x }\n'
    );
    expect(format('function h(x) -> list<real>? {x}')).toBe(
      'function h(x) -> list<real>? { x }\n'
    );
  });

  test('the value of a named argument breaks as any value', () => {
    expect(
      format(
        'plot(xs, data: [111111, 222222, 333333, 444444, 555555, 666666, 777777, 888888, 999999, 101010, 111111])'
      )
    ).toBe(
      [
        'plot(',
        '  xs,',
        '  data: [',
        '    111111, 222222, 333333, 444444, 555555, 666666, 777777, 888888, 999999,',
        '    101010, 111111,',
        '  ],',
        ')',
        '',
      ].join('\n')
    );
  });

  test('an operator that the parser accepts with space on one side is spaced', () => {
    expect(format('let x= 1\nlet y =2\nlet z = a* b')).toBe(
      'let x = 1\nlet y = 2\nlet z = a * b\n'
    );
  });

  test('`!in`, implicit products, prefix and postfix operators', () => {
    expect(
      format(
        'if p !in composite { 1 }\nlet y = 2x + 3x^2\nlet a = [-1, ...xs]\nlet b = -x^2 + 3!'
      )
    ).toBe(
      'if p !in composite { 1 }\nlet y = 2x + 3x^2\nlet a = [-1, ...xs]\nlet b = -x^2 + 3!\n'
    );
  });

  test('a statement that starts with a prefix operator stays a statement', () => {
    expect(format('√√2\n-√2')).toBe('√√2\n-√2\n');
    expect(format('a\n  + b')).toBe('a + b\n');
  });

  test('a raw multiline string keeps its content and indentation', () => {
    const literal = '#"""\n  {a && b}\\\n  """#';
    expect(format('let s=' + literal)).toBe('let s = ' + literal + '\n');
  });

  test('strings, LaTeX islands and a shebang are not changed', () => {
    expect(
      format(
        '#!/usr/bin/env epsil\nlet s = """\n  hello\n    world\n  """\nlet v = $\\frac{1}{2}$+1'
      )
    ).toBe(
      '#!/usr/bin/env epsil\nlet s = """\n  hello\n    world\n  """\nlet v = $\\frac{1}{2}$ + 1\n'
    );
  });

  test('`;` between statements becomes a line break', () => {
    expect(format('let a = 1; let b = 2')).toBe('let a = 1\nlet b = 2\n');
  });
});

describe('formatEpsil: the result', () => {
  test('a syntax error gives the diagnostics and no text', () => {
    const result = formatEpsil('let = 3');
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.diagnostics[0].message[0]).toBe('symbol-expected');
  });

  test('an `#error` directive is a diagnostic, not an exception', () => {
    const result = formatEpsil('#error("no")');
    expect(result.ok).toBe(false);
  });

  test('`changed` says whether the text differs from the source', () => {
    expect(formatEpsil('let x = 1\n')).toMatchObject({
      ok: true,
      changed: false,
    });
    expect(formatEpsil('let x=1')).toMatchObject({ ok: true, changed: true });
  });

  test('the cursor stays at the same place of the same token', () => {
    // Offset 11 is the `=` of the source.
    const result = formatEpsil('let   total=1+2', { cursor: 11 });
    expect(result).toMatchObject({
      ok: true,
      text: 'let total = 1 + 2\n',
      cursor: 10,
    });
    expect(formatEpsil('let   total=1+2', { cursor: 8 })).toMatchObject({
      cursor: 6,
    });
  });
});

/** The Epsil programs of the corpus and of the documentation. */
function programs(): { name: string; source: string }[] {
  const result: { name: string; source: string }[] = [];
  const walk = (dir: string, visit: (path: string) => void) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p, visit);
      else visit(p);
    }
  };
  for (const dir of [
    'test/epsil/corpus',
    'test/epsil/applications',
    'test/compute-engine/fixtures',
  ]) {
    walk(dir, (p) => {
      if (p.endsWith('.epsil'))
        result.push({ name: p, source: readFileSync(p, 'utf8') });
    });
  }
  walk('src/epsil/docs', (p) => {
    if (!p.endsWith('.md')) return;
    const md = readFileSync(p, 'utf8');
    let i = 0;
    for (const m of md.matchAll(/```epsil\n([\s\S]*?)```/g)) {
      i += 1;
      result.push({ name: `${p} block ${i}`, source: m[1] });
    }
  });
  return result;
}

describe('formatEpsil: the corpus and the documentation', () => {
  // `formatEpsil` checks that its output parses to the same program with the
  // same comments; a program it cannot format so is a `format-failed`.
  test('every program formats, and formatting twice changes nothing', () => {
    const failures: string[] = [];
    let formatted = 0;
    for (const { name, source } of programs()) {
      const result = formatEpsil(source);
      if (!result.ok) {
        if (result.diagnostics[0].message[0] === 'format-failed')
          failures.push(`${name}: ${result.diagnostics[0].message[1]}`);
        continue;
      }
      formatted += 1;
      const again = formatEpsil(result.text);
      if (!again.ok || again.text !== result.text)
        failures.push(`${name}: not idempotent`);
    }
    expect(failures).toEqual([]);
    expect(formatted).toBeGreaterThan(1500);
  });
});

function makeIo(stdin = ''): {
  io: CliIo;
  stdout: () => string;
  stderr: () => string;
} {
  let out = '';
  let err = '';
  const io: CliIo = {
    stdin: {
      isTTY: false,
      setEncoding() {},
      async *[Symbol.asyncIterator]() {
        if (stdin) yield stdin;
      },
    } as unknown as NodeJS.ReadStream,
    stdout: {
      isTTY: false,
      write: (s: string) => ((out += s), true),
    } as unknown as NodeJS.WriteStream,
    stderr: {
      isTTY: false,
      write: (s: string) => ((err += s), true),
    } as unknown as NodeJS.WriteStream,
    env: {},
  };
  return { io, stdout: () => out, stderr: () => err };
}

describe('epsil format', () => {
  test('parses its options', () => {
    expect(
      parseFormatArguments(['--check', 'a.epsil', 'b.epsil'], {})
    ).toMatchObject({
      files: ['a.epsil', 'b.epsil'],
      check: true,
      write: false,
    });
    expect(() =>
      parseFormatArguments(['--check', '--write', 'a.epsil'], {})
    ).toThrow(CliUsageError);
    expect(() => parseFormatArguments(['--write'], {})).toThrow(CliUsageError);
    expect(() => parseFormatArguments(['a.epsil', 'b.epsil'], {})).toThrow(
      CliUsageError
    );
    // The standard input cannot be rewritten, nor read twice.
    expect(() => parseFormatArguments(['--write', 'a.epsil', '-'], {})).toThrow(
      CliUsageError
    );
    expect(() => parseFormatArguments(['--check', '-', '-'], {})).toThrow(
      CliUsageError
    );
  });

  test('formats the standard input to the standard output', async () => {
    const { io, stdout } = makeIo('f(x)=x^2+1\n');
    expect(await main(['format'], io)).toBe(0);
    expect(stdout()).toBe('f(x) = x^2 + 1\n');
  });

  test('--check lists the files that are not formatted', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'epsil-format-'));
    const a = join(dir, 'a.epsil');
    const b = join(dir, 'b.epsil');
    writeFileSync(a, 'let   x=1\n');
    writeFileSync(b, 'let x = 1\n');
    const { io, stdout } = makeIo();
    expect(await main(['format', '--check', a, b], io)).toBe(1);
    expect(stdout()).toBe(`${a}\n`);
    expect(readFileSync(a, 'utf8')).toBe('let   x=1\n');
  });

  test('--write rewrites the files that are not formatted', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'epsil-format-'));
    const a = join(dir, 'a.epsil');
    writeFileSync(a, 'let   x=1\n');
    const { io, stdout } = makeIo();
    expect(await main(['format', '--write', a], io)).toBe(0);
    expect(stdout()).toBe(`${a}\n`);
    expect(readFileSync(a, 'utf8')).toBe('let x = 1\n');
  });

  test('a file that cannot be written is reported, and the others are formatted', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'epsil-format-'));
    const a = join(dir, 'a.epsil');
    const b = join(dir, 'b.epsil');
    writeFileSync(a, 'let   x=1\n');
    writeFileSync(b, 'let   y=2\n');
    chmodSync(a, 0o444);
    const { io, stdout, stderr } = makeIo();
    expect(await main(['format', '--write', a, b], io)).toBe(1);
    expect(stderr()).toContain('epsil: ');
    expect(stdout()).toBe(`${b}\n`);
    expect(readFileSync(b, 'utf8')).toBe('let y = 2\n');
  });

  test('a directive that changes nothing is a warning on the standard error', async () => {
    const { io, stdout, stderr } = makeIo('// epsil-format: of\nlet x=1\n');
    expect(await main(['format', '--no-color'], io)).toBe(0);
    expect(stdout()).toBe('// epsil-format: of\nlet x = 1\n');
    expect(stderr()).toContain('has no effect');
  });

  test('a syntax error prints the diagnostics and exits with 1', async () => {
    const { io, stdout, stderr } = makeIo('let = 3\n');
    expect(await main(['format', '--no-color'], io)).toBe(1);
    expect(stdout()).toBe('');
    expect(stderr()).toContain('Expected a name');
  });
});

describe('formatEpsil: a protocol member whose result type ends with `>`', () => {
  test.each([
    'protocol P { function f(self: Self) -> list<number> }\n1\n',
    'protocol P { function f(self: Self, x: tuple<real, real>) -> list<list<real>> }\n',
    'protocol P {\n  function f(self: Self) -> list<real>\n  function g(self: Self) -> integer\n}\n',
  ])('%s', (source) => {
    expect(format(source)).toBe(source);
  });
});

describe('formatEpsil: `export` before a declaration keeps its layout (CE-3742)', () => {
  test.each([
    'function f(v: list<real>) -> list<real> { [-v[2], v[1]] }',
    'function f(v: list<real>) -> list<real> {\n  // c\n  v\n}',
    'function f(v: list<real>) -> list<real>\n{ v }',
    'function f(v: list<real>) -> list<real>? { v }',
    'function f(x){ x }',
    'function f(x){\n  // c\n  x\n}',
    'function f<T>(v: list<T>) -> list<T> { v }',
    'hold function f(x: real) -> list<real> { [x] }',
    'hold function f(x){ x }',
    'protocol P { function g(self: Self) -> list<real> }',
    'const k: list<real> = [1, 2]',
    'f(x) = do { x }',
  ])('%s', (declaration) => {
    const exported = format(`export ${declaration}`);
    expect(exported).toBe(`export ${format(declaration)}`);
    expect(format(exported)).toBe(exported);
  });

  test('the parameters of a long header have a line each, with a trailing comma', () => {
    expect(
      format(
        'export function rotate(vectorToRotate: list<real>, angleInRadians: real) -> list<real> { vectorToRotate }'
      )
    ).toBe(
      [
        'export function rotate(',
        '  vectorToRotate: list<real>,',
        '  angleInRadians: real,',
        ') -> list<real> {',
        '  vectorToRotate',
        '}',
        '',
      ].join('\n')
    );
  });
});

describe('formatEpsil: the type names of the host', () => {
  const source = 'let t: Timer | nothing = nothing\nt';

  test('an annotation that names a type of the host formats with typeNames', () => {
    const result = formatEpsil(source, { typeNames: ['Timer'] });
    expect(result.ok && result.text).toBe(
      'let t: Timer | nothing = nothing\nt\n'
    );
  });

  test('without typeNames, the type is unknown and the program is not formatted', () => {
    const result = formatEpsil(source);
    expect(!result.ok && result.diagnostics[0].message[0]).toBe(
      'type-annotation-error'
    );
  });
});

describe('formatEpsil: a type written on several lines', () => {
  test.each([
    [
      'a record type on several lines',
      'type point = record{\n  x: real,\n  y: real\n}\n',
      'type point = record{x: real, y: real}\n',
    ],
    [
      'a record type with two spaces',
      'type point = record{x: real,  y: real}\n',
      'type point = record{x: real, y: real}\n',
    ],
    [
      'a parameter type on two lines',
      'function f(p: record{x: real,\n   y: real}) -> real { p.x }\n',
      'function f(p: record{x: real, y: real}) -> real { p.x }\n',
    ],
    [
      'a protocol member with its parameters on two lines',
      'protocol P {\n  function f(self: Self, x: real,\n    y: real) -> real\n}\n',
      'protocol P { function f(self: Self, x: real, y: real) -> real }\n',
    ],
    [
      'a protocol member with an untyped `self` and its parameters on two lines',
      'protocol P {\n  function f(self, x: real,\n    y: real) -> real\n}\n',
      'protocol P { function f(self, x: real, y: real) -> real }\n',
    ],
    [
      'a protocol member with a trailing comma',
      'protocol P {\n  function f(\n    self,\n    x: real,\n  ) -> real\n}\n',
      'protocol P { function f(self, x: real) -> real }\n',
    ],
    [
      'a record type with a trailing comma (CE-3716)',
      'type point = record{\n  x: real,\n  y: real,\n}\n',
      'type point = record{x: real, y: real}\n',
    ],
    [
      'an object type with a trailing comma and comments',
      'type o = object{\n  x: real, // c\n  y: real, // d\n}\n',
      'type o = object{\n  x: real, // c\n  y: real  // d\n}\n',
    ],
    [
      'a function type with a trailing comma',
      'let f: (\n  a: real,\n  b: real,\n) -> real = (a, b) => a\n',
      'let f: (a: real, b: real) -> real = (a, b) => a\n',
    ],
    [
      'a function type with one parameter and a trailing comma',
      'type f = (\n  integer,\n) -> real\nlet g: (integer,) -> real = x => x\nfunction h(k: (integer,) -> real) -> (real,) -> real { k }\n',
      'type f = (integer) -> real\nlet g: (integer) -> real = x => x\nfunction h(k: (integer) -> real) -> (real) -> real { k }\n',
    ],
    [
      'a tuple type with a trailing comma',
      'let t: tuple<real, tuple<real, real,>> = (1, (2, 3))\nfunction f(p: tuple<real, real,>) -> tuple<real, real,> { p }\n',
      'let t: tuple<real, tuple<real, real>> = (1, (2, 3))\nfunction f(p: tuple<real, real>) -> tuple<real, real> { p }\n',
    ],
    [
      'the trailing comma between two `>` stays',
      'type t = tuple<real,\n  tuple<real, real,>,>\n',
      'type t = tuple<real, tuple<real, real>,>\n',
    ],
    [
      'the comma of a value that is a tuple of one element stays',
      'let t: tuple<integer> = (1,)\nfunction f(x: tuple<integer> = (1,)) { x }\n',
      'let t: tuple<integer> = (1,)\nfunction f(x: tuple<integer> = (1,)) { x }\n',
    ],
    [
      'trailing commas in the arguments of a variant',
      'type event = data(record{alpha: real,}, integer,) | empty\n',
      'type event = data(record{alpha: real}, integer) | empty\n',
    ],
    [
      'a sum type with a variant on a line',
      'type shape = circle(r: real)\n  | square(s: real)\n',
      'type shape = circle(r: real) | square(s: real)\n',
    ],
    [
      'a sum type with `|` before the first variant has a variant on a line',
      'type shape = | circle(r: real) | square(s: real)\n',
      'type shape =\n  | circle(r: real)\n  | square(s: real)\n',
    ],
    [
      'a union with `|` before the first member, with no space after `|`',
      'type alias id =\n|integer|string\n',
      'type alias id =\n  | integer\n  | string\n',
    ],
    [
      'a union with a conformance and `|` before the first member',
      'type id = | integer|string is Comparable\n',
      'type id = | integer|string is Comparable\n',
    ],
    [
      'a variant with the name `is`',
      'type word =\n  | a\n  | is(x: integer)\n',
      'type word =\n  | a\n  | is(x: integer)\n',
    ],
    [
      'a variant with the name `is`, with no `|` before the first variant',
      'type word = a\n  | is\n',
      'type word = a\n  | is\n',
    ],
    [
      'a long union with a conformance',
      'type id = integer | string | list<integer> | list<string> | tuple<integer, integer> | boolean is Comparable\n',
      'type id = integer | string | list<integer> | list<string> | tuple<integer, integer> | boolean is Comparable\n',
    ],
    [
      'comments around the `|` before the first variant',
      'type shape = /* all */\n  // round\n  | disk // one\n  | empty\n',
      'type shape = /* all */\n  // round\n  | disk // one\n  | empty\n',
    ],
    [
      'a comment at the end of the line of a variant keeps its parentheses',
      'type shape = circle(r: real) // round\n  | square(s: real)\n',
      'type shape = circle(r: real) // round\n  | square(s: real)\n',
    ],
    [
      'a comment at the end of the line of each variant',
      'type shape = circle(r: real) // round\n  | square(s: real) // square\n  | rect(w: real, h: real) // flat\n',
      'type shape = circle(r: real) // round\n  | square(s: real)          // square\n  | rect(w: real, h: real)   // flat\n',
    ],
    [
      'a block comment after a variant',
      'type shape = circle(r: real) /* round */ | square(s: real)\n',
      'type shape = circle(r: real) /* round */ | square(s: real)\n',
    ],
    [
      'a variant on a line with no space after `|`',
      'type u = a\n|b\n',
      'type u = a | b\n',
    ],
    [
      'a variant on a line after a type that ends with `>`',
      'type u = list<integer>\n  | string\n',
      'type u = list<integer> | string\n',
    ],
    [
      'a long variant that ends with `>`',
      'type result = list<tuple<real, real, real, real, real, real, real, real, real, real>> | nothing\n',
      'type result = list<tuple<real, real, real, real, real, real, real, real, real, real>>\n  | nothing\n',
    ],
    [
      'a record in the arguments of a variant has no comma after its last field',
      'type event = data(record{alpha: real, beta: real, gamma: real, delta: real, epsilon: real}) | empty\n',
      'type event = data(\n  record{alpha: real, beta: real, gamma: real, delta: real, epsilon: real}\n)\n  | empty\n',
    ],
    [
      'a tuple type with a comment after each element (CE-4062)',
      'type p = tuple<\n  real, // a\n  real // b\n>\n',
      'type p = tuple<\n  real, // a\n  real  // b\n>\n',
    ],
    [
      'a tuple type with one comment (CE-4062)',
      'type p = tuple<\n  real, // a\n  real\n>',
      'type p = tuple<\n  real, // a\n  real\n>\n',
    ],
    [
      'a tuple type with comments on lines of their own',
      'type p = tuple< // open\n  // first\n  real // a\n  // b\n  , real\n  // last\n> // end\n',
      'type p = tuple< // open\n  // first\n  real, // a\n  // b\n  real\n  // last\n> // end\n',
    ],
    [
      'each `>` of a `>>` closes the lines of its own type',
      'type p = tuple<integer, tuple<\n  list<list<real>>, // a\n  real, // b\n>>\ntype q = real\n',
      'type p = tuple<\n  integer,\n  tuple<\n    list<list<real>>, // a\n    real              // b\n  >\n>\ntype q = real\n',
    ],
    [
      'a single argument stays against the `<` and the `>`',
      'type p = list<record{\n  x: real, // a\n  y: real // b\n}>\ntype q = list<tuple<\n  real, // a\n  real // b\n>>\n',
      'type p = list<record{\n  x: real, // a\n  y: real  // b\n}>\ntype q = list<tuple<\n  real, // a\n  real  // b\n>>\n',
    ],
    [
      'comments in the types of the fields of a record type',
      'type o = record{\n  p: tuple<\n    real, // a\n    real // b\n  >,\n  q: record{\n    x: real, // c\n    y: real // d\n  }\n}\n',
      'type o = record{\n  p: tuple<\n    real, // a\n    real  // b\n  >,\n  q: record{\n    x: real, // c\n    y: real  // d\n  }\n}\n',
    ],
    [
      'comments in the arguments of a variant',
      'type s = data(tuple<\n  real, // a\n  real // b\n>, integer) | empty\n',
      'type s = data(\n  tuple<\n    real, // a\n    real  // b\n  >,\n  integer\n)\n  | empty\n',
    ],
    [
      'comments between the members of a union in a type argument or a field',
      'type p = list<\n  real // a\n  | string // b\n>\ntype q = record{\n  x: real // a\n  | string, // b\n  y: real\n}\n',
      'type p = list<\n  real       // a\n    | string // b\n>\ntype q = record{\n  x: real     // a\n    | string, // b\n  y: real\n}\n',
    ],
    [
      'comments in the `<…>` of an annotation, a parameter and a result type',
      'let v: tuple<\n  real, // a\n  real // b\n> = (1, 2)\nfunction f(p: tuple<\n  real, // a\n  real // b\n>) -> list<\n  real // c\n> { p }\n',
      'let v: tuple<\n  real, // a\n  real  // b\n> = (1, 2)\nfunction f(\n  p: tuple<\n    real, // a\n    real  // b\n  >\n) -> list<\n  real // c\n> {\n  p\n}\n',
    ],
    [
      'a type on several lines with no comment is written on one line',
      'type p = tuple<\n  list<\n    real\n  >\n  , real\n>\ntype q = list<\n  list<real>\n>\n',
      'type p = tuple<list<real>, real>\ntype q = list<list<real>>\n',
    ],
    [
      'comparisons in named arguments are not a type',
      'f(x: a<b && // c\n  c>d)\nf(x: a<b, // c\n  y: c>(d))\nf(x: a<b, // c\n  y: c>[1])\nlet d = {small: x<y, // c\n  big: x>-1}\n',
      'f(\n  x: a<b && c>d // c\n)\nf(\n  x: a<b, y: c>(d) // c\n)\nf(\n  x: a<b, y: c>[1] // c\n)\nlet d = {\n  small: x<y, big: x>-1 // c\n}\n',
    ],
    [
      'a block comment inside the `<…>` of a type keeps its spaces',
      'type p = tuple<\n  /* a */ real,\n  /* b */ real\n>\ntype q = tuple<\n  real\n  /* c */ , real /* d */\n>\n',
      'type p = tuple< /* a */ real, /* b */ real>\ntype q = tuple<real /* c */ , real /* d */ >\n',
    ],
    [
      'a block comment and a line comment after an item',
      'type p = tuple<\n  real /* a */, // b\n  real\n>\nlet xs = [\n  1 /* a */, // b\n  2 /* c */, // d\n]\n',
      'type p = tuple<\n  real /* a */, // b\n  real\n>\nlet xs = [\n  1 /* a */, // b\n  2 /* c */, // d\n]\n',
    ],
    [
      'comments in the arguments of a function type in an annotation',
      'let g: (tuple<\n  real, // a\n  real // b\n>, real) -> real = h\n',
      'let g: (\n  tuple<\n    real, // a\n    real  // b\n  >,\n  real\n) -> real = h\n',
    ],
    [
      'comments in the type of a variadic parameter',
      'type alias F = (tuple<\n  real, // a\n  real // b\n>+) -> real\n',
      'type alias F = (\n  tuple<\n    real, // a\n    real  // b\n  >+\n) -> real\n',
    ],
    [
      'comments in a record type or a function type of an annotation',
      'let v: record{\n  x: real, // a\n  y: real // b\n} = {x: 1, y: 2}\nfunction f(p: record{\n  x: real, // a\n  y: real // b\n}, g: (\n  real, // c\n  real // d\n) -> real) { p }\n',
      'let v: record{\n  x: real, // a\n  y: real  // b\n} = {x: 1, y: 2}\nfunction f(\n  p: record{\n    x: real, // a\n    y: real  // b\n  },\n  g: (\n    real, // c\n    real  // d\n  ) -> real,\n) {\n  p\n}\n',
    ],
  ])('%s', (_, source, expected) => {
    expect(format(source)).toBe(expected);
    expect(format(expected)).toBe(expected);
  });

  test('the parameters and the index of an assignment target keep their comments', () => {
    const source =
      'f(\n  x, // a\n  y  // b\n) = x + y\nL[\n  1, // a\n  2  // b\n] = 3\n';
    expect(format(source)).toBe(source);
  });

  test('the cursor stays on its token after a `>>` written on two lines', () => {
    const source =
      'type p = tuple<integer, tuple<\n  real, // a\n  real // b\n>>\nlet answer = 42\n';
    const result = formatEpsil(source, { cursor: source.indexOf('answer') });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.cursor).toBe(result.text.indexOf('answer'));
  });

  test('a long record type has a field on each line, with no comma after the last', () => {
    expect(
      format(
        'type state = record{position: tuple<real, real>, velocity: tuple<real, real>, mass: real, name: string}'
      )
    ).toBe(
      [
        'type state = record{',
        '  position: tuple<real, real>,',
        '  velocity: tuple<real, real>,',
        '  mass: real,',
        '  name: string',
        '}',
        '',
      ].join('\n')
    );
  });

  test('the arguments of a variant break, and a type among them stays on one line', () => {
    const expected = [
      'type event = data(',
      '  record{alpha: real, beta: real, gamma: real, delta: real},',
      '  integer',
      ')',
      '  | empty',
      '',
    ].join('\n');
    expect(
      format(
        'type event = data(record{alpha: real, beta: real, gamma: real, delta: real}, integer) | empty',
        40
      )
    ).toBe(expected);
    expect(format(expected, 40)).toBe(expected);
  });

  test('a type on two lines among the arguments of a variant', () => {
    expect(
      format(
        'type ev = data(record{alpha: real,\n  beta: real}, list<integer>) | empty\n'
      )
    ).toBe(
      'type ev = data(record{alpha: real, beta: real}, list<integer>) | empty\n'
    );
  });

  test('an exported sum type keeps its variant lines', () => {
    const expected = [
      'export type event = click(x: integer, y: integer)',
      '  | key(code: integer)',
      '  | scroll(delta: real, horizontal: boolean)',
      '',
    ].join('\n');
    expect(
      format(
        'export type event = click(x: integer, y: integer) | key(code: integer) | scroll(delta: real, horizontal: boolean)'
      )
    ).toBe(expected);
    expect(format(expected)).toBe(expected);
  });

  test('a comment after a field keeps the fields on lines of their own', () => {
    const source =
      'type point = record{\n  x: real, // abscissa\n  y: real\n}\n';
    expect(format(source)).toBe(source);
  });

  test('a long sum type has a variant on each line, after `|`', () => {
    expect(
      format(
        'type event = click(x: integer, y: integer) | key(code: integer) | scroll(delta: real, horizontal: boolean)'
      )
    ).toBe(
      [
        'type event = click(x: integer, y: integer)',
        '  | key(code: integer)',
        '  | scroll(delta: real, horizontal: boolean)',
        '',
      ].join('\n')
    );
  });

  test('a short sum type keeps its spelling, and a union in `<…>` does not break', () => {
    expect(format('type u = a|b')).toBe('type u = a|b\n');
    const union =
      'type u = list<integer | string | boolean | real | complex | tuple<real, real, real, real>>\n';
    expect(format(union)).toBe(union);
  });
});

describe('formatEpsil: a pragma whose value depends on the place or the time', () => {
  test('`#line` and `#column` after a line that the formatting joins', () => {
    expect(format('let a = [1,\n2]\nlet l = #line\nlet c =   #column\n')).toBe(
      'let a = [1, 2]\nlet l = #line\nlet c = #column\n'
    );
  });

  test('`#time` read at two different times', () => {
    // Each read of the seconds gives another value, as when a second passes
    // between the two parses of the formatter.
    let seconds = 0;
    const spy = jest
      .spyOn(Date.prototype, 'getSeconds')
      .mockImplementation(() => seconds++ % 60);
    try {
      const source = 'let t =  #time\n"{#time} {#line}"\n';
      expect(parseEpsil(source)[0]).not.toEqual(parseEpsil(source)[0]);
      expect(format(source)).toBe('let t = #time\n"{#time} {#line}"\n');
    } finally {
      spy.mockRestore();
    }
  });

  test('the value of a pragma carries its name, also under a sign', () => {
    const marked = (source: string): string =>
      JSON.stringify(
        parseEpsil(source, undefined, { pragmasAsWritten: true })[0]
      );
    expect(marked('\n#line')).toContain('"num":"2","pragma":"#line"');
    expect(marked('\n-#line')).toContain('"num":"-2","pragma":"#line"');
    expect(marked('#column')).toContain('"pragma":"#column"');
    expect(marked('#date')).toMatch(/"str":"\d{4}-\d\d-\d\d","pragma":"#date"/);
    expect(marked('#time')).toMatch(/"str":"\d\d:\d\d:\d\d","pragma":"#time"/);
    expect(marked('f(x = -#line) = x')).toContain('"pragma":"#line"');
    // A string that holds the value of a pragma names it in its place.
    expect(marked('"{#time}"')).toContain('"pragma":"#time"');
    expect(marked('"at {#time} on {#date}, {1 + 1}"')).toContain(
      '"pragma":"at #time on #date, "'
    );
    expect(marked('"line {#line}"')).toContain('"pragma":"#line"');
    // Without the option, the pragma is its value alone.
    expect(JSON.stringify(parseEpsil('#line')[0])).not.toContain('pragma');
  });

  test('the parser reads the same program with and without the key', () => {
    const strip = (x: unknown): unknown => {
      if (Array.isArray(x)) return x.map(strip);
      if (x === null || typeof x !== 'object') return x;
      return Object.fromEntries(
        Object.entries(x as Record<string, unknown>)
          .filter(([k]) => k !== 'pragma')
          .map(([k, v]) => [k, strip(v)])
      );
    };
    for (const source of [
      'function stamp(d = #date, n = #line) { d }',
      '#line(2)',
      'let y = 2 #line',
      '#line²x',
      '√#column x',
      '"{#date}, line {#line}"',
      'function f(s = "on {#date}") { s }',
      'let k = {"{#date}": 1, "{1 + 1}": 2}',
      '[1, 2, 3][#line]',
      '-#line',
      'let d = {#date: 1, "1970-01-01": 2}',
    ]) {
      const [plain, diagnostics] = parseEpsil(source);
      const [marked, diagnostics2] = parseEpsil(source, undefined, {
        pragmasAsWritten: true,
      });
      expect([source, strip(marked)]).toEqual([source, plain]);
      expect([source, diagnostics2]).toEqual([source, diagnostics]);
    }
  });

  test('a pragma where the parser needs a literal', () => {
    for (const source of [
      'function stamp(t = #time, n = -#line) { t }\n',
      'let d = {#date: 1, "1970-01-01": 2}\n',
    ])
      expect(format(source)).toBe(source);
  });

  test('a pragma is not a literal, nor another pragma', () => {
    // The formatter never writes one for the other. The comparison of two
    // programs must still tell them apart.
    const result = formatEpsil('let l = #line\n');
    expect(result.ok).toBe(true);
    const tree = (source: string): unknown =>
      parseEpsil(source, undefined, { pragmasAsWritten: true })[0];
    expect(tree('#line')).not.toEqual(tree('1'));
    expect(tree('#line')).not.toEqual(tree('#column'));
    expect(tree('-#line')).not.toEqual(tree('-1'));
    expect(tree('"at {#time}"')).not.toEqual(tree('"on {#time}"'));
    expect(tree('"at {#time}"')).not.toEqual(tree('"at {#date}"'));
  });
});

describe('formatEpsil: an `if` whose condition is a `match`', () => {
  test('one space before the body', () => {
    const source =
      'function f(a, b) {\n  if match a == b {\n    true => true\n    _ => false\n  } {\n    1\n  } else {\n    2\n  }\n}\n';
    expect(format(source)).toBe(source);
  });
});

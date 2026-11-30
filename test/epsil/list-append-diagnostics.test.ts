import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// The ways of JavaScript and Python to add to a list (CE-2174). An Epsil list
// is a value: it does not change in place, and `+` on two lists adds them
// element by element. The static check names `append` and offers the
// statement `xs = append(xs, e)`.
//

function check(source: string) {
  return checkEpsil(new ComputeEngine(), source).diagnostics.map((d) => ({
    severity: d.severity,
    code: d.message[0],
    args: d.message.slice(1),
    text: source.slice(d.range[0], d.range[1]),
    fixits: d.fixits?.map((f) => f[2]),
  }));
}

describe('xs.push(e) and xs.append(e) on a list', () => {
  test('push in a loop: an error with the fixit', () => {
    expect(check('let out = []\nfor x in [1, 2, 3] { out.push(x^2) }\nout'))
      .toMatchInlineSnapshot(`
      [
        {
          "args": [
            "out",
            "push",
            "x^2",
          ],
          "code": "list-changed-in-place",
          "fixits": [
            "out = append(out, x^2)",
          ],
          "severity": "error",
          "text": "out.push(x^2)",
        },
      ]
    `);
  });

  test('append replaces the dot-call message', () => {
    expect(check('let out = [1.5]\nout.append(3)')).toMatchObject([
      {
        code: 'list-changed-in-place',
        args: ['out', 'append', '3'],
        fixits: ['out = append(out, 3)'],
        text: 'out.append(3)',
      },
    ]);
  });

  test('a call that is not a statement of its own has no fixit', () => {
    for (const s of [
      'let out = [1]\nlet y = out.push(2)',
      'let out = [1]\nlet y = out.append(2)',
    ]) {
      const [d] = check(s);
      expect(d.code).toBe('list-changed-in-place');
      expect(d.fixits).toBeUndefined();
    }
  });

  test('in a function or a lambda: no fixit', () => {
    // In a function, a write to an outer variable needs the `scope`
    // effect, and in the body of a lambda `=` compares.
    for (const s of [
      'function f(xs: list<integer>) { xs.push(1) }',
      'let out = [1]\nfunction f() { out.append(2) }',
      'let out = [1]\nlet f = () => out.push(2)',
      'let out = [1]\nfunction g() { out += [2] }',
    ]) {
      const [d] = check(s);
      expect(d.code).toMatch(/list-changed-in-place|add-to-one-element-list/);
      expect(d.fixits).toBeUndefined();
    }
  });

  test('a list that the function declares: the fixit', () => {
    const s =
      'function squares(v) { let out = []\n for x in v { out.push(x^2) }\n out }';
    expect(check(s)[0].fixits).toEqual(['out = append(out, x^2)']);
    const fixed =
      'function squares(v) { let out = []\n for x in v { out = append(out, x^2) }\n out }\nsquares([1, 2, 3])';
    expect(executeEpsil(new ComputeEngine(), fixed).value.toString()).toBe(
      '[1,4,9]'
    );
  });

  test('several arguments', () => {
    for (const s of [
      'let out = [1]\nout.push(2, 3)',
      'let out = [1]\nout.append(2, 3)',
    ])
      expect(check(s)[0].fixits).toEqual(['out = append(out, 2, 3)']);
  });

  test('in an if block: the fixit', () => {
    expect(check('let out = [1]\nif true { out.push(2) }')[0].fixits).toEqual([
      'out = append(out, 2)',
    ]);
  });

  test('append on a value that is not a list keeps the dot-call message', () => {
    const [d] = check('let s = "ab"\ns.append(1)');
    expect(d.args.at(-1)).toBe('dot-call-not-a-protocol-function');
  });

  test('the fixit gives the list that the program meant', () => {
    const ce = new ComputeEngine();
    expect(
      executeEpsil(
        ce,
        'let out = []\nfor x in [1, 2, 3] { out = append(out, x^2) }\nout'
      ).value.toString()
    ).toBe('[1,4,9]');
  });
});

describe('xs += [e] on a list', () => {
  test('on a list with elements: a warning with no fixit, since the value is element-wise', () => {
    // The fixit of a warning must be safe to apply, and the append would
    // change the value.
    expect(check('let out = [1]\nout += [5]\nout')).toEqual([
      {
        severity: 'warning',
        code: 'add-to-one-element-list',
        args: ['out', '5'],
        fixits: undefined,
        text: 'out += [5]',
      },
    ]);
    // What `+=` gives: `5` added to each element.
    expect(
      executeEpsil(
        new ComputeEngine(),
        'let out = [1]\nout += [5]\nout'
      ).value.toString()
    ).toBe('[6]');
  });

  test('after `let out = []`: an error, since the addition fails', () => {
    expect(
      check('let out = []\nfor x in [1, 2, 3] { out += [x^2] }\nout')
    ).toMatchObject([
      {
        severity: 'error',
        code: 'add-to-one-element-list',
        fixits: ['out = append(out, x^2)'],
      },
    ]);
  });

  test('an empty list that is later assigned: a warning', () => {
    expect(check('let out = []\nout = [2]\nout += [3]')).toMatchObject([
      { severity: 'warning', code: 'add-to-one-element-list' },
    ]);
  });

  test('a parameter or a loop variable of the same name: a warning', () => {
    for (const s of [
      'let xs = []\nfunction bump(xs: list<integer>) { xs += [1]; xs }',
      'let xs = []\nfor xs in [[1], [2]] { xs += [1] }',
    ])
      expect(check(s)).toMatchObject([
        { severity: 'warning', code: 'add-to-one-element-list' },
      ]);
  });

  test('a membership test does not bind: still an error', () => {
    expect(
      check('let xs = []\nlet present = xs in [[], [1]]\nxs += [1]')
    ).toMatchObject([{ severity: 'error', code: 'add-to-one-element-list' }]);
  });

  test('a name declared again with elements: a warning', () => {
    expect(
      check('function g() { let xs = []\n xs }\nlet xs = [1, 2]\nxs += [3]')
    ).toMatchObject([{ severity: 'warning', code: 'add-to-one-element-list' }]);
  });

  test('two lists of the same length, and a number, are not reported', () => {
    expect(check('let v = [1, 2]\nv += [10, 20]\nv')).toEqual([]);
    expect(check('let v = [1, 2]\nv += 1\nv')).toEqual([]);
  });
});

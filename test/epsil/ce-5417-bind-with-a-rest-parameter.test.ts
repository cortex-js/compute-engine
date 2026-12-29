import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

/**
 * A rest parameter holds the list of every argument after the other
 * parameters. A `bind` parameter in the same function does not change that:
 * the value is the one of the function written without `bind`.
 */

const run = (source: string) =>
  executeEpsil(new ComputeEngine(), source).value.toString();

/** The parameters after `hold e`, with `bind` in place of `BIND`, the body, the
 * arguments after `w^2`, and the value. */
const CALLS: [string, string, string, string][] = [
  ['BIND v, ...p', 'p', 'w, 1, 2, 3', '[1,2,3]'],
  ['BIND v, ...p', 'p', 'w, 1', '[1]'],
  ['BIND v, ...p', 'p', 'w', '[]'],
  ['BIND v, ...p', 'Length(p)', 'w, 1, 2, 3', '3'],
  // An ordinary parameter between the two.
  ['BIND v, a, ...p', '(a, p)', 'w, 1, 2, 3', '(1, [2,3])'],
  // Arguments that a list gives.
  ['BIND v, ...p', 'p', 'w, 1, ...[2, 3]', '[1,2,3]'],
];

describe('CE-5417: A BIND PARAMETER AND A REST PARAMETER', () => {
  test.each(CALLS)('(hold e, %s) { %s } at %s', (params, body, args, value) => {
    for (const bind of ['', 'bind '])
      expect(
        run(
          `function z(hold e, ${params.replace('BIND ', bind)}) { ${body} }\nz(w^2, ${args})`
        )
      ).toBe(value);
  });

  test('the bound variable is the one of the caller', () => {
    expect(
      run(
        'function z(hold e, bind v, ...p) { D(e, v) + Length(p) }\nz(w^2, w, 1, 2, 3)'
      )
    ).toBe('2w + 3');
  });

  test('under N(), each argument is read exactly', () => {
    for (const bind of ['', 'bind '])
      expect(
        run(
          `function z(hold e, ${bind}v, ...p) { p[1] + p[2] + p[3] - 1 }\nN(z(w^2, w, 1/7, 2/7, 4/7))`
        )
      ).toBe('0');
  });
});

describe('CE-5417: a held rest parameter', () => {
  test.each([
    ['w, 1 + 1, 2, 3', '[2,2,3]'],
    ['w, 1 + 1', '[2]'],
    ['w', '[]'],
  ])('hold z(e, bind v, ...p) = p at %s', (args, value) => {
    for (const bind of ['', 'bind '])
      expect(run(`hold z(e, ${bind}v, ...p) = p\nz(w^2, ${args})`)).toBe(value);
  });

  // The variable of the sum is the one of the caller in each held argument.
  test('each held argument reads the bound variable', () => {
    expect(
      run('hold z(bind v, ...p) = Sum(p[1] + p[2], (v, 1, 3))\nz(k, k^2, k)')
    ).toBe('20');
  });
});

import { ComputeEngine } from '../../../src/compute-engine';
import { latexForm } from '../../latex-function-form';

// CE-2233: `\limits` and `\nolimits` after `\sum`, `\prod` or `\int` change
// only where TeX draws the bounds. Before the fix, the parser of `\sum` and
// `\prod` read `\limits` as the body, with the bounds as its subscript and
// superscript, and the integral did not skip `\nolimits`.

const ce = new ComputeEngine();
const raw = (s: string) => ce.parse(s, { form: 'raw' }).json;

describe('CE-2233 \\limits and \\nolimits on a big operator', () => {
  test.each([
    ['\\sum\\limits_{k=1}^{3} k', 'Sum', 6],
    ['\\sum\\nolimits_{k=1}^{3} k', 'Sum', 6],
    ['\\sum \\limits _{k=1}^{3} k', 'Sum', 6],
    ['\\prod\\limits_{k=1}^{3} k', 'Product', 6],
    ['\\prod\\nolimits_{k=1}^{3} k', 'Product', 6],
  ])('%s', (latex, head, value) => {
    expect(raw(latex)).toEqual([head, 'k', ['Tuple', 'k', 1, 3]]);
    expect(ce.parse(latex).evaluate().json).toEqual(value);
  });

  test('\\sum\\limits with no bounds', () => {
    expect(raw('\\sum\\limits k')).toEqual(['Sum', 'k']);
  });

  test.each(['\\int\\limits_0^1 x\\,dx', '\\int\\nolimits_0^1 x\\,dx'])(
    '%s',
    (latex) => {
      expect(raw(latex)).toEqual(
        latexForm(['Integrate', 'x', ['Tuple', 'x', 0, 1]])
      );
      expect(ce.parse(latex).evaluate().json).toEqual(['Rational', 1, 2]);
    }
  );
});

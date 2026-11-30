import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { formatEpsil } from '../../src/epsil/format-epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { serializeEpsil } from '../../src/epsil/serialize-epsil';

//
// `t -= e` is `t += -e`: it parses to `["AddTo", t, ["Negate", e]]`
// (`src/epsil/operators.ts`, the `SubtractFrom` row), and the serializer
// prints that form as `t -= e`.
//

const ce = new ComputeEngine();

/** The MathJSON of the last statement, without offsets, and the codes of
 * the diagnostics. */
function parsed(source: string): [unknown, string[]] {
  const [ast, diagnostics] = parseEpsil(source);
  const block = ce.box(ast as never, { form: 'raw' }).json;
  return [
    Array.isArray(block) && block[0] === 'Program' ? block.at(-1) : block,
    diagnostics.map((d) => d.message[0]),
  ];
}

function value(source: string): string {
  const result = executeEpsil(new ComputeEngine(), source);
  const errors = result.diagnostics
    .filter((d) => d.severity === 'error')
    .map((d) => d.message[0]);
  return errors.length > 0 ? errors.join(', ') : String(result.value);
}

describe('-=', () => {
  test('parses to AddTo with a negated operand', () => {
    expect(parsed('s -= a + b')).toEqual([
      ['AddTo', 's', ['Negate', ['Add', 'a', 'b']]],
      [],
    ]);
    expect(parsed('L[i] -= 1')).toEqual([
      ['AddTo', ['At', 'L', 'i'], ['Negate', 1]],
      [],
    ]);
  });

  test('prints as written', () => {
    for (const source of ['s -= a + b', 'L[i] -= 1', 's -= -3']) {
      const [ast] = parseEpsil(source);
      expect(serializeEpsil(ast)).toBe(source);
      const formatted = formatEpsil(`${source}\n`);
      expect(formatted.ok && formatted.text).toBe(`${source}\n`);
    }
  });

  test.each([
    ['let s = 10\ns -= 2 + 3\ns', '5'],
    ['let s = 10\ns -= -3\ns', '13'],
    ['let L = [10, 20, 30]\nL[2] -= 5\nL', '[10,15,30]'],
    [
      'let n = 3\nlet out = []\nwhile n > 0 {\n  out = append(out, n)\n  n -= 1\n}\nout',
      '[3,2,1]',
    ],
    // An accumulator of a parallel loop, as with `+=`.
    ['let s = 0\nparallel for k in 1..4 { s -= k }\ns', '-10'],
  ])('%s', (source, expected) => {
    expect(value(source)).toBe(expected);
  });

  test('the targets and the chains of +=', () => {
    expect(parsed('3 -= 1')).toEqual(['Nothing', ['add-to-target']]);
    expect(parsed('p.x -= 1')).toEqual(['Nothing', ['add-to-target']]);
    expect(parsed('let x = 1\nx -= y -= 2')[1]).toContain('chained-assignment');
  });
});

import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3830: the pragmas `#date`, `#time`, `#url` and `#filename` give a
// string, as `src/epsil/docs/pragmas.md` says. Before the fix they gave a
// bare JavaScript string, which MathJSON reads as a symbol name, and
// `#date` and `#time` gave the error "Invalid symbol `invalid-first-char`".
//

const ce = new ComputeEngine();

function run(
  source: string,
  url?: string
): { value: string; symbol: string | undefined; printed: string[] } {
  const printed: string[] = [];
  ce.effects = {
    console: {
      log: (line) => void printed.push(line),
      readLine: () => undefined,
    },
  };
  const result = executeEpsil(ce, source, url ? { url } : undefined);
  return {
    value: result.value.toString(),
    symbol: result.value.symbol,
    printed,
  };
}

describe('CE-3830 THE PRAGMAS #date AND #time', () => {
  test('the witness: print(#time)', () => {
    const { value, printed } = run('print(#time)');
    expect(value).not.toContain('Error');
    expect(printed).toHaveLength(1);
    expect(printed[0]).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  test('print(#date)', () => {
    const { value, printed } = run('print(#date)');
    expect(value).not.toContain('Error');
    expect(printed).toHaveLength(1);
    expect(printed[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test('the value of #date is a string', () => {
    expect(run('#date').value).toMatch(/^"\d{4}-\d{2}-\d{2}"$/);
    expect(run('length(#time)').value).toBe('8');
  });

  test('#url and #filename give a string when the host supplies a URL', () => {
    const url = 'file:///home/user/my-program.epsil';
    expect(run('#url', url).value).toBe(`"${url}"`);
    expect(run('print(#filename)', url).printed).toEqual(['my-program.epsil']);
  });

  test('#url and #filename give nothing when no URL is supplied', () => {
    expect(run('#url').symbol).toBe('Nothing');
    expect(run('#filename').symbol).toBe('Nothing');
  });
});

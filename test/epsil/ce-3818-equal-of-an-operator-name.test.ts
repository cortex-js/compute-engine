import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3818: a symbol that names an operator (`Hold`) has the definition of the
// operator, but it is not a call of it. The `eq` handler of the definition
// compares calls only, so `Equal` does not ask it for a symbol: `Hold == Hold`
// is `true`, as `Sin == Sin` is.
//

describe('CE-3818: EQUAL OF THE NAME OF AN OPERATOR', () => {
  let logged: string[];
  let spy: jest.SpyInstance;
  beforeEach(() => {
    logged = [];
    spy = jest
      .spyOn(console, 'log')
      .mockImplementation((...args: unknown[]) => {
        logged.push(args.join(' '));
      });
  });
  afterEach(() => spy.mockRestore());

  test('the witness: head(quoted) == Hold is true', () => {
    const ce = new ComputeEngine();
    const { diagnostics } = executeEpsil(
      ce,
      `let quoted = Hold(2 + 3 * 4)
print(head(quoted), head(quoted) == Hold, head(quoted) === Hold)
print(head(x + 1) == Add, head(sin(x)) == Sin)`
    );
    expect(diagnostics).toEqual([]);
    expect(logged).toEqual(['Hold true true', 'true true']);
  });

  test('each operator name with an eq handler equals itself', () => {
    const ce = new ComputeEngine();
    // Before the fix, the first five gave `False` and `Measurement`
    // overflowed the stack.
    for (const name of [
      'Hold',
      'List',
      'Set',
      'Tuple',
      'Interval',
      'Measurement',
      'Equal',
      'Quantity',
    ]) {
      expect([name, ce.box(['Equal', name, name]).evaluate().json]).toEqual([
        name,
        'True',
      ]);
      expect([name, ce.box(['NotEqual', name, name]).evaluate().json]).toEqual([
        name,
        'False',
      ]);
    }
  });

  test('a call of Hold is still compared by its handler', () => {
    const ce = new ComputeEngine();
    const value = (json: any) => ce.box(json).evaluate().json;
    expect(value(['Equal', ['Hold', 1], ['Hold', 1]])).toBe('True');
    expect(value(['Equal', ['Hold', 1], ['Hold', 2]])).toBe('False');
    expect(value(['Equal', ['Hold', 1], 'Hold'])).toBe('False');
    expect(value(['Equal', 'Hold', ['Hold', 1]])).toBe('False');
  });
});

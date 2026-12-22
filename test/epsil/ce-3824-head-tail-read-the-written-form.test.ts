import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3824: `Head` and `Tail` read their argument as written, for every kind of
// argument. A variable stands for the value it holds, so `let` is the way to
// inspect the value of a call or of an indexing.
//

describe('CE-3824: HEAD AND TAIL READ THE WRITTEN FORM', () => {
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

  const run = (source: string): string[] => {
    const { diagnostics } = executeEpsil(new ComputeEngine(), source);
    expect(diagnostics).toEqual([]);
    return logged;
  };

  test('the witness: a call and an indexing as written, a variable by its value', () => {
    expect(
      run(`print([tail(toDNF((a or b) and c))])
let d = toDNF((a or b) and c)
print([tail(d)])
print([tail(max(1, 2) + x)])
let sol = rSolve([a(n + 1) == 2 * a(n), a(0) == 3], a, n)
print(head(sol[1]))
let eq = sol[1]
print(head(eq))`)
    ).toEqual(['[(a || b) && c]', '[a && c,b && c]', '[2,x]', 'At', 'Equal']);
  });

  test('a sum is read as written too: the operands keep the written order', () => {
    // The value of both sums is `x + 2`. Each written operand is evaluated.
    expect(
      run(`print([tail(max(1, 2) + x)], [tail(x + max(1, 2))])
print(head(1 + 2), [tail(1 + 2)])
let s = max(1, 2) + x
print([tail(s)])`)
    ).toEqual(['[2,x] [x,2]', 'Add [1,2]', '[x,2]']);
  });

  test('evaluate is a call like the others', () => {
    expect(
      run(`print(head(evaluate(toDNF((a or b) and c))))
let v = evaluate(toDNF((a or b) and c))
print(head(v))`)
    ).toEqual(['Evaluate', 'Or']);
  });
});

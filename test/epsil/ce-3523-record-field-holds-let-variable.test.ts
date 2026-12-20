/**
 * CE-3523: the constructor of an object type, and a function of the host,
 * accept a record argument with a field that is a `let` variable with no
 * declared type. The type of `let a = {x: 1}` is `dictionary<number>`, which
 * does not state the keys, so the type of `{p: a}` does not match
 * `record{p: record{x: number}}`. The call checks the entries of the value
 * before the handler runs (CE-3477), so the field is now read at its type, as
 * for a user function.
 */
import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

function run(source: string, ce = new ComputeEngine()): string {
  return executeEpsil(ce, source).value.toString();
}

const BOX = 'type alias box = record{p: record{x: number}}\n';
const O = BOX + 'type o = object{b: box}\n';

let calls = 0;
function withHost(): ComputeEngine {
  const ce = new ComputeEngine();
  calls = 0;
  ce.declare('h', {
    signature: '(record{p: record{x: number}}) -> string',
    evaluate: (_ops, { engine }) => {
      calls += 1;
      return engine.string('called');
    },
  });
  return ce;
}

describe('A RECORD WITH A FIELD THAT IS A LET VARIABLE', () => {
  test('the witness of the constructor', () => {
    expect(run(O + 'let a = {x: 1}\no(b: {p: a}).b.p.x')).toBe('1');
  });

  test('the witness of the function call', () => {
    expect(run(BOX + 'f(b: box) = b.p.x\nlet a = {x: 1}\nf({p: a})')).toBe('1');
  });

  test('a function of the host', () => {
    expect(run('let a = {x: 1}\nh({p: a})', withHost())).toBe('"called"');
    expect(calls).toBe(1);
    // The handler does not run with a value that does not fit.
    expect(run('let a = {y: 1}\nh({p: a})', withHost())).toMatch(
      /incompatible-type/
    );
    expect(calls).toBe(0);
  });

  test('a function of the host with only an evaluateAsync handler', async () => {
    const ce = new ComputeEngine();
    let n = 0;
    ce.declare('ha', {
      signature: '(record{p: record{x: number}}) -> string',
      evaluateAsync: async (_ops, { engine }) => {
        n += 1;
        return engine.string('called');
      },
    });
    executeEpsil(ce, 'let a = {x: 1}\nlet b = {y: 1}');
    const fits = ce.box(['ha', ['Dictionary', ['Tuple', "'p'", 'a']]]);
    expect((await fits.evaluateAsync()).toString()).toBe('"called"');
    expect(n).toBe(1);
    const other = ce.box(['ha', ['Dictionary', ['Tuple', "'p'", 'b']]]);
    expect((await other.evaluateAsync()).toString()).toMatch(
      /incompatible-type/
    );
    expect(n).toBe(1);
  });

  test('a value that does not fit is refused when the call runs', () => {
    expect(run(O + 'let a = {y: 1}\no(b: {p: a}).b.p.x')).toMatch(
      /incompatible-type/
    );
    expect(run(O + 'let a = {x: 1, y: 2}\no(b: {p: a}).b.p.x')).toMatch(
      /incompatible-type/
    );
    expect(run(O + 'let a = {x: "s"}\no(b: {p: a}).b.p.x')).toMatch(
      /incompatible-type/
    );
  });

  test('the field stores the value of the variable at the call', () => {
    expect(
      run(O + 'let a = {x: 1}\nlet c = o(b: {p: a})\na["x"] = 5\nc.b.p.x')
    ).toBe('1');
    expect(run(O + 'let a = {x: 1}\no(b: {p: {...a, x: 3}}).b.p.x')).toBe('3');
  });
});

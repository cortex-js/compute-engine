import { ComputeEngine, isFunction } from '../../src/compute-engine.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

// Record both the call order and the result. Swapping the operands of a
// commutative operation can preserve its value while changing the trace.
const trace = `let n=0
function tick(x:real) scope {n=n*10+x
x}
`;

describe('Checked machine operand order', () => {
  test.each([
    'let v=2*pi*tick(1)',
    'let v=tick(1)-ExponentialE',
    'let v=tick(1)-1/2',
    'let v=tick(1)+1/2+tick(3)',
    'function f(a:real,b:real) scope {(b-a)/2*(tick(a)+tick(b))}\nlet v=f(1,3)',
    'function f(x:real,h:real) scope {tick(2)*(1-x)*h}\nlet v=f(0.25,4)',
    'function f(x:real) scope {2/((1-x^2)*tick(x)^2)}\nlet v=f(2)',
    'function f(t:real,h:real,k:integer) scope {(tick(t+1)-tick(t-1))/(2*h/2^k)}\nlet v=f(2,4,3)',
  ])('preserves effects across stable scalar terms in %s', (body) => {
    const source = trace + body + '\n[n,v]';
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.jit = 'off';
    const { value, diagnostics } = executeEpsil(ce, source, { mode: 'interpret' });
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    if (!isFunction(value, 'List')) throw Error('Expected a numerical trace.');
    const expected = value.ops.map((x) => x.N().re);
    const result = compileEpsil(source, { structured: true });
    if (result.kind !== 'compiled') throw Error(result.message);
    const entry = result.program.link();
    for (let i = 0; i < 2; i++) expect(entry.run()).toStrictEqual(expected);
  });

  test.each([
    trace + 'tick(1)*(1-n)*2',
    trace + 'tick(1)*(1-tick(2))*3',
    trace + 'tick(3)/2*tick(1)',
    trace + '(tick(3)-tick(1)+tick(2))/2',
    trace + 'tick(1)*2/(tick(3)*tick(2))',
    'let a=[1]\nfunction mark(x:real) scope {a[1]=3\nx}\nmark(1)*(1-a[1])*2',
    'let e=1\nfunction setE(x) scope {e=4\nx}\nsetE(1)*(1-e)*2',
  ])('declines an unproven order before entry for %s', (body) => {
    expect(compileEpsil('print(1)\n' + body, { structured: true })).toMatchObject({
      kind: 'declined',
      message: expect.stringMatching(/operand (evaluation order|origins)/),
    });
  });
});

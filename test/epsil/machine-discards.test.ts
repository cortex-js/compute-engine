import { ComputeEngine, isFunction } from '../../src/compute-engine.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

describe('Discarded machine bindings', () => {
  test.each([
    'let (a,_)=(1,2)\nlet (b,_)=(3,4)\n[a,b]',
    'let (a,_,_,b)=(2,3,4,5)\n[a,b]',
    'let (a,(_,b))=(1,(3,4))\n[a,b]',
    'let a=0\nfor (x,_) in [(1,2),(3,4)] {a+=x}\n[a]',
    'let n=0\nfunction next() scope {n+=1\nn}\nlet (a,_)=(next(),next())\n[a,n]',
  ])('preserves the remaining positions and effects in %s', (source) => {
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.jit = 'off';
    const ref = executeEpsil(ce, source, { mode: 'interpret' });
    if (!isFunction(ref.value, 'List')) throw Error('Expected a list.');
    const expected = ref.value.ops.map((x) => x.re);
    const unit = compileEpsil(source, { structured: true });
    if (unit.kind !== 'compiled') throw Error(unit.message);
    const entry = unit.program.link();
    for (let i = 0; i < 2; i++) expect(entry.run()).toStrictEqual(expected);
  });

  test('the discarded component cannot be read as a variable', () => {
    expect(compileEpsil('let (a,_)=(1,2)\n[a,_]', { structured: true }).kind)
      .toBe('declined');
  });
});

import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-2638: a field read on a tuple whose elements have no names
// (`let p = (3, 4); p.x`) gave the error "expected `dictionary | object |
// record | tuple`, got `tuple<integer, integer>`", which says that a tuple
// was expected and a tuple was given. The read now gives the error of a name
// that the value does not have, as on a named tuple, and on a named tuple
// the error names the elements that the tuple has.
//

function run(source: string): { value: string; messages: string[] } {
  const r = executeEpsil(new ComputeEngine(), source);
  return {
    value: r.value.toString(),
    messages: r.diagnostics.map((d) => String(d.message[1])),
  };
}

describe('a field read on a tuple', () => {
  test('a tuple with no element names has no field', () => {
    expect(run('let p = (3, 4)\np.x').value).toBe(
      'Error(ErrorCode("unknown-field", "x"), "(3, 4)")'
    );
  });

  test('the diagnostic of a statement that is not the last one', () => {
    expect(run('let p = (3, 4)\np.x + 1\n2')).toEqual({
      value: '2',
      messages: ['`x` is not a field at `(3, 4)`'],
    });
  });

  test('a nominal type defined as a tuple with no element names keeps the type error, which names the type', () => {
    expect(
      run('type Pair = tuple<integer, integer>\nlet p = Pair(3, 4)\np.x').value
    ).toContain(
      'ErrorCode("incompatible-type", "dictionary | object | record | tuple", "Pair")'
    );
  });

  test('a type alias of a tuple with no element names, declared with the API', () => {
    const ce = new ComputeEngine();
    ce.declareType('T2', 'tuple<integer, integer>', { alias: true });
    ce.declare('q', 'T2');
    ce.assign('q', ce.tuple(3, 4));
    expect(ce.box(['Field', 'q', "'x'"]).evaluate().toString()).toContain(
      'ErrorCode("unknown-field", "x")'
    );
  });

  test('a named tuple names its elements', () => {
    const P = 'type P = tuple<x: integer, y: integer>\nlet p = P(3, 4)\n';
    expect(run(`${P}p.z`).value).toBe(
      'Error(ErrorCode("unknown-field", "z", "x, y"), "P(3, 4)")'
    );
    expect(run(`${P}p.z + 1\n2`).messages).toEqual([
      '`z` is not a field; the fields are `x`, `y` at `P(3, 4)`',
    ]);
    expect(run(`${P}p.y`).value).toBe('4');
  });

  test('a value that is not a tuple keeps the type error', () => {
    expect(run('let n = 5\nn.x').value).toBe(
      'Error(ErrorCode("incompatible-type", "dictionary | object | record | tuple", "5"), 5)'
    );
  });
});

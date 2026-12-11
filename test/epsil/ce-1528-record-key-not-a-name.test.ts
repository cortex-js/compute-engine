import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { parseType } from '../../src/common/type/parse';
import { typeToString } from '../../src/common/type/serialize';

//
// CE-1528: a dictionary literal whose key is not a plain name
// (`{"first-name" -> 0}`) had the type `dictionary<integer>`, not the record
// of its keys, so a declaration `let a: record{`first-name`: integer}` with
// that literal was refused. The type of a dictionary literal is now the
// record of its keys for every key, and the record type serializes with the
// key in backticks and parses back.
//

function run(source: string): { value: string; messages: string[] } {
  const r = executeEpsil(new ComputeEngine(), source);
  return {
    value: r.value.toString(),
    messages: r.diagnostics.map((d) => String(d.message[1])),
  };
}

describe('a record key that is not a plain name', () => {
  test('a declared record gets a literal value', () => {
    expect(
      run('let a: record{`first-name`: integer} = {"first-name" -> 0}\na')
    ).toEqual({ value: '{"first-name" -> 0}', messages: [] });
    expect(
      run(
        'let a: record{`first-name`: integer} = {"first-name" -> 0}\na = {"first-name" -> 5}\na["first-name"]'
      )
    ).toEqual({ value: '5', messages: [] });
  });

  test('the type of a dictionary literal is the record of its keys', () => {
    expect(run('type({"first-name" -> 0, "zip code" -> 1.5})').value).toBe(
      'TypeFrom("record{`first-name`: integer, `zip code`: real}")'
    );
    expect(run('type({"true" -> 0, "NaN" -> 0, x -> 0})').value).toBe(
      'TypeFrom("record{`true`: integer, `NaN`: integer, x: integer}")'
    );
  });

  test('the type of such a literal round-trips', () => {
    const ce = new ComputeEngine();
    for (const key of ['first-name', 'zip code', 'true', '__proto__', 'a`b']) {
      const t = ce.box({ dict: { [key]: 1 } } as never).type.type;
      expect(typeof t === 'object' && t.kind).toBe('record');
      const s = typeToString(t);
      expect(parseType(s)).toEqual(t);
      expect(typeToString(parseType(s))).toBe(s);
    }
  });

  test('a dictionary still gets such a literal', () => {
    expect(
      run('let d: dictionary<integer> = {"a-b" -> 0}\nd = {"c d" -> 3}\nd')
    ).toEqual({ value: '{"c d" -> 3}', messages: [] });
  });
});

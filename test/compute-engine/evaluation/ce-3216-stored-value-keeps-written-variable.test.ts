/**
 * CE-3216: a value that the engine cannot decide yet (an `If` whose condition
 * reads a free name), stored in a variable, keeps the name of a variable at
 * each read that a write of it by the value can precede. Replacing the read
 * with the value the variable holds at the store, and not the write, gave the
 * old value once the branch was taken. The other reads are still replaced
 * (`snapshotRunVariables`). A write by a function that the value calls is
 * not followed (CE-3307).
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

function run(src: string): { ce: ComputeEngine; value: any } {
  const ce = new ComputeEngine();
  const result: any = executeEpsil(ce, src);
  expect(result.diagnostics ?? []).toEqual([]);
  return { ce, value: result.value };
}

describe('a stored value that writes a variable keeps its name', () => {
  test.each([
    [
      'an assignment, then a read',
      'let n = 0\nlet y = if m > 0 { n = 7; n } else { 0 }\ny',
      '["If",["Less",0,"m"],["Block",["Assign","n",7],"n"],["Block",0]]',
      '7',
    ],
    [
      'a compound assignment keeps its target',
      'let n = 0\nlet y = if m > 0 { n += 7; n } else { 0 }\ny',
      '["If",["Less",0,"m"],["Block",["AddTo","n",7],"n"],["Block",0]]',
      '7',
    ],
    [
      'a variable that is not written is still replaced',
      'let n = 0\nlet k = 4\nlet y = if m > 0 { n = 7; n + k } else { k }\ny',
      '["If",["Less",0,"m"],["Block",["Assign","n",7],["Add","n",4]],["Block",4]]',
      '11',
    ],
    [
      'the other branch reads the value at the store',
      'let n = 0\nlet y = if m > 0 { n = 7; n + 1 } else { n }\ny',
      '["If",["Less",0,"m"],["Block",["Assign","n",7],["Add","n",1]],["Block",0]]',
      '8',
    ],
    [
      'the value of an assignment reads the value at the store',
      'let n = 1\nlet y = if m > 0 { n = n + 1; n } else { 0 }\ny',
      '["If",["Less",0,"m"],["Block",["Assign","n",2],"n"],["Block",0]]',
      '2',
    ],
    [
      'a loop reads the name before and after its write',
      'let n = 0\nlet y = if m > 0 { while n < 3 { n = n + 1 }; n } else { 0 }\ny',
      '["If",["Less",0,"m"],["Block",["Loop",["Block",["If",["Not",["Less","n",3]],["Break"]],["Block",["Assign","n",["Add","n",1]]]]],"n"],["Block",0]]',
      '3',
    ],
    [
      'a function literal that is not called writes nothing',
      'let n = 0\nlet y = if m > 0 { [() => { n = 7; 0 }, n] } else { 0 }\nn = 100\ny',
      '["If",["Less",0,"m"],["Block",["List",["Function",["Block",["Assign","n",7],0]],0]],["Block",0]]',
      '[() => {\n    Assign(n, 7);\n     0\n},0]',
    ],
    [
      'a closure that is read and not called writes nothing',
      'let n = 0\nlet c = () => { n = 7; 0 }\nlet y = if m > 0 { [c, n] } else { 0 }\nn = 100\ny',
      '["If",["Less",0,"m"],["Block",["List",["Function",["Block",["Assign","n",7],0]],0]],["Block",0]]',
      '[() => {\n    Assign(n, 7);\n     0\n},0]',
    ],
    [
      'a case of a match does not see the write of another case',
      'let n = 0\nlet k = 2\nlet y = if m > 0 { match k {\n 1 => { n = 7; n }\n _ => n\n} } else { 0 }\nn = 100\ny',
      '["If",["Less",0,"m"],["Block",["Match",2,["MatchCase",1,["Block",["Assign","n",7],"n"]],["MatchCase","_",0]]],["Block",0]]',
      '0',
    ],
    [
      'a local of a called function is not a write of the caller',
      'function sq(x) { let r = x * x; r }\nlet r = 2\nlet y = if m > 0 { sq(3) + r } else { 0 }\nr = 100\ny',
      '["If",["Less",0,"m"],["Block",["Add",2,["sq",3]]],["Block",0]]',
      '11',
    ],
    [
      'the index of an element target reads the value at the store',
      'let L = [0, 0]\nlet k = 1\nlet y = if m > 0 { L[k] += 7; L } else { 0 }\nk = 2\ny',
      '["If",["Less",0,"m"],["Block",["AddTo",["At","L",1],7],"L"],["Block",0]]',
      '[7,0]',
    ],
    [
      'a function that writes the head of its own call keeps the function',
      'let g = () => 1\nlet f = () => 2\nfunction reset() scope { f = g; 0 }\nf = () => { reset(); 5 }\nlet y = if m > 0 { f() } else { 0 }\nf = () => 9\ny',
      '["If",["Less",0,"m"],["Block",["Apply",["Function",["Block",["reset"],5]]]],["Block",0]]',
      '5',
    ],
    [
      'an argument is read before the called function writes it',
      'let n = 0\nfunction w(a) scope { n = 7; a }\nlet y = if m > 0 { w(n) } else { 0 }\nn = 100\ny',
      '["If",["Less",0,"m"],["Block",["w",0]],["Block",0]]',
      '0',
    ],
    [
      'an element is read before a later element writes it',
      'let n = 0\nlet c = () => { n = 7; 0 }\nlet y = if m > 0 { [n, c()] } else { 0 }\nn = 100\ny',
      '["If",["Less",0,"m"],["Block",["List",0,["Apply",["Function",["Block",["Assign","n",7],0]]]]],["Block",0]]',
      '[0,0]',
    ],
  ])('%s', (_, src, form, after) => {
    const { ce, value } = run(src);
    expect(JSON.stringify(value.json)).toBe(form);
    ce.assign('m', 5);
    expect(value.evaluate().toString()).toBe(after);
  });

  // After the call, the local `n` has no binding, and the read is an error,
  // as for the same `If` as the last statement (CE-1330, CE-3305): never the
  // old value `0`.
  test('a local of a call keeps its name', () => {
    const { value } = run(
      'function f() {\n  let n = 0\n  let y = if m > 0 { n = 7; n } else { 0 }\n  y\n}\nf()'
    );
    expect(JSON.stringify(value.json)).toBe(
      '["If",["Less",0,"m"],["Block",["Assign","n",7],"n"],["Block",0]]'
    );
  });

  test('a local of a called function is not a write of a local of the caller', () => {
    const { value } = run(
      'function sq(x) { let r = x * x; r }\nfunction f() { let r = 2; let y = if m > 0 { sq(3) + r } else { 0 }; y }\nf()'
    );
    expect(JSON.stringify(value.json)).toBe(
      '["If",["Less",0,"m"],["Block",["Add",2,["sq",3]]],["Block",0]]'
    );
  });

  test('a local of a call that is not written is replaced', () => {
    const { value } = run(
      'function f(a) {\n  let k = 3\n  let y = if m > 0 { k + a } else { k }\n  y\n}\nf(2)'
    );
    expect(JSON.stringify(value.json)).toBe(
      '["If",["Less",0,"m"],["Block",5],["Block",3]]'
    );
  });

  test.each([
    [
      'a held write does not run, and the read after it reads the value at the store',
      ['Block', ['Hold', ['Assign', 'n', 7]], 'n'],
      '["If","C",["Block",["Hold",["Assign","n",7]],0],0]',
    ],
    [
      'a released write runs, and the read after it keeps its name',
      ['Block', ['ReleaseHold', ['Hold', ['Assign', 'n', 7]]], 'n'],
      '["If","C",["Block",["ReleaseHold",["Hold",["Assign","n",7]]],"n"],0]',
    ],
  ])('%s', (_, branch, form) => {
    const ce = new ComputeEngine();
    ce.declare('C', 'boolean');
    const r = ce
      .box([
        'Block',
        ['Declare', 'n', "'unknown'", 0],
        ['Declare', 'y', "'unknown'", ['If', 'C', branch as any, 0]],
        ['Assign', 'n', 100],
        'y',
      ])
      .evaluate();
    expect(JSON.stringify(r.json)).toBe(form);
  });

  test('an index read after a write in an earlier index keeps its name', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Block',
        ['Declare', 'k', "'unknown'", 1],
        [
          'Declare',
          'h',
          "'unknown'",
          [
            'Hold',
            ['Assign', ['At', 'A', ['Block', ['Assign', 'k', 2], 1], 'k'], 7],
          ],
        ],
        'h',
      ])
      .evaluate();
    expect(JSON.stringify(r.json)).toBe(
      '["Hold",["Assign",["At","A",["Block",["Assign","k",2],1],"k"],7]]'
    );
  });

  test('a function definition writes no variable of its argument', () => {
    const ce = new ComputeEngine();
    ce.declare('C', 'boolean');
    const r = ce
      .box([
        'Block',
        ['Declare', 'x', "'unknown'", 3],
        [
          'Declare',
          'y',
          "'unknown'",
          [
            'If',
            'C',
            ['Block', ['Assign', ['f', 'x'], ['Power', 'x', 2]], 'x'],
            0,
          ],
        ],
        ['Assign', 'x', 100],
        'y',
      ])
      .evaluate();
    expect(JSON.stringify(r.json)).toBe(
      '["If","C",["Block",["Assign",["f","x"],9],3],0]'
    );
  });

  test('the index of a sequence definition is not a read', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Block',
        ['Declare', 'n', "'unknown'", 3],
        [
          'Declare',
          'h',
          "'unknown'",
          ['Hold', ['Assign', ['Subscript', 'a', 'n'], ['Add', 'n', 1]]],
        ],
        'h',
      ])
      .evaluate();
    expect(JSON.stringify(r.json)).toBe(
      '["Hold",["Assign",["Subscript","a","n"],["Add",3,1]]]'
    );
  });

  test('a held value that writes a local keeps it', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Block',
        ['Declare', 'b', "'unknown'", 1],
        [
          'Declare',
          'h',
          "'unknown'",
          ['Hold', ['Block', ['AddTo', 'b', 4], 'b']],
        ],
        'h',
      ])
      .evaluate();
    expect(JSON.stringify(r.json)).toBe(
      '["Hold",["Block",["AddTo","b",4],"b"]]'
    );
  });
});

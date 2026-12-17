import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil';

// The callback of a `map` that is read through the fused loop
// (`lowerMapSpine`, `library/map-lowering.ts`) reads the locals of the block
// it is written in, also when the scope it is written in has no activation
// on the links: the frame of the outer names of a `let` whose name has an
// outer binding (CE-3388), or the scope of a comprehension (CE-3285). The
// values were read in the template of the block, which holds none: the read
// gave `read-before-initialization`, or the value of another call of the
// same function.

const H = 'function h() { let n = 1; let r = map(x => x + n, 1..4); r }\n';

const PROGRAMS: [name: string, source: string, value: string][] = [
  [
    'the caller stores the result in the same name',
    `${H}let r = h()\nr`,
    '[2,3,4,5]',
  ],
  ['the name is assigned later', `${H}let r = [0]\nr = h()\nr`, '[2,3,4,5]'],
  [
    'a block',
    'let r = do { let n = 1; let r = map(x => x + n, 1..4); r }\nr',
    '[2,3,4,5]',
  ],
  [
    'the map is an operand of the initial value',
    'let r = 0\nfunction h() { let n = 1; let r = sum(map(x => x + n, 1..4)); r }\nh()',
    '14',
  ],
  [
    'a map of a map',
    'let r = 0\nfunction h() { let n = 1; let r = listFrom(map(y => y * 2, map(x => x + n, 1..3))); r }\nh()',
    '[4,6,8]',
  ],
  [
    'a function in a function',
    'let r = 0\nfunction g() { function h() { let n = 1; let r = listFrom(map(x => x + n, 1..3)); r }; h() }\ng()',
    '[2,3,4]',
  ],
  [
    'each iteration of a loop',
    'let r = 0\nlet out = []\nfor i in 1..2 { let n = i; let r = sum(map(x => x + n, [1, 2])); out = [...out, r] }\nout',
    '[5,7]',
  ],
  [
    'a local function',
    'function h() { let n = 1; let rd = () => n; let r = map(x => x + rd(), 1..4); r }\nlet r = h()\nr',
    '[2,3,4,5]',
  ],
  // The initial value still reads the outer binding of the declared name.
  [
    'the outer binding of the name and a local',
    'let k = 5\ndo { let m = 100; let k = sum(map(x => x + k + m, [1, 2])); k }',
    '213',
  ],
  // A write lands in the activation of the block, which two maps share.
  [
    'two maps of one block write the same local',
    'let r = 0\nlet s = 0\ndo { let k = 0; let bump = (x) => { k += 1; x + k }; let r = sum(map(x => bump(x), 1..4)); let s = sum(map(x => bump(x), 1..4)); [r, s, k] }',
    '[20,36,8]',
  ],
  [
    'a callback writes a local of the function',
    'let r = 0\nfunction h() scope { let k = 0; let bump = (x) => { k += 1; x + k }; let r = sum(map(x => bump(x), 1..4)); [r, k] }\nh()',
    '[20,4]',
  ],
  // The map of one call is read in another call of the same function: its
  // callback reads the locals of the call that made it.
  [
    'a map that a later call of the function reads',
    'let q = 0\nlet s = 0\nlet keep = []\nfunction f(a) scope { let n = a; function g(y) { y + n }; let q = map(x => g(x), [1, 2]); let old = keep; keep = q; let s = map(x => x * 2, old); listFrom(s) }\nf(1)\nf(2)',
    '[4,6]',
  ],
  [
    'a map that a deeper call of the function reads',
    'let r = 0\nfunction f(d, v) { let n = d; function g(y) { y + n }; if d == 0 { let r = listFrom(map(x => x * 2, v)); r } else { let r = f(d - 1, map(x => g(x), [1, 2])); r } }\nf(2, [])',
    '[4,6]',
  ],
  [
    'CE-3285: a map in an element of a comprehension that a function returns',
    'function g(L) { let k = 10; [take(map(x => x + k, L), 1) for c in [1, 2]] }\ng([1, 2, 3])',
    '[[11],[11]]',
  ],
];

describe('CE-3388: the callback of a lowered map reads the locals of its block', () => {
  test.each(PROGRAMS)('%s', (_name, source, value) => {
    const result = executeEpsil(new ComputeEngine(), source);
    expect(result.diagnostics ?? []).toEqual([]);
    expect(String(result.value)).toBe(value);
  });

  test.each(PROGRAMS)(
    '%s (asynchronous route)',
    async (_name, source, value) => {
      const result = await executeEpsilAsync(new ComputeEngine(), source);
      expect(result.diagnostics ?? []).toEqual([]);
      expect(String(result.value)).toBe(value);
    }
  );
});

import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// The note and the fixit of an argument written as a list literal where the
// parameter is a tuple (`listAsTupleFixits` in
// `src/epsil/static-diagnostics.ts`): `move([0, 0])` becomes `move((0, 0))`,
// and `point(0, 0)` where a nominal tuple type `point` is expected.
//

const NOTE = 'a tuple is written with parentheses: `(…)`';
const POINT_NOTE = 'a `point` is built with its constructor: `point(…)`';
const POINT = 'type point = tuple<x: real, y: real>\n';
const MOVE_POINT = POINT + 'function move(p: point) { p.x }\n';

const MOVE = 'function move(p: tuple<real, real>) { p[1] }\n';

/** The source with the fixits of each diagnostic applied, and the notes about
 * tuples. */
function fixed(source: string): { fixed: string[]; notes: string[] } {
  const { diagnostics } = executeEpsil(new ComputeEngine(), source);
  const result: string[] = [];
  const notes: string[] = [];
  for (const d of diagnostics) {
    for (const note of d.notes ?? [])
      if (note.message === NOTE || note.message === POINT_NOTE)
        notes.push(note.message);
    if (d.fixits === undefined) continue;
    let text = source;
    // The fixits of a diagnostic are a series: apply them from the end.
    for (const [start, end, value] of [...d.fixits].sort((a, b) => b[0] - a[0]))
      text = text.slice(0, start) + value + text.slice(end);
    result.push(text);
  }
  return { fixed: result, notes };
}

describe('EPSIL LIST LITERAL FOR A TUPLE', () => {
  test.each([
    [MOVE + 'move([0, 0])', MOVE + 'move((0, 0))'],
    // A variable widened to `number` at a `real` parameter.
    [
      MOVE + 'let x = 3\nmove([x, 2 * x])',
      MOVE + 'let x = 3\nmove((x, 2 * x))',
    ],
    [
      'function move(s: real, p: tuple<real, real>) { p[1] }\nmove(1, [0, 0])',
      'function move(s: real, p: tuple<real, real>) { p[1] }\nmove(1, (0, 0))',
    ],
    // Named elements, and a literal over two lines.
    [
      'function move(p: tuple<x: real, y: real>) { p.x }\nmove([1,\n 2])',
      'function move(p: tuple<x: real, y: real>) { p.x }\nmove((1,\n 2))',
    ],
    [
      'type alias pair = tuple<real, real>\nfunction move(p: pair) { p[1] }\nmove([0, 0])',
      'type alias pair = tuple<real, real>\nfunction move(p: pair) { p[1] }\nmove((0, 0))',
    ],
    // A declaration and an assignment.
    ['let p: tuple<real, real> = [1, 2]', 'let p: tuple<real, real> = (1, 2)'],
    [
      'const p: tuple<x: real, y: string> = [1, "a"]',
      'const p: tuple<x: real, y: string> = (1, "a")',
    ],
    [
      'let p: tuple<real, real> = (0, 0)\np = [1, 2]',
      'let p: tuple<real, real> = (0, 0)\np = (1, 2)',
    ],
  ])('%s', (source, expected) => {
    expect(fixed(source)).toEqual({ fixed: [expected], notes: [NOTE] });
  });

  test.each([
    [MOVE_POINT + 'move([0, 0])', MOVE_POINT + 'move(point(0, 0))'],
    [MOVE_POINT + 'move((0, 0))', MOVE_POINT + 'move(point(0, 0))'],
    [POINT + 'let q: point = [1, 2]', POINT + 'let q: point = point(1, 2)'],
    [POINT + 'let q: point = (1, 2)', POINT + 'let q: point = point(1, 2)'],
    [
      POINT + 'let q: point = point(0, 0)\nq = (1, 2)',
      POINT + 'let q: point = point(0, 0)\nq = point(1, 2)',
    ],
  ])('nominal tuple: %s', (source, expected) => {
    expect(fixed(source)).toEqual({ fixed: [expected], notes: [POINT_NOTE] });
  });

  test.each([MOVE + 'move((0, 0))', MOVE_POINT + 'move(point(0, 0))'])(
    'the corrected call has no diagnostic: %s',
    (source) => {
      expect(executeEpsil(new ComputeEngine(), source).diagnostics).toEqual([]);
    }
  );

  test.each([
    // Another length: the tuple would not fit either.
    MOVE + 'move([0, 0, 0])',
    // An element of another type.
    MOVE + 'move(["a", 0])',
    // A nominal tuple of another length, or of another element type.
    MOVE_POINT + 'move((0, 0, 0))',
    MOVE_POINT + 'move(["a", 0])',
    // A generic nominal type.
    'type pair<T> = tuple<T, T>\nfunction f(p: pair<real>) { 1 }\nf((1, 2))',
    // `(a)` is not a tuple.
    'function f(p: tuple<real>) { p[1] }\nf([0])',
    'let p: tuple<real, real> = [1, 2, 3]',
    'let p: tuple<real, real> = ["a", 2]',
    'let p: tuple<real, real> = (0, 0)\np = [1, "a"]',
    'let p: tuple<real, real> = (0, 0)\np = [1, 2, 3]',
  ])('no fixit: %s', (source) => {
    expect(fixed(source)).toEqual({ fixed: [], notes: [] });
  });
});

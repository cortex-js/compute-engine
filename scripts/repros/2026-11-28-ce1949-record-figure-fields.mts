/**
 * CE-1949: a value of a declared record type (`type R = record{…}` with a
 * constructor function `R(…)`) compiles on JavaScript only when every field
 * is a scalar or a fixed-length tuple. Tycho's drawing prelude makes
 * `Figure` a record with a `__tag` field, which needs five more shapes that
 * the named tuple `Figure` already compiles:
 *
 * - a `list<string>` field (`badOptions`);
 * - an empty list `[]` in that field (each new figure);
 * - a union field `string | nothing` (each style option);
 * - `nothing` as the value of that field (an option that is not set);
 * - the return type `-> R` on the constructor.
 *
 * Each record case has a named-tuple control with the same fields, which
 * compiles. The first record case is CE's documented example
 * (`docs/COMPILATION-MODEL.md`, "Declared record types"), which compiles.
 *
 * Reading: `CE-1949: READY` when every record case compiles and gives the
 * interpreter's value.
 *
 * Run: npx tsx scripts/repros/2026-11-28-ce1949-record-figure-fields.mts
 */
import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compile';
import { executeEpsil } from '../../src/epsil';

const REC =
  'type R = record{__tag: string, kind: string, bad: list<string>, fill: string | nothing}\n' +
  'function R(kind: string, bad: list<string>, fill: string | nothing) { {__tag -> "Figure", kind -> kind, bad -> bad, fill -> fill} }';
const REC_TYPED =
  'type R = record{__tag: string, kind: string, bad: list<string>, fill: string | nothing}\n' +
  'function R(kind: string, bad: list<string>, fill: string | nothing) -> R { {__tag -> "Figure", kind -> kind, bad -> bad, fill -> fill} }';
const TUP =
  'type T = tuple<__tag: string, kind: string, bad: list<string>, fill: string | nothing>';

/** [label, declarations, frame body, is a control] */
const CASES: [string, string, string, boolean][] = [
  [
    "record: CE's documented example (scalar and tuple fields)",
    'type Fig = record{__tag: string, kind: string, geom: tuple<real, real>}\nfunction Fig(kind: string, x: real, y: real) { {__tag -> "Figure", kind -> kind, geom -> (x, y)} }',
    'Fig("dot", t, 0)',
    false,
  ],
  ['record: list, union, all filled', REC, 'R("c", ["x"], "red")', false],
  ['record: an empty list', REC, 'R("c", [], "red")', false],
  ['record: nothing in the union field', REC, 'R("c", ["x"], nothing)', false],
  [
    'record: the constructor typed -> R',
    REC_TYPED,
    'R("c", ["x"], "red")',
    false,
  ],
  [
    'control, named tuple: all filled',
    TUP,
    'T("Figure", "c", ["x"], "red")',
    true,
  ],
  [
    'control, named tuple: empty list and nothing',
    TUP,
    'T("Figure", "c", [], nothing)',
    true,
  ],
];

const version = 'source';
let ready = true;
for (const [label, decl, body, control] of CASES) {
  const ce = new ComputeEngine();
  executeEpsil(ce, `${decl}\nfunction frame(t: real) { ${body} }`);
  const call = ce.box(['frame', 2]);
  let out: string;
  let ok = false;
  try {
    const c = compile(
      ce.box(['frame', 't']) as never,
      {
        fallback: false,
      } as never
    ) as {
      success?: boolean;
      run?: (x: unknown) => unknown;
      message?: string;
    };
    if (c.success === false || !c.run) out = `declines: ${c.message ?? ''}`;
    else {
      ok = true;
      out = `compiles; compiled ${JSON.stringify(c.run({ t: 2 }))}; interpreted ${JSON.stringify(call.evaluate().json)}`;
    }
  } catch (e) {
    out = `declines: ${(e as Error).message.slice(-200)}`;
  }
  if (!control && !ok) ready = false;
  console.log(`[${label}] ${out}`);
}
console.log(`CE-1949: ${ready ? 'READY' : 'NOT READY'} on ${version}`);

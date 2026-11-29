/**
 * CE-1959: a protocol of a prelude has a member named like a library
 * function (`fill`, `map`). The editor services described a plain call of
 * the library function by the member.
 *
 * Run: npx tsx scripts/repros/2026-11-28-ce1959-protocol-member-shadows-library-function-in-editor.mts
 *
 * Each line prints what a service gives for one request. The last line is
 * READY when every request gives the expected text.
 */
import { ComputeEngine } from '../../src/compute-engine';
import {
  executeEpsil,
  epsilSignatureHelp,
  epsilCompletions,
  epsilHover,
} from '../../src/epsil';

const PRELUDE = `
protocol GridOps {
  /// Paint every cell.
  function fill(self: Self, c: any) -> integer
  function map(self: Self, f: any) -> integer
  function tint(self: Self, c: any) -> integer
}
type Grid = tuple<width: integer, cells: list> is GridOps {
  function fill(self: Grid, c: any) -> integer { 0 }
  function map(self: Grid, f: any) -> integer { 0 }
  function tint(self: Grid, c: any) -> integer { 0 }
}
`;
const OPTIONS = { typeNames: ['Grid'], protocolNames: ['GridOps'] };

const ce = new ComputeEngine();
executeEpsil(ce, PRELUDE);

const labels = (source: string): string => {
  const offset = source.indexOf('▮');
  const text = source.replace('▮', '');
  const help = epsilSignatureHelp(ce, text, offset, OPTIONS);
  if (help === null) return 'null';
  return help.signatures
    .map((s, i) => (i === help.activeSignature ? `[${s.label}]` : s.label))
    .join(' | ');
};

const completion = (source: string, label: string): string => {
  const offset = source.indexOf('▮');
  const text = source.replace('▮', '');
  const items = epsilCompletions(ce, text, offset, OPTIONS).items.filter(
    (i) => i.label === label
  );
  return items.map((i) => `${i.kind} ${i.detail}`).join(' | ') || 'none';
};

const hover = (source: string): string => {
  const offset = source.indexOf('▮');
  const text = source.replace('▮', '');
  const h = epsilHover(ce, text, offset, OPTIONS);
  return h === null ? 'null' : `${h.kind} ${h.detail}`;
};

const cases: Array<[label: string, got: string, expected: RegExp]> = [
  ['help   fill(▮', labels('fill(▮'), /^\[fill\(value: any, integer\+\) -> list\]/],
  ['help   map(▮', labels('map(▮'), /^\[map\(mapping: /],
  ['help   fill(7, ▮', labels('fill(7, ▮'), /^\[fill\(value: any, integer\+\) -> list\]$/],
  [
    'help   fill(g, ▮  (g: Grid)',
    labels('let g = Grid(1, [])\nfill(g, ▮'),
    /^\[fill\(self: Grid, c: any\) -> integer\]$/,
  ],
  [
    'help   g.fill(▮',
    labels('let g = Grid(1, [])\ng.fill(▮'),
    /^\[fill\(self: Grid, c: any\) -> integer\]$/,
  ],
  [
    'help   tint(▮  (no library twin)',
    labels('tint(▮'),
    /^\[tint\(self: any, c: any\) -> integer\]$/,
  ],
  ['compl  ma▮ -> map', completion('ma▮', 'map'), /^library-function /],
  ['compl  fi▮ -> fill', completion('fi▮', 'fill'), /^library-function /],
  ['compl  ti▮ -> tint', completion('ti▮', 'tint'), /^function \(self: Self/],
  ['hover  fi▮ll(7, 3)', hover('fi▮ll(7, 3)'), /^library-function /],
  [
    'hover  fi▮ll(g, 1)',
    hover('let g = Grid(1, [])\nfi▮ll(g, 1)'),
    /^function \(self: Self, c: any\)/,
  ],
  ['hover  ti▮nt(1, 1)', hover('ti▮nt(1, 1)'), /^function \(self: Self/],
];

let ready = true;
for (const [label, got, expected] of cases) {
  const ok = expected.test(got);
  if (!ok) ready = false;
  console.log(`${ok ? 'ok   ' : 'WRONG'} ${label}\n        ${got}`);
}

const value = (source: string) => executeEpsil(ce, source).value?.toString();
console.log('value  fill(7, 3) =', value('fill(7, 3)'));
console.log('value  map(k => k * 2, [1, 2, 3]) =', value('map(k => k * 2, [1, 2, 3])'));
console.log('value  fill(Grid(1, []), 1) =', value('fill(Grid(1, []), 1)'));
console.log('value  Grid(1, []).fill(1) =', value('Grid(1, []).fill(1)'));
console.log(ready ? 'READY' : 'NOT READY');

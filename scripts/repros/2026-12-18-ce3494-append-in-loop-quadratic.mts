// CE-3494: a loop that appends to a list with `out = [...out, v]` takes a
// time that grows with the square of the length, in the interpreter and in
// the compiled JavaScript. The script times four ways to make the list of
// the squares of 1..n, at four lengths.
// Run from the repository root, with the box lock (it is a timing run):
//   npx tsx scripts/repros/2026-12-18-ce3494-append-in-loop-quadratic.mts
// WAITING while the time of a line marked "witness" is multiplied by about 4
// when n doubles. Control: the times of the lines marked "control" are
// multiplied by about 2. Since 2026-12-19 the interpreted witness lines are
// multiplied by 2 to 2.5 at these lengths; the compiled ones still by 4.
import { compile } from '../../src/compile';
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

const programs: [kind: string, label: string, source: string][] = [
  [
    'witness',
    'append, typed local',
    `function f(n: integer) -> real {
  let out: list<real> = []
  for k in 1..n { out = [...out, k * k] }
  out[n]
}`,
  ],
  [
    'witness',
    'append, untyped local',
    `function f(n: integer) {
  let out = []
  for k in 1..n { out = [...out, k * k] }
  out[n]
}`,
  ],
  [
    'witness',
    'append of a pair',
    `function f(n: integer) {
  let out = [(0, 0)]
  for k in 1..n { out = [...out, (k, k * k)] }
  out[n + 1][2]
}`,
  ],
  [
    'control',
    'comprehension',
    `function f(n: integer) -> real {
  let out = [k * k for k in 1..n]
  out[n]
}`,
  ],
];

const sizes = [250, 500, 1000, 2000];
const time = (fn: () => unknown): number => {
  let best = Infinity;
  for (let run = 0; run < 3; run++) {
    const start = performance.now();
    fn();
    best = Math.min(best, performance.now() - start);
    if (best > 1000) break;
  }
  return best;
};
const cell = (ms: number) => `${ms.toFixed(ms < 1 ? 4 : 1)} ms`.padStart(12);

console.log(
  `${''.padEnd(42)}${sizes.map((n) => `n = ${n}`.padStart(12)).join('')}`
);
for (const [kind, label, source] of programs) {
  for (const mode of ['interpreted', 'compiled'] as const) {
    const cells = sizes.map((n) => {
      const ce = new ComputeEngine();
      ce.jit = 'off';
      executeEpsil(ce, source);
      const call = ce.function('f', [n]);
      if (mode === 'interpreted') return cell(time(() => call.evaluate()));
      try {
        const compiled = compile(call, { to: 'javascript', fallback: false });
        // The compiled code runs in microseconds: time 200 runs
        return cell(
          time(() => {
            for (let i = 0; i < 200; i++) compiled.run!({});
          }) / 200
        );
      } catch {
        return 'declines'.padStart(12);
      }
    });
    console.log(
      `${kind}  ${label.padEnd(22)} ${mode.padEnd(11)}${cells.join('')}`
    );
  }
}

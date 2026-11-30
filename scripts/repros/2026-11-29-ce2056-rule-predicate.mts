// CE-2056: the third operand of `Rule` (a predicate) is ignored by `ReplaceAll`.
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';

const cases = [
  'replaceAll(f(1) + f(2) + f(3), Rule(f(_x), 10, x => false))',
  'replaceAll(f(1) + f(2) + f(3), Rule(f(_x), 10, x => x == 2 || x == 3))',
  'replaceAll(f(1, 4) + f(1, 2, 4), Rule(f(__x, 4), g(__x), m => length(m) >= 2))',
  'replaceAll(f(1) + f(2) + f(3), Rule(f(_x), 10))',
];
for (const src of cases) {
  const ce = new ComputeEngine();
  const [ast] = parseEpsil(src);
  const r = executeEpsil(ce, src);
  console.log(src, '\n  →', r.value.toString(), r.diagnostics.map((d) => d.message));
}

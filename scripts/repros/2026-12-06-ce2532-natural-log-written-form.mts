// Instrument for compute-engine issue CE-2532: with the parse option
// `bareLogBase: "e"`, a base-10 logarithm must be written in a form that reads
// back as the base-10 logarithm, not as `\log(x)`, which then reads as `\ln`.
// Run from the repository root:
//   npx tsx scripts/repros/2026-12-06-ce2532-natural-log-written-form.mts
// WAITING while the engine has no `bareLogBase` option, or while the written
// form of `Log(x)` reads back as another expression under that option.
import { ComputeEngine, version } from "../../src/compute-engine";

const R = String.raw;
const NATURAL = { bareLogBase: "e" } as Record<string, unknown>;
const ce = new ComputeEngine();
const json = (latex: string, options: Record<string, unknown> = {}) =>
  JSON.stringify(ce.parse(latex, options as never).json);

console.log(`CE ${version}`);
const optionKnown = json(R`\log x`, NATURAL) === json(R`\ln x`);
const base10 = ce.parse(R`\log_{10}(x)`);
// The host passes the option to the serializer too (CE answer, option (a)).
const written = base10.toLatex(NATURAL as never);
const readBack = json(written, NATURAL);
console.log(`  \\log x with bareLogBase e  =>  ${json(R`\log x`, NATURAL)}`);
console.log(
  `  \\log_{10}(x)  =>  ${JSON.stringify(base10.json)}, written ${written}`,
);
console.log(`  ${written} read with bareLogBase e  =>  ${readBack}`);

if (!optionKnown)
  console.log(`CE-2532: WAITING on ${version} (no bareLogBase option yet)`);
else if (readBack === JSON.stringify(base10.json))
  console.log(`CE-2532: READY on ${version}`);
else
  console.log(
    `CE-2532: WAITING on ${version} (a base-10 log is written ${written}, which reads back as ${readBack})`,
  );

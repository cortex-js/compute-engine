// CE-2544, the reading of Tycho's instrument on this source tree: a user
// function whose
// parameter is declared with a union type (`radius: real | dictionary`)
// compiles to JavaScript as the same function with the parameter declared
// `any` does, and a call with an argument outside the union stays a static
// error.
// Run from the repository root:
//   npx tsx scripts/repros/2026-12-06-ce2544-union-parameter-compile.mts
// WAITING while the union program declines or gives another value than the
// interpreter. Controls: the `any` program compiles, and `checkEpsil`
// reports the call `r(1, "round")`.
import { compile } from '../../src/compile';
import { ComputeEngine, version } from '../../src/compute-engine';
import { checkEpsil, executeEpsil } from '../../src/epsil';

const program = (type: string) => `function r(w: real, radius: ${type} = 0, opts: dictionary = {->}) {
  if radius is dictionary { w } else if radius is real { w + radius } else { 0 }
}`;

function reading(type: string) {
  const ce = new ComputeEngine();
  ce.declare('t', 'real');
  executeEpsil(ce, program(type));
  const expr = ce.expr([
    'Add',
    ['r', 't', 2],
    ['r', 't', { dict: { a: 1 } }],
  ] as never);
  const result = compile(expr, { to: 'javascript' });
  ce.assign('t', 1);
  return {
    success: result.success,
    error: result.error,
    compiled: result.success ? result.run!({ t: 1 }) : undefined,
    interpreted: expr.evaluate().json,
  };
}

console.log(`CE ${version}`);
const union = reading('real | dictionary');
const any = reading('any');
console.log(`  radius: real | dictionary  =>  ${JSON.stringify(union)}`);
console.log(`  radius: any                =>  ${JSON.stringify(any)}`);

const ce = new ComputeEngine();
const wrongCall = checkEpsil(
  ce,
  `${program('real | dictionary')}\nr(1, "round")`
).diagnostics.map((d) => String(d.message));
console.log(`  checkEpsil of r(1, "round")  =>  ${JSON.stringify(wrongCall)}`);

const controls =
  any.success &&
  any.compiled === any.interpreted &&
  wrongCall.some((m) => m.includes('incompatible-type'));
if (!controls)
  console.log(`CE-2544: WAITING on ${version} (a control failed)`);
else if (union.success && union.compiled === union.interpreted)
  console.log(`CE-2544: READY on ${version}`);
else
  console.log(
    `CE-2544: WAITING on ${version} (the union program ${union.success ? `gives ${union.compiled}, the interpreter ${JSON.stringify(union.interpreted)}` : `declines: ${union.error}`})`
  );

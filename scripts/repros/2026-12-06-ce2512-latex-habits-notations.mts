// Instrument for compute-engine issue CE-2512: popular LaTeX notations of the
// "LaTeX Math Typesetting Habits" survey
// (https://akizumifox.github.io/latex-math-habits/, read 2026-12-06) that the
// LaTeX parser reads wrongly, rejects, or writes back as something that does
// not read as the same expression.
// Run from the repository root:
//   npx tsx scripts/repros/2026-12-06-ce2512-latex-habits-notations.mts
// The script prints three groups. Only group A (defects) decides the verdict:
// READY when every check of group A passes. Groups B (a popular form read with
// another meaning) and C (the form that is written) print the reading for the
// board; they do not change the verdict.
import { ComputeEngine, version } from '../../src/compute-engine';

const R = String.raw;

/** The canonical MathJSON of a LaTeX string, as text, from a new engine. */
function json(latex: string): string {
  return JSON.stringify(new ComputeEngine().parse(latex).json);
}

/** The LaTeX that a new engine writes for a LaTeX string. */
function written(latex: string): string {
  return new ComputeEngine().parse(latex).latex;
}

/** Whether the written form of `latex` reads back as the same expression. */
function roundTrips(latex: string): boolean {
  return json(written(latex)) === json(latex);
}

const hasError = (latex: string) => json(latex).includes('"Error"');

/** Whether `u^{T} v` is written in that order when u and v are vectors. */
function vectorsKeepOrder(): boolean {
  const ce = new ComputeEngine();
  ce.declare('u', 'vector');
  ce.declare('v', 'vector');
  return ce.parse(R`u^{T} v`).latex.startsWith('u');
}

console.log(`CE ${version}`);

// --- Controls: forms that read correctly today and must stay so. ------------
const controls: [string, boolean][] = [
  [
    R`A^{\ast} is ConjugateTranspose`,
    json(R`A^{\ast}`) === '["ConjugateTranspose","A"]',
  ],
  [R`A^{T} is Transpose`, json(R`A^{T}`) === '["Transpose","A"]'],
  [
    R`\forall x, P(x) is ForAll(x, P(x))`,
    json(R`\forall x, P(x)`) === '["ForAll","x",["Predicate","P","x"]]',
  ],
  [R`\|x\|_\infty round-trips`, roundTrips(R`\|x\|_\infty`)],
  [
    R`set-builder with \mid has no error`,
    !hasError(R`\{x \in \mathbb{R} \mid x > 0\}`),
  ],
  [
    R`a trailing period is ignored`,
    json(R`a^2+b^2=c^2.`) === json(R`a^2+b^2=c^2`),
  ],
  // A15 of the issue is not a defect (CE answer of 2026-12-06): an undeclared
  // symbol in a product is a number, so `u^{T} v` is sorted. Declared vectors
  // keep their order.
  [R`u^{T} v keeps its order for declared vectors`, vectorsKeepOrder()],
];

// --- Group A: defects. Each check is true when the defect is fixed. ---------
const defects: [string, boolean, string][] = [
  [
    R`A1 A^{*} reads as A^{\ast}`,
    json(R`A^{*}`) === json(R`A^{\ast}`),
    `${json(R`A^{*}`)} => ${written(R`A^{*}`)}`,
  ],
  [
    R`A2 A^{\mathsf{T}} reads as A^{T}`,
    json(R`A^{\mathsf{T}}`) === json(R`A^{T}`),
    json(R`A^{\mathsf{T}}`),
  ],
  [
    R`A3 A^{\mathrm{T}} reads as A^{T}`,
    json(R`A^{\mathrm{T}}`) === json(R`A^{T}`),
    json(R`A^{\mathrm{T}}`),
  ],
  [
    R`A4 \forall x\; P(x) reads as \forall x, P(x)`,
    json(R`\forall x\; P(x)`) === json(R`\forall x, P(x)`),
    json(R`\forall x\; P(x)`),
  ],
  [
    R`A5 \exists x\; P(x) reads as \exists x, P(x)`,
    json(R`\exists x\; P(x)`) === json(R`\exists x, P(x)`),
    json(R`\exists x\; P(x)`),
  ],
  [
    R`A6 \mathbb{R}^{2\times 2} is written with \times`,
    written(R`A \in \mathbb{R}^{2\times 2}`).includes(R`\times`),
    written(R`A \in \mathbb{R}^{2\times 2}`),
  ],
  [
    R`A7 \mathbb{R}^{m \times n} is written with \times`,
    written(R`A \in \mathbb{R}^{m \times n}`).includes(R`\times`),
    written(R`A \in \mathbb{R}^{m \times n}`),
  ],
  [
    R`A8 a partial derivative is written with \partial`,
    written(R`\frac{\partial}{\partial x} f(x,y)`).includes(R`\partial`),
    written(R`\frac{\partial}{\partial x} f(x,y)`),
  ],
  [
    R`A9 \|x\|_2 round-trips`,
    roundTrips(R`\|x\|_2`),
    `${json(R`\|x\|_2`)} => ${written(R`\|x\|_2`)}`,
  ],
  [
    R`A10 set-builder with a bare | reads as with \mid`,
    json(R`\{x \in \mathbb{R} | x > 0\}`) ===
      json(R`\{x \in \mathbb{R} \mid x > 0\}`),
    json(R`\{x \in \mathbb{R} | x > 0\}`).slice(0, 90),
  ],
  [R`A11 \Pr(A) has no error`, !hasError(R`\Pr(A)`), json(R`\Pr(A)`)],
  [
    R`A12 A \subsetneqq B has no error`,
    !hasError(R`A \subsetneqq B`),
    json(R`A \subsetneqq B`),
  ],
  [
    R`A13 \mathcal{O}(n) round-trips`,
    roundTrips(R`\mathcal{O}(n)`),
    `${json(R`\mathcal{O}(n)`)} => ${written(R`\mathcal{O}(n)`)} => ${json(written(R`\mathcal{O}(n)`))}`,
  ],
  [
    R`A14 a trailing comma is ignored`,
    json(R`a^2+b^2=c^2,`) === json(R`a^2+b^2=c^2`),
    json(R`a^2+b^2=c^2,`),
  ],
  [
    R`A16 \norm{x} reads as \|x\|`,
    json(R`\norm{x}`) === json(R`\|x\|`),
    json(R`\norm{x}`),
  ],
];

// --- Group B: a popular form read with another meaning (for the board). -----
const meanings = [
  R`\bar{z}`,
  R`\mathbb{P}(A)`,
  R`\mathbb{E}[X]`,
  R`A^{c}`,
  R`\overline{A}`,
  R`\text{Var}(X)`,
  R`\varphi(x)`,
  R`\mathbf{u} \cdot \mathbf{v}`,
];

// --- Group C: the form that is written (for the board). ---------------------
const writtenForms = [
  R`e^{i\theta}`,
  R`e^{2x}`,
  R`\operatorname{Var}(X)`,
  R`v_{\text{out}}`,
  R`|-x|`,
  R`A \subsetneq B`,
  R`x \coloneqq 5`,
  R`\bm{v}`,
  R`\int f(x)\,dx`,
];

for (const [name, ok] of controls)
  console.log(`control ${ok ? 'ok  ' : 'FAIL'} ${name}`);
for (const [name, ok, reading] of defects)
  console.log(`${ok ? 'fixed  ' : 'waiting'} ${name}\n          ${reading}`);
console.log('group B (meaning):');
for (const s of meanings) console.log(`  ${s}  =>  ${json(s)}`);
console.log(
  `  \\log(100) evaluates to ${JSON.stringify(new ComputeEngine().parse(R`\log(100)`).evaluate().json)}`
);
console.log('group C (written form):');
for (const s of writtenForms) console.log(`  ${s}  =>  ${written(s)}`);

const failedControls = controls.filter(([, ok]) => !ok).map(([name]) => name);
const waiting = defects
  .filter(([, ok]) => !ok)
  .map(([name]) => name.split(' ')[0]);
if (failedControls.length > 0)
  console.log(
    `CE-2512: CONTROL FAILED on ${version} (${failedControls.join('; ')})`
  );
else if (waiting.length === 0) console.log(`CE-2512: READY on ${version}`);
else
  console.log(
    `CE-2512: WAITING on ${version} (${defects.length - waiting.length} of ${defects.length} defects fixed; waiting: ${waiting.join(' ')})`
  );

# Bounded integer experiment, Phase K

The private structured compiler accepts `experimentalWords: true`.
Run `node --import tsx scripts/epsil-structured.mts --json --words`
under the shared machine lock and omit `--words` for the control.
The public host API, Tycho, precision settings and defaults are unchanged.

## Selection

The [Phase J plan](machine-phase-j-2026-12-22.md) supplies binding identities
and existing low-word reductions. Before converting literals to binary64,
the pilot checks a closed group of reads, writes and consumers. It uses
the existing JavaScript BigInt IR when an integer may lose significant bits.
It never reconstructs a wide integer from a rounded number. A narrowing
write can itself read a wide initial value. For example, the first remainder
in `let x=9007199254740993` followed by `x=x%97` and `x%31` needs all the
digits to produce 2.

The proof covers nonnegative literal arithmetic, positive constant moduli,
bounded shifts, local recurrences and a single private object field with
direct calls. Intermediate products must fit below 2¹²⁸. It preserves the
positions of writes. A full-word comparison retains both operands and
a small remainder can return to number storage. Decimal operands, mixed
uses, aliases and unsupported shifts keep the ordinary machine path for
the entire affected group. The experiment offers no general exactness
guarantee. There is no retry or dynamic promotion.

## Results

On both activations, 43 of 44 application records were unchanged. Only
probability-and-simulation changed. Its 157 strict checks went from 81 to
143 passing. The 25 admitted programs together went from 1,605 to 1,667
of 1,786 checks passing. Ten still pass every check. Neither the application
sources nor the comparison rules changed.

The independent unsigned 64-bit calculation in
`test/epsil/machine-words.test.ts` verified five successive full words,
a one-unit difference in the expected list and all 22 distinct reduced
seeds. Twelve strict failure logs were identical. Two changed as follows.

| Check | Ordinary | Pilot | Expected |
| --- | --- | --- | --- |
| Observed difference | 0.8641666666666659 | 2.040000000000001 | 2.04 |
| Poisson mean and variance | (3.545, 3.6562562814070354) | (3.61, 3.203919597989948) | (3.61, 3.20391959798995) |

Both pilot results were independently reproduced using left-to-right
group sums and the online sample variance of 200 draws from seed 61
(922 uniforms). The exact variance is 31879/9950.

## Cost

Node 26.13.0, paired alternating order, five warmups followed by 15 linked
runs per variant. Compilation used seven warm samples. The seed control
constructs 10,000 streams with seed 2026. The draw control seeds once
and draws 10,000 uniforms. The two versions use different stream values
and produce different logs, so the complete program timings measure
different work.

| Median milliseconds | Ordinary | Pilot |
| --- | ---: | ---: |
| Construct streams | 7.723 | 8.180 |
| Seed once and draw | 1.420 | 1.427 |
| Application compile | 231.22 | 244.49 |
| Application replay | 38.00 | 37.67 |

The application entry grew from 31,942 to 32,915 bytes. Keep this option
private while testing further independent uses and measuring preparation
cost. The gain here is preservation of integer state. The data provide
little evidence of a replay speed change.

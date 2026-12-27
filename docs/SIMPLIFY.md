# Simplification Invariants

This document records internal simplification contracts that are easy to break
when changing canonicalization, evaluation, or rewrite rules. User-facing
examples and API guidance belong in
[`11-guide-simplify.md` in the cortexjs.io repo](https://github.com/cortex-js/cortexjs.io/blob/master/docs/compute-engine/11-guide-simplify.md); unfinished feature
work belongs in [`ROADMAP.md`](../ROADMAP.md).

## Canonicalization is not simplification

Canonicalization runs when expressions are boxed or parsed. It normalizes
structure and folds exact numeric operands before any `.simplify()` call.
Examples include:

- `Add(2, x, 5)` → `Add(x, 7)`
- `Add(1/3, x, 2/3)` → `Add(x, 1)`
- `Multiply(2, x, 5)` → `Multiply(10, x)`
- `Multiply(1/2, x, 2)` → `x`

The generic-symbol folds `x/x → 1`, `1^x → 1`, `x/0`, `0/x`, and `x/∞` also
belong to canonicalization. Their conventions are documented in
[`ARCHITECTURE.md`](../ARCHITECTURE.md#generic-symbol-conventions-at-canonicalization).

## `simplify()` and the `Simplify` operator

The `.simplify()` method and the `Simplify` operator deliberately have
different contracts.

### The method is rule-based and value-blind

`expr.simplify()` applies simplification rules and folds constant
subexpressions. It does not substitute assigned symbol values.

Constant folding is part of the method, not of a rule, so it does not depend
on the rule list: the default rules, a caller's own list and `rules: null` fold
the same subexpressions (decision of 2026-10-12, issue #306). A subexpression
is folded when it is pure, has no unknowns, mentions no variable with an
assigned value, and its evaluation is a number literal (or a residue class). A
symbol bound by an enclosing `Integrate` or function literal is not an
unknown. So `3!`, `ln(e)`, `sin(π)`, `∫_0^1 t² dt` and the determinant of a
numeric matrix fold, at the top level as well as inside a sum. `ln 2`, `√2`
and `2^(3/5)` stay, because `evaluate()` keeps them symbolic (the exactness
contract). For the same reason `∫_{-∞}^{∞} (x+1)/(x⁴+1) dx` stays an integral
(the method can reduce its integrand): its value `π·√2/2` is exact but not a
number literal. `Random() + 1` stays, because `Random` is not pure. `w²` with
`w := 5` stays, because the method is value-blind. An iterated `Sum` or
`Product`, and a node that holds one, a `Hold` or an `Annotated` wrapper, are
never folded: folding does not enumerate terms, and the value of a sum comes
from its closed-form rules. An evaluation that throws declines the fold.

Consequently, a head whose result comes only from an evaluation handler — such
as `Determinant`, `Trace`, `Length`, `D`, or `Integrate` — remains unchanged
under the method when it has an unknown and no simplification rule covers it.

For an evaluate-then-simplify operation, use:

```ts
expr.evaluate().simplify();
```

### The operator evaluates before applying rules

`Simplify(expr)` evaluates its argument and then simplifies the result. It runs
operator handlers and observes assigned values. It is the operator-surface
counterpart of `expr.evaluate().simplify()`.

`N()` also runs handlers, but requests a numeric approximation rather than an
exact result.

### Assigned values do not influence the method

During `.simplify()`, assigned non-constant symbols are treated as valueless
while retaining their declared types. Sign and parity information therefore
comes from types and assumptions, not from the current assigned value.

For example, with `w := 5`, `abs(w).simplify()` remains `abs(w)` and
`sqrt(w^2).simplify()` is `abs(w)`. The result remains valid if `w` is later
assigned `-3`. An assumption such as `assume(w > 0)` may license the stronger
rewrite because an assumption is part of the symbolic context.

Constants such as π retain their values because their value is part of their
identity.

On the operator surface, `HoldValues(body)` provides the value-blind route. It
shields all assigned free symbols, or a selected subset, for the duration of
evaluation while preserving declared types and assumptions.

## Generic-real simplification policy

This is the authoritative policy for real-only rewrites over an unknown symbol.

An unconstrained numeric symbol is treated as a generic real unless declared
otherwise. Identities that are valid over the reals may therefore apply even
when they differ on the complex plane or at a measure-zero exceptional point.

For an unconstrained `x`:

| Simplification | Result | Rule class |
| --- | --- | --- |
| `ln(x) + ln(y)` | unchanged | Requires non-negative arguments |
| `ln(x^3)` | `3 ln(x)` | Generic-real; differs at negative reals |
| `ln(x^2)` | `2 ln(abs(x))` | Always sound over the reals |
| `sqrt(x^2)` | `abs(x)` | Always sound over the reals |

Even powers use the absolute-value form. Odd and irrational exponents use the
optimistic generic-real convention.

An expression that holds a non-real constant is not a generic real:
`sqrt((x + i)^2)`, `ln((x + i)^3)` and `abs(x + i)^2` stay as they are.
A product or a sum of an expression and its conjugate, such as
`z * Conjugate(z)` with a complex `z`, is not recognized as real, so such an
expression is simplified less.

### The sign of the operand of an absolute value

`abs(x)` is `x` or `-x` when the sign of `x` is known, from its type or from the
assumptions (`signFromAssumptions()` in `symbolic/sign-from-assumptions.ts`).
Besides the sign of a symbol, the assumptions prove:

- the sign of a difference of two symbols: with `c > r`, `abs(r - c)` is
  `c - r`;
- the sign of a trigonometric function on an interval of its argument: with
  `0 < t < π`, `abs(sin(t))` is `sin(t)`. The argument is `a·t + b` with a
  number `a` and a constant `b`;
- the sign of a sum that holds a sine or a cosine of a real argument: with
  `c > r > 0`, `abs(c + r·cos(u))` is `c + r·cos(u)`, because it is at least
  `c - r`. The bound must have a known sign or be a difference of two ordered
  symbols: `abs(2c + r·cos(u))` stays. A symbol with no declared type is read
  as real, as in the table above.

`.sgn` and the comparisons do not use the last two: `sin(t) > 0` stays
undecided.

### Combining or splitting logarithms requires non-negative arguments

`ln(a) + ln(b) → ln(ab)` and `ln(a) − ln(b) → ln(a/b)` (and the same for
`log_c` with one base), and the reverse `ln(a/b) → ln(a) − ln(b)`, apply only
when every argument is provably non-negative: by its value (`ln(2) + ln(3)` is
`ln(6)`), by its type, by an assumption (`assume(x > 0)`), or because it is an
absolute value (`ln|x + 1| − ln|x + 2|` is `ln(|x + 1|/|x + 2|)`). For an
unconstrained symbol the expression stays as it is: `ln(x) + ln(y)`,
`ln(x/y)` and `ln(1/x)` are unchanged.

For real non-negative arguments the principal values of both sides are
equal, also at 0, where both are `-∞`. For negative arguments both sides are
defined and different: at `a = b = -1`, `ln(a) + ln(b)` is `2πi` and `ln(ab)`
is `0`. When this policy was first written, assumptions were not reliable
enough to ask a user to state `x > 0`, so these rewrites applied to every
unconstrained symbol. They are now (decision of 2026-10-01,
cortex-js/compute-engine#397).

The solver still combines the logarithms of an equation for any argument
(`combineLogarithmsOfUnknown()` in `boxed-expression/solve.ts`): it checks
each root against the original equation, which rejects a root that the
combination adds.

### Closed forms of a sum or a product with a symbolic bound

`simplify()` gives the closed form of a `Sum` or a `Product` with a symbolic
upper bound without a proof that the range is not reversed. `Σ_{k=1}^{n} 3` is
`3n`, `Π_{k=1}^{n} 3` is `3^n`, and `Σ_{k=1}^{n} k` is `(n² + n)/2`. This is the
generic answer, as in Mathematica (decision of 2026-10-19, confirmed on
2026-11-05).

The closed form is the value of the sum when `n` is an integer and `n ≥ 0`. For
another `n` it can differ from `evaluate()`, which gives the empty sum for a
reversed range and rounds a non-integer bound down:

| `n`  | `evaluate()` of the sum | `evaluate()` of `3n` |
| ---  | ---                     | ---                  |
| `4`  | `12`                    | `12`                 |
| `0`  | `0`                     | `0`                  |
| `-4` | `0`                     | `-12`                |
| `2.5` | `6`                    | `7.5`                |

The closed form also applies when `n` is declared `integer`. A bound that is a
number literal is decided: `Σ_{k=1}^{-4} 3` is `0`. A bound declared `real` keeps
the `Sum`, because it may not be an integer. A host that can reach a reversed
range or a non-integer bound does not simplify the sum, or it declares the bound
as a type that excludes such a value.

When no simplification rule of `Sum` or `Product` applies, `simplify()` gives
the closed form that `evaluate()` gives, if there is one: a telescoping sum
(`Σ_{k=2}^{n} (sin(k+1) − sin(k))` is `sin(n+1) − sin(2)`), a geometric or
named series in a free variable (`Σ_{k≥0} x^k` is `If(|x| < 1, 1/(1 − x))`), a
known infinite sum with no free variable (`Σ_{k≥1} 1/k²` is `π²/6`), the closed
form of a product over a symbolic range, and a known infinite product or its
limit 0 or ±∞ (`Π_{k≥1} (1 + 1/k²)` is `sinh(π)/π`, `Π_{k≥1} k/(k+1)` is `0`).
The value ±∞ of a divergent sum is not used (`Σ_{k≥1} 1/k` is `+∞` under
`evaluate()`): its proof computes a symbolic limit, which calls `simplify()`,
and a simplification rule must not call `simplify()`. `simplify()` keeps such a
sum as written. A geometric, named or infinite series whose body holds another
sum or an integral (`Σ_{k≥0} x^k · Σ_{j≥1} 1/j`) also keeps its form: the
closed form would compute the inner operator, which `evaluate()` of the outer
sum keeps. A telescoping sum with such a body still gets its closed form. These
operators
also keep their form: an operator that holds a symbol with an assigned value,
because the closed forms read values, and an operator whose body or bounds are
not pure (a random draw, or a call of a function whose purity is not known, such
as an undeclared `f` in `Σ_{k=a}^{b} (f(k+1) − f(k))`).

### Undefined points and collections

`simplify()` can remove the points where an expression has no value, as
canonicalization does (`x/x → 1`). `(x² − 1)/(x − 1)` is `x + 1`, and `0·u` is
`0` for a scalar `u`, so `y + 0·(1/t)` is `y`, and it has the value `y` at
`t = 0`, where the original is `NaN`. This also applies to a function with a
wide undefined region: `y + 0·f(t)` is `y` for every `t`. A host that needs the
`NaN` of the original expression does not simplify the expression.

An operand that is a collection by its type is not a scalar: `0·L`, `0/L` and
`L − L` with `L: list<real>` are lists of zeros of the length of `L`, and
`0·L + 1` is a list of ones. They stay as a product or a quotient until `L` has
a value. In the same way, an identity that removes its operand does not apply
to a collection: `sin(L)² + cos(L)²`, `tan(L)·cot(L)`, `C(L, 0)` and
`ln(2L) − ln(L)` stay, and `cos(L)³ + cos(L)·sin(L)²` is `cos(L)`, because that
result keeps `L` (`keepsCollections()` in `collection-utils.ts`).
A type that only may hold a collection still folds to `0`:
`sin(f(x)) − sin(f(x))` with `f` undeclared is `0`, and so is `0·S` with `S`
declared `list<real> | real`.

### Quotients of trigonometric functions

A quotient that holds circular or hyperbolic functions of two or more angles is
read as a quotient of polynomials in the sines and the cosines of the largest
common submultiples of the angles, and its common factors cancel:
`sin(2u)/sin(u)` is `2cos(u)` (`simplifyTrigQuotient()` in
`symbolic/simplify-trig-sum.ts`). The square of a sine is replaced by
`1 − cos²` (`sinh²` by `cosh² − 1`), then, in a second attempt, the square of a
cosine by `1 − sin²` (`cosh²` by `1 + sinh²`), and the result that costs least is kept, when it costs less than the quotient.
The rule does not find each reduction: `cos(2u)/(cos(u) − sin(u))` stays. The
coefficients must be exact, and the size is limited.

### Testing an identity

A sum of circular or hyperbolic functions whose value does not depend on the
angles is replaced by that value: `cos(2x) − (1 − 2sin(x)²)` and
`tan(x)cos(x) − sin(x)` are `0`, and `z + cos(2x) + 2sin(x)²` is `z + 1`
(`simplifyTrigSum()` in `symbolic/simplify-trig-sum.ts`). The rule decides the
identities that follow from the Pythagorean and the angle-addition identities,
for a sum with exact real coefficients and a limited size. It does not use the
value at a constant angle (`sin(x + π/3) − sin(x)/2 − √3·cos(x)/2` stays), and
it does not look for a shorter form of a sum that depends on an angle.

`simplify()` does not decide every identity. In a sum, it fully simplifies only
some kinds of operand, so `x²/x` is `x`, and `x²/x − x` stays as it is. Powers
of one base with a symbolic exponent are combined in a term of a sum too:
`xⁿ/x² − x^(n−2)` is `0`. A relation whose two sides are the same stays as it
is: `x = x` is not replaced by `True`. `evaluate()` gives `True`.

To find that `A = B` holds wherever both sides are defined, use
`A.isIdenticallyEqual(B)`. It compares the two sides at random points. `true` is
a very strong indication, not a proof, and two sides that differ by less than
`ce.tolerance` are equal. `undefined` means that the identity is not
established. Compare the two sides, and not `A − B` with `0`: the rounding error
of the difference scales with its terms, and the tolerance scales with the
result, so the answer for a true identity can be `true` or `undefined` from one
call to the next.

A sum of quotients is `0` when its numerator over one denominator is the zero
polynomial: `(2m/r − 1)/(1 − 2m/r) + 1` is `0` (`simplifyZeroRationalSum()` in
`symbolic/simplify-rational-sum.ts`). A function such as `cos(u)` is an unknown
of the polynomial, so no identity of the function is used. A square root is the
exception: the square of `√u` is `u`, and `u^(3/2)` is the cube of `√u`, so
`1/(√(x + 1) − 1) − (√(x + 1) + 1)/x` is `0`. This applies to a sum
with at most four square roots, whose radicands are sums, products, quotients
and powers with exact rational coefficients; otherwise each square root is an
unknown, as `cos(u)` is. With this replacement, a sum stays as it is when
a denominator is 0 for one sign of a square root, as `√(x²) − x` is. The sum
must have exact rational coefficients and a limited size.

### When a real-only rewrite must decline

A real-only rewrite is skipped when the operand's declared type admits
genuinely non-real values: its type matches `complex` or `imaginary`, but not
`real`. The shared gate is `isEligibleRealRewrite` in
`src/compute-engine/function-properties/index.ts`.

- An unconstrained symbol is eligible.
- A symbol declared `complex` or `imaginary` is not eligible.
- An infinity in the type does not count when every variable has a declared
  type. With `r` declared `real`, `ln(r)` has the type
  `complex | signed_infinity` and is not eligible, because it is not real for a
  negative `r`: `root(ln(r)^3, 3)` stays as written. With `r` declared
  `real<0..>`, it simplifies to `ln(r)`. For an `x` that is not declared,
  `root(ln(x)^3, 3)` simplifies to `ln(x)`.
- With `t` declared `real | nan` or `number`, `ln(t)` has the type `number`,
  which does not tell that it is not real for a negative `t`. When every
  variable has a declared type, a function that is not real for some real
  operands (a logarithm, an even root, `arcsin`, `LogGamma`) is eligible only
  when the types of its operands prove that it is real. `NaN` and the
  infinities of a declared type do not count: with `t` declared
  `real<0..> | nan`, `ln(t)` is eligible. The table `REAL_DOMAINS` in
  `src/compute-engine/boxed-expression/branch-exponents.ts` gives the functions
  and their domains.
- An expression that holds such a part is not eligible: with `r` declared
  `real`, `root((x + ln(r))^3, 3)` stays as written.
- A symbol known positive through assumptions may use a stronger form without
  an absolute value.
- Declared real subtypes, such as `integer`, use the real-safe absolute-value
  form unless assumptions prove a sign.

The exponent in `ln(b^z)` must also be real-eligible before it can leave
the logarithm. This includes `ln(exp(z))` and logarithms in another base.
For a broad type such as the `number` of `i*x`, check the operands too.
A real result such as `Abs(z)` counts as real even for complex `z`.
The principal logarithm has imaginary part in (−π, π], so both `−πi` and
`πi` give `πi` after exponentiation and a principal logarithm.

Branch-cut-sensitive logarithm combinations additionally consult the branch-cut
guard and remain symbolic when an operand is provably on the negative-real
cut.

An odd root is the real root (`Root(-8, 3)` is `-2`) only for an eligible
radicand; for a declared-complex one it is the principal value. So the rewrites
that use the real root apply to eligible operands only, in the canonical form
and in `.simplify()`: `∛(x³) → x`, `∛(xy) → ∛x·∛y`, `∛(−x) → −∛x` and
`(x³)^(2/3) → x²` for an unconstrained `x`, while `∛(z³)`, `∛(zw)`, `∛(−z)` and
`(z³)^(2/3)` stay as written for `z` and `w` declared `complex`.

A power with a rational exponent of even denominator is the principal value.
Exact rational exponents of one base are therefore added or multiplied only
when the value at a negative base stays the same, or when the base is known to
be nonnegative (`boxed-expression/branch-exponents.ts`), by `evaluate()` and by
`.simplify()`: `x^(1/3)·x^(2/3) → x`, while `√x·x^(2/3)`, `√x·x^(1/6)` and
`(x^(5/6))^2` keep their powers. A symbolic exponent is combined with no such
test (`x^a·x^b → x^(a+b)`).

## Recursion and ordering constraints

- Do not call `.simplify()` from inside a simplification rule or from a helper
  invoked by a rule. Re-entering the rule engine can recurse indefinitely.
- Evaluation is not a subset of simplification, and simplification is not a
  subset of evaluation. Choose the operation that matches the intended
  contract.
- A transformation that needs assigned values belongs on an evaluation path,
  not in the value-blind method.
- Domain-sensitive rewrites must be gated by declared types and assumptions;
  they must not inspect an assigned value as evidence.
- Completed regression campaigns belong in tests and Git history rather than
  in this specification.

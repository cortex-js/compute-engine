A proposition can name a condition on data or stand for a truth value.
The question you ask determines how to test it.

**Does this value pass?** Combine comparisons with `&&` for “and”, `||`
for “or” and a prefix `!` for “not”.

```epsil
let n = 7
n > 0 && n < 10
// ➔ true
```

**Which values pass?** Use `exists` to ask whether at least one value
passes and `forAll` to ask whether every value passes. Only 3 has square
9 in this range, so the two questions have different answers.

```epsil
[exists(n in 1..4, n^2 == 9), forAll(n in 1..4, n^2 == 9)]
// ➔ [true,false]
```

**Can the formula ever be true?** With symbolic propositions, use
`isSatisfiable` to look for one assignment that works and `isTautology`
to test every assignment. The formula below holds only when `p` is true
and `q` is false.

```epsil
[isSatisfiable(p && !q), isTautology(p && !q)]
// ➔ [true,false]
```

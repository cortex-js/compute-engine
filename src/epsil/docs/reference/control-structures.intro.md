Use a comprehension to collect results and a loop to update a running
value. For example, the odd numbers from 1 through 6 are 1, 3 and 5.
A comprehension can select those numbers and square each one.

```epsil
[n^2 for n in 1..6 if n % 2 == 1]
// ➔ [1,9,25]
```

If you only need the sum, a loop can add each square to a running total.
Here `continue` skips the rest of the body for even numbers.

```epsil
let total = 0
for n in 1..6 {
  if n % 2 == 0 { continue }
  total += n^2
}
total
// ➔ 35
```

An `if` can also return a value. This step of the Collatz sequence halves
an even number or triples an odd number and adds one.

```epsil
let n = 7
if n % 2 == 0 { n / 2 } else { 3*n + 1 }
// ➔ 22
```

Use `match` to take a value apart. The tuple pattern below binds both
coordinates before computing the squared distance from the origin.

```epsil
match (3, 4) { (x, y) => x^2 + y^2 }
// ➔ 25
```

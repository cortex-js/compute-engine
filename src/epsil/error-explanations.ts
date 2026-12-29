/**
 * Extended explanations for diagnostic codes, served by `epsil doc <code>`
 * and advertised by a `note:` footer on rendered diagnostics.
 *
 * Philosophy (ruled 2026-08-12): no opaque numeric codes and no separate
 * `--explain` registry — the kebab-case diagnostic codes ARE the stable
 * identifiers, and the doc command is the lookup surface. An entry exists
 * only when there is genuinely more to say than the diagnostic message
 * already does; the footer is emitted only for codes present here, so there
 * is never a "no extended information available" dead end.
 *
 * Entries are plain text (printed to a terminal): short paragraphs separated
 * by blank lines, with `code` spans in backticks. The first sentence should
 * stand alone — it doubles as the summary line.
 *
 * Backticks are the ONLY code marker — not double quotes. `scripts/
 * build-error-docs.ts` renders these into MDX for https://epsil.dev/errors/,
 * where a backtick span becomes a code span and is exempted from the entity
 * escaping that `<`, `>`, `{` and `}` need everywhere else. Code left in
 * double quotes still reads on a terminal, but on the site it renders as
 * prose in straight quotes. Double quotes are kept for what they actually
 * quote: fragments of diagnostic text (`"expected T, got U"`).
 */
export const ERROR_EXPLANATIONS: Record<string, string> = {
  'collection-size-limit': `The collection exceeds the automatic materialization limit.

The engine stores a bounded collection with effects so that later reads never repeat those effects. Use smaller batches, convert explicitly with \`listFrom\` or increase \`maxCollectionSize\` on the engine. If the size was unknown, some effects may already have happened.`,

  'unresolved-loop-domain': `The collection of a \`for\` loop cannot be computed.

For example, \`for i in 1..n { print(i) }\` needs a value for \`n\`. Give the bound a value before the loop. If a function supplies the collection, check that the call gives a collection for these arguments. An empty collection is valid and runs the body zero times.`,

  'spread-tuple': `A spread (\`...x\`) in a list literal or in \`set(…)\` was given a tuple. Tuples are units — a point, a pair — so they do not splice into a surrounding collection; the spread would silently do nothing, which is why it is rejected instead.

To use a tuple's elements as list elements, convert explicitly: \`ListFrom(t)\` is the list of t's elements, so \`[...ListFrom(t), 3]\` splices them. (In a CALL argument list the rule is reversed: \`f(...t)\` spreads the elements of a tuple as arguments, and so does \`f(...xs)\` for a finite list \`xs\`.)`,

  'incompatible-type': `A value's type does not match what its context requires — a typed declaration (\`let x: string = …\`) whose initializer has a different type, an argument outside a function's signature, a function body whose value is outside the declared result type (\`function g() -> integer { "a" }\`), or a value that fails a type ascription.

The message reads "expected \`T\`, got \`U\`": T is what the context requires, U is what the value actually has. The diagnostic underlines the offending subexpression. When it underlines more than that (a whole statement), a site follows: "at \`x\`" quotes the subexpression. A type like \`list<string^5>\` is a list of exactly 5 strings; \`integer\` is a whole number, finite like every bare numeric type name.

When two arguments of a call are in each other's place, a note says so ("arguments 1 and 2 look exchanged") and the fixit exchanges them: \`map([1, 2, 3], x => x^2)\` becomes \`map(x => x^2, [1, 2, 3])\`. \`map\` takes its function first, because it takes any number of collections after it; \`filter\`, \`reduce\` and most other operations take the collection first.

When a list is written where a tuple is expected, a note says "a tuple is written with parentheses" and the fixit writes the parentheses: with \`function move(p: tuple<real, real>)\`, \`move([0, 0])\` becomes \`move((0, 0))\`. The same fixit applies to a declaration (\`let p: tuple<real, real> = [1, 2]\`), an assignment and a declared result. A tuple of a named type is built with its constructor instead: \`point(0, 0)\`.

The check runs twice by design: once statically, when the program is canonicalized (reported before anything runs), and again during evaluation, where the mismatch becomes an error value that propagates outward (see \`epsil doc runtime-error\`).`,

  'unevaluated-tuple': `A destructuring \`let (a, b) = v\` takes a tuple apart. Here the value has a tuple type, but its evaluation did not give a tuple, so its elements are not known and no name is bound.

A function that needs numeric input stays unevaluated when its input is exact: \`svd([[1, 2], [3, 4]])\` has the type of a tuple of three matrices, and gives the tuple only with numeric input. Write \`N(…)\` around the value: \`let (U, S, V) = N(svd([[1, 2], [3, 4]]))\`. A symbol that has a tuple type and no value, such as a name that the host declared, gives this error too: give it a value before the destructuring.`,

  'expected-present': `A presence assertion \`x?!\` (\`AssertPresent(x)\`) was evaluated on an absent value: \`missing\`, \`NaN\`, or an indeterminate form such as \`0/0\`. The assertion says "this value is present, fail otherwise", and it failed; the error names the operand as written.

An absent value is a data state, not a bug in itself: an index out of range (\`xs[i]\`), a \`first(filter(…))\` that found nothing, a restricted value whose condition did not hold. Decide what the program should do when it happens. Write \`x ?? fallback\` to replace the absent value, test it with \`isMissing(x)\` and branch, or keep the assertion where absence really is a violated precondition and let the error propagate (\`if let v: !error = …\` catches it). \`Nothing\` is the value of an empty block, not an absent datum, and passes the assertion.`,
  'no-product-between-points': `Two points (tuples) were multiplied, and there is no implicit product between points. Multiplication of a point by a SCALAR is defined — it scales each component — and so is adding two points of the same arity, but \`(1, 2) * (3, 4)\` has no single meaning, so the engine rejects it rather than guessing.

Say which product you mean. \`Dot(a, b)\` is the inner product (\`(1,2)·(3,4)\` is 11) and is defined whenever the two points have the same number of components. \`Cross(a, b)\` is the cross product, defined only for two 3-component points; the message names it only when both operands have three components, because for a pair of plane points it would just produce an \`incompatible-dimensions\` error instead.

Juxtaposition, \`\\cdot\` and \`\\times\` all parse to the same multiplication, so writing \`a \\times b\` between two points does not select the cross product — spell \`Cross(a, b)\` for that.`,

  'no-division-by-point': `A point (tuple) was used as a divisor. Dividing a point BY a scalar is defined — it scales each component, so \`(4, 6) / 2\` is \`(2, 3)\` — but there is no reciprocal of a point, so neither \`x / (1, 2)\` nor \`(1, 2) / (3, 4)\` has a meaning to give them.

If you meant to scale by the reciprocal of one component, index it: \`p / q[1]\`. If you meant a component-wise quotient, build it explicitly from the components.`,

  'return-in-expression-body': `A \`Return\` appears in an operand of \`Sum\`, \`Product\`, \`Integrate\`, \`D\`, \`ND\`, \`NIntegrate\`, \`Limit\` or \`NLimit\` (the operator is named in the error): in the body, a bound or a variable. These operands are expressions, computed once per index value or integration point, not statement blocks of the enclosing function, so a \`Return\` there has no function to end. Before, it stayed in the value: \`Sum(1 + Return("q"), (k, 1, 2))\` was \`2 + 2Return("q")\`.

To leave a function early, test the condition outside the operator and return from the function body. A \`Return\` inside a function literal in the body (\`Sum(Apply(x ↦ { return 2x }, k), (k, 1, 3))\`) ends that function and is allowed.`,

  'missing': `A function was called with fewer arguments than its signature requires; the error marks the position of the argument that was not provided.

Check the signature with \`epsil doc <FunctionName>\`. Optional parameters never produce this error — only required ones do.`,

  'unexpected-argument': `A function was called with more arguments than its signature accepts; the quoted value is the first extra one.

Check the signature with \`epsil doc <FunctionName>\`. A common cause is passing a collection's elements separately where the function expects the collection itself (or the reverse).`,

  'callback-arity': `A collection operator was given a callback that declares a different number of parameters than the operator passes it — \`Map((p, q) => p + q, xs)\`, where Map applies the callback to one element at a time.

An ordinary call may supply fewer arguments than a function declares: \`f(1)\` on a two-parameter \`f\` is partial application, and yields a function awaiting the rest. Inside a collection operator that is never what was meant, because the OPERATOR decides how many arguments the callback receives — so \`Map\` would build a list of leftover functions rather than a list of results. The check is therefore specific to operator-owned callback slots; ordinary calls still curry.

If the elements are pairs (or tuples) and the callback meant to take one apart, write the parameter as a tuple pattern: \`Map(((p, q)) => p + q, pairs)\` — the extra parentheses make it ONE parameter that is destructured, not two parameters.

An expression in the place of a function is read as a function of the names written in it, whether or not they have a value: \`map(k*x, xs)\` has two names, \`k\` and \`x\`. Write the function, \`map(x => k*x, xs)\`, or, for an operator that takes one, name the variable: \`integrate(k*x, (x, 0, 1))\`.

A few operators read the callback's arity as a choice between two modes and accept either: \`Sort\` takes a unary sort key or a binary comparator, and \`Iterate\` takes \`f(previous)\` or \`f(index, previous)\`. Those report this error only when the callback matches neither.

A pipe stage is checked on the same grounds but reports \`pipe-stage-arity\`, because the remedy there is different.`,

  'invalid-projection': `A projection takes different field names in the requested order. Write \`people[["age", "name"]]\` for two fields or \`people[[2, 1]]\` for two positions.`,

  'invalid-pipe-branch': `Each branch takes the whole input. Write \`xs |> (sum, ys => take(ys, 3))\`. Materialize a bounded input first if it has effects.`,

  'invalid-pipe-unit': `A string after a pipe is a unit, written as a literal: \`90 s |> "min"\` converts to minutes. An interpolated string (\`q |> "{u}"\`) is not a literal, so it is not a unit stage, and a string is never a function. To convert to a unit computed at run time, write \`unitConvert(q, evaluate(u))\`: a bare name in the unit position of \`unitConvert\` is a unit name, not a variable.`,

  'unitless-pipe': `A unit after a pipe converts a quantity. Attach a unit to a number with a space, as in \`2 feet\`. Then convert it with \`2 feet |> inches\`.`,

  'pipe-stage-arity': `A pipe stage declares a number of parameters it can never be called with — \`[100, 200] |> (x, y, z) => x + y + z\`. A pipe passes its stage exactly one value, so only a stage that accepts one argument can be applied.

As with a callback slot, an ordinary call may supply fewer arguments than a function declares — \`f(1)\` on a two-parameter \`f\` is partial application — but a pipe is not an ordinary call: the piped value is the whole argument list, so a leftover function is never the result the pipeline was written to produce.

A stage that genuinely takes several arguments is written as a CALL, with \`_\` marking the slot the piped value fills: \`xs |> Fold(f, 0, _)\`. The \`_\` may be left out when the call is missing exactly one required argument, so \`xs |> Take(10)\` means \`xs |> Take(_, 10)\`.

If the piped value is a collection whose elements are tuples and the stage meant to take one apart, write the parameter as a tuple pattern — \`pairs |> ((p, q)) => p + q\` — where the extra parentheses make it ONE parameter that is destructured.`,

  'argument-name-unknown': `A call passed an argument by name (\`f(rate: 0.05)\`), but the called function declares no parameter with that name; the message lists the names it does declare, and a "did you mean" points at the closest one.

Only parameters that carry a name in the function's declaration can be addressed by name — an unnamed parameter is positional-only. Check the signature with \`epsil doc <FunctionName>\`.`,

  'argument-order-invalid': `In a call that mixes positional and named arguments, all positional arguments must come first: once one argument is named, every later argument must be named too.

\`f(1, rate: 0.05)\` is fine; \`f(rate: 0.05, 1)\` is this error — after \`rate:\` there is no position left for a bare \`1\` to occupy unambiguously.`,

  'argument-name-duplicate': `The same parameter was supplied twice — either two named arguments used the same name, or a named argument repeats a parameter that an earlier positional argument already filled.

In \`f(1000, principal: 2000)\` the first positional argument already occupies \`principal\`, so naming it again is this error, not an override.`,

  'argument-names-unavailable': `A call passed arguments by name, but the called function has no declaration the engine can read parameter names from — it is undefined, a local function not yet declared, or held in a variable whose declared type gives no parameter names (\`function\`, or a signature such as \`(number, number) -> number\`).

Named arguments are checked against the declaration the call resolves through; with no declaration visible there is nothing to check the names against. For a variable, only its declared type counts, never the function it holds now: that function can change after the call is written. A declared type that is a union of signatures gives its parameter names when every member has the same names in the same order and the same optional parameters, as in \`((x: number, y: number) -> integer) | ((x: number, y: number) -> string)\`. When the members differ (\`(x, y)\` in one, \`(y, x)\` in another), a name does not say which argument it fills, and the call is this error. A local of a function body declared with \`let\` and a function literal, with no type (\`let h = (x, y) => x - y\`), takes the names of that function literal only when no assignment of the body writes the local. Call it positionally, move the definition before the call, or declare the variable with a signature that names its parameters (\`let g: (x: number, y: number) -> number = …\`).

A function that calls itself in its own body takes the names of its own parameters: \`function pw(x, n) { if n == 0 { 1 } else { x * pw(x, n: n - 1) } }\` is accepted. A self-call in a later clause of a function with several clauses (\`function f(0) { 1 }\`, then \`function f(n) { n * f(n: n - 1) }\`) has no single list of names to match, and is this error: call it positionally.

The same error covers an OVERLOADED function whose overloads accept the call but disagree about which argument fills which parameter — the names then pick an argument order rather than just an implementation, and the engine will not guess. Call it positionally, or give the overloads distinct parameter types.`,

  'argument-names-required': `The called function requires every argument to be written with its parameter's name (\`Person(firstName: "Alan", age: 42)\`); the message lists the names, in declaration order.

Object-type constructors are the functions in this shape. An object type's fields are frequently several of the same type, so a positional call that transposed two of them would be accepted in silence and build a wrong object with no error anywhere. Because the arguments are named, their order does not matter.`,

  'argument-optional-skipped': `A named argument supplied an optional parameter while an optional parameter declared before it was left out.

Arguments are matched to declared positions, and there is no way to leave a hole in the argument list — so an optional parameter can only be named when every optional parameter declared before it is also supplied (by position or by name). Supply the earlier optional too, or omit both.

A parameter with a default value is never the cause: when a named argument skips it, it takes its default. With \`function f(x, density: number = 1, factor: number = 2)\`, the call \`f(3, factor: 5)\` is \`f(3, 1, 5)\`. Only an optional parameter WITHOUT a default (\`number?\` in a declared signature) leaves a hole. One exception: a function that calls itself by name in its own body, with named arguments, does not fill a skipped parameter whose default names a constant (\`k = weight\`), because a local of the body can have the same name. Supply that argument in the self-call.`,

  'default-value-invalid': `A parameter's default value (the part after \`=\` in \`function f(x, k: number = 2)\` or \`(x, k = 2) => …\`) is not one the language accepts here. A default is a constant: a number (with an optional sign), a string, \`true\` or \`false\`, the empty list \`[]\`, the empty dictionary \`{}\`, a constant (a constant of the library, \`Integers\`, \`Pi\`, or a symbol declared constant before the function is defined) or a symbol that the parameter type lists (\`mode: symbol<Auto> | symbol<Manual> = Auto\`) — a value that the signature can store and print, as in \`(x: number, k: number = 2) -> number\`. A default fills an argument that the call leaves out, and nothing else.

The message gives the reason:
- Any other expression (\`k = x + 1\`, \`xs = [1, 2]\`) has no spelling in a signature. For a computed or non-empty default, leave the parameter required and pass the value at each call.
- A symbol that names a variable (\`k = n\`, \`k = weights\`), or that is not declared and is not listed by a \`symbol<…>\` parameter type, is refused: a default is a constant, and such a symbol would be read when the call runs. Write a constant, or pass the argument.
- A default that names a parameter of the same list (\`(x, k = x) => …\`) is refused.
- A function with a rest parameter (\`(x, k = 2, ...rest) => …\`) has no defaults: drop the default or the rest parameter.
- \`Nothing\` and \`Missing\` are refused: \`Nothing\` is the value of an empty block, not an argument value, and \`Missing\` is a result only, not a value that a call supplies. Write a constant that the body can test (\`f(n: integer, start: list = []) = [n] if start == [] else start\`), or define a second function without the parameter (\`run(n)\` and \`runFrom(n, start)\`).
- A \`bind\` parameter of a \`hold\` definition cannot have a default: it names a variable that the caller writes.
- A default beside a literal parameter (\`function f(0, k = 2)\`) is refused: a literal parameter makes the definition a clause of a multi-clause function, and a default in a multi-clause function is not supported yet, because the clause that receives a call is not always known when the call is completed with the default. For the same reason, adding a second clause to a function with a default (or a clause with a default to a function that has several) is refused when the definition runs.`,

  'zero-index': `Indexing is 1-based: \`xs[1]\` is the first element of a collection and \`xs[n]\` the n-th, so the literal index 0 never names an element (it yields NaN).

The last element is \`xs[-1]\` — negative indices count from the end, which is usually what a 0-index habit is reaching for.`,

  'unmatched-pipe-rule':
    'A pipe stage written with `->` replaces matches in the whole formula. To square each number, write `[1, 2, 3] |> x => x^2`.',
  'mapsto-arrow-expected': `\`->\` and \`=>\` are different operators: \`->\` pairs a key with a value (the key must be a string, as in a dictionary entry) and also writes function TYPES in annotations (\`(number) -> number\`), while \`=>\` is the mapsto arrow that builds a function value.

So \`(x) -> x^2\` reads as a key-value pair with a malformed key, not a function literal. Write \`(x) => x^2\` for the function; the fixit in the diagnostic applies exactly that rewrite.

In a call, \`name -> value\` is a rule argument — a key-value pair whose key is the name, as in \`f(GridLines -> 1, Axes -> 2)\`. So \`map(x -> x^2, xs)\` passes a key-value pair where \`map\` expects a function, and the diagnostic names the argument. Write \`map(x => x^2, xs)\`; the fixit applies that rewrite too.`,

  'mapsto-arrow-legacy': `\`|->\` was the mapsto arrow in earlier versions of the language. It is now spelled \`=>\`, the same arrow a \`match\` case uses for its body — one glyph, meaning "yields", in both places.

Write \`x => x + 1\`; the fixit in the diagnostic replaces the arrow for you. The expression was parsed as the function it was meant to be, so any other diagnostic reported here is a separate problem.`,

  'dictionary-entry-expected':
    'Write a dictionary entry such as `color: "red"` or a spread such as `...options`. A closing brace can finish the dictionary.',

  'legacy-interpolation': `String interpolation uses braces. Replace \`"Hello \\(name)"\` with \`"Hello {name}"\`. To include literal braces, escape them as \`\\{\` and \`\\}\` or use a raw string such as \`#"{name}"#\`.`,

  'legacy-dictionary-arrow': `Write \`{color: "red"}\` for a dictionary and \`{}\` for an empty dictionary. A dictionary comprehension or pattern also uses a colon. Keep \`->\` for standalone pairs and function types.`,

  'computed-key-expression-expected': `A computed dictionary key is one expression that evaluates to a string. Write \`{[name]: value}\` to use the value of \`name\` as the key, or \`{name: value}\` for the literal key \`"name"\`.`,

  'dictionary-body-parentheses': `Immediately after \`=>\` a brace opens a block in a function literal or a \`match\` case. Put a dictionary in parentheses to return it directly, as in \`x => ({value: x})\`. An empty block \`() => {}\` gives \`nothing\`. Write \`() => ({})\` for an empty dictionary. To return a single pair from a block, group the pair as in \`x => { ("key" -> x) }\`.`,

  'brace-set-literal': `Braces make a dictionary in expression position, as in \`{x: 1, y: 2}\`, \`{}\`, \`{...d1, ...d2}\` and \`{k: v for k in ks}\`. A set uses its constructor, including in a \`match\` pattern.

Write \`set(1, 2)\` for \`{1, 2}\`, \`set(...a, ...b)\` for the union of the elements of \`a\` and \`b\`, and \`setFrom([x^2 for x in xs])\` for a set comprehension. To use a block in an expression, write \`do { let t = 2; t^2 }\`. Immediately after \`=>\`, braces alone open a block.`,

  'other-language-syntax': `A construct of another language that Epsil spells another way. The diagnostic names the construct and gives the Epsil spelling.

- \`return x\`: Epsil has no \`return\`. A function gives the value of its last expression, so \`function f(x) { x + 1 }\` returns \`x + 1\`. When the \`return\` ends the body of a function, the fixit removes it; an early \`return\` in a nested block has no local rewrite: restructure with \`if … else\`, whose branches are values.
- \`i++\`, \`i--\`: write \`i += 1\`, \`i -= 1\` (the fixit).
- \`elif\`: write \`else if\` (the fixit).
- \`# note\`: a comment starts with \`//\` (the fixit). A \`#\` followed by a name is a pragma (\`#error\`).
- \`def f(x):\`: write \`function f(x) { … }\`, or \`f(x) = …\` for a formula. The line and its indented body are skipped.
- \`function(x) { … }\` as a value: write \`(x) => …\`, or \`(x) => { … }\` for a body of statements (the fixit).
- \`for (let i = 0; i < 3; i++)\`: write \`for i in 0..2 { … }\`. The body is checked.

The rest of the program was parsed as if the Epsil spelling were there, so any other diagnostic reported here is a separate problem.`,

  'chained-assignment': `An assignment is a statement, not a value, so assignments do not chain. In \`a = b = 5\` the OUTER \`=\` assigns and the inner one compares: \`a\` would receive the boolean of \`b = 5\`. In \`a := b := 5\` the inner assignment is an operand, which is not allowed.

Write two statements, \`b := 5; a := b\`, or \`a := (b == 5)\` if the comparison was the intent.`,

  'floor-division-comment': `\`//\` starts a line comment, not floor division — everything after it on the line is ignored, which silently truncates an expression like \`a // b\`.

Use \`Floor(a / b)\` for the integer quotient.

The warning is for a comment that holds only numbers and arithmetic after code on the same line. It is not given after a whole call of the command \`print\`, where such a comment gives the expected output (\`print(f(3)) // 9\`).`,

  'control-outside-loop': `\`break\` and \`continue\`, and their call forms \`Break()\` and \`Continue()\`, are only valid directly inside a \`while\` or \`for\` body — and the loop context resets at every function, so a \`break\` inside a function literal DEFINED in a loop is still outside the loop.

A program with this error does not run. In MathJSON, a \`Break\` or \`Continue\` that reaches the end of a function body or a statement of a \`Block\` is the error \`control-outside-loop\`, and the next statements of the block run.

To stop a pipeline early, restructure with a condition or a Take/Filter stage instead of breaking out of a callback.`,

  'match-not-exhaustive': `A \`match\` whose subject has a CLOSED type — a sum declared with \`type light = red | green | yellow\`, or \`boolean\` — has no case for some of the values the subject can hold; the message spells each uncovered value as the pattern that would match it (\`yellow()\`, \`node(_, _)\`, \`false\`). Such a subject evaluates to the \`match-no-case\` error value, which is rarely what was meant.

Add a case for each uncovered value, or a final \`_\` case if they share a result. A case covers a value only when it matches it UNCONDITIONALLY: a constructor pattern whose operands are all wildcards or bindings (\`node(v, cs)\`, \`node(v, ...)\`), a typed binding (\`x: green\`), a wildcard or bare binding, or an or-alternative of those. A case with an \`if\` guard, a literal operand (\`lit(0)\`) or a pin (\`== value\`) is conditional and counts for nothing, because the check does not reason about conditions.

The check reads the subject's type from its annotation — a parameter (\`function f(t: light)\`), a typed \`let\`/\`const\`, or a typed \`match\` binding — and only ever reports a type it can enumerate from a declaration. A subject without an annotation, or of an open type (\`integer\`, \`string\`, a union with a member that is not a variant such as \`light | nothing\`), is never reported. It is a warning: the program still runs.

No warning does not make the \`match\` total. A \`boolean\` subject that stays symbolic (an undecided comparison) is neither \`true\` nor \`false\`, and a declared name with no value (\`let u: light\` without an initializer) is not one of its constructors; both reach no case even when every alternative is covered. A final \`_\` case handles them.`,

  'equation-not-assignment': `In expression position \`=\` is an equation, and only a statement assigns. So in \`let a = 0; match 1 { 1 => a = 2 }; a\` the case body compares \`a\` with \`2\`, nothing reads the result, and \`a\` stays \`0\`.

Write \`1 => { a = 2 }\` to assign, or \`1 => a == 2\` if the comparison was meant. A named \`function\` statement that writes an outer variable must declare the \`scope\` effect. An explicit function-type annotation on a variable must admit that effect too: \`let f: (number) scope -> nothing = x => { a = 2 }\`. An unannotated function-valued variable keeps type \`function\`; its value carries its effects.

The warning applies to the whole body of a \`match\` case, of a branch of a conditional expression and of a function, when the left side is a variable that the program declares, other than a constant, or an element or a field of a declared variable (\`a[1] = 2\`, \`p.x = 2\`), and nothing reads the value of the body. The body of a function counts as unread when each read of the function's name is a call whose value is discarded. A body whose value is read (\`let r = match k { 1 => a = 2 }\`, a function literal passed to \`map\` or \`solve\`, the last statement of the program) and an equation of a free name, of a constant, of a parameter or of a pattern variable, or of an element or a field of one, get no warning. It is a warning: the program still runs.`,

  'same-of-variable': `\`isSame\` compares expressions as written. With \`let a = 1\`, \`isSame(a, 1)\` is \`false\` because the name \`a\` differs from the number \`1\`. The same rule applies to function parameters and loop variables.

Write \`a === 1\` for structural identity of the values or \`a == 1\` for mathematical equality. To evaluate only one operand before comparing the expressions, write \`isSame(evaluate(a), 1)\`. The warning lets the program run.`,

  'function-named-unit': `A name after a pipe is a function when the program or the library defines it, and a unit otherwise. A few units have the name of a library function, such as \`min\` (minute) and \`second\`. With \`let q = 90 s\`, \`q |> min\` calls the function \`min\` and gives \`90 s\`. Write the unit as a string to convert: \`q |> "min"\` gives \`quantity(3/2, min)\`. The string form also writes a compound unit, as \`unitConvert\` does: \`q |> "gal/min"\`. The newton \`N\` is not reported: \`q |> N\` is the numeric approximation of \`q\`, and \`q |> "N"\` converts to newtons.`,

  'pipe-into-variable': `A pipe adds the piped value to a call only when a required argument is missing. The variable of \`solve\`, \`D\`, \`factor\`, \`series\` and the other operators on polynomials can be left out (\`solve(x^2 == 4)\` finds its unknown), so \`solve(x)\` is a complete call about the expression \`x\`, and the pipe does not add the value to it. As a result, \`x^2 == 4 |> solve(x)\` is a type error, \`x^3 |> D(x)\` stays unevaluated, and \`x^2-1 |> factor(x)\` gives \`(x^2 - 2) * x^2\`.

Write \`_\` where the piped value goes: \`x^2 == 4 |> solve(_, x)\` gives \`[2, -2]\`, and \`x^3 |> D(_, x)\` gives \`3x^2\`. When the variable can be left out, name the function alone: \`x^2 == 4 |> solve\`. It is a warning: the program still runs.`,

  'unused-variable': `A \`let\` or \`const\` of a block, of a loop body or of a function body gives a name a value, and nothing in its scope reads the name. So in \`function f(n) { let unused = n * 2; n + 1 }\` the product is computed and thrown away. An unused name is often a sign of a mistake: a later line reads another name where it meant this one.

Remove the declaration, or read the name where it was meant. When the value has an effect (\`let r = print(x)\`), keep it as a statement (\`print(x)\`). When the value is not needed, start the name with \`_\` (\`let _t = …\`), which gets no warning. An assignment to the name is not a read. A binding at the top level of a program gets no warning, because another cell of a notebook, or the host, can read it. It is a warning: the program still runs.`,
  'overwritten-before-read': `A local variable is given a value, by its \`let\` or by an assignment statement, and the next statement of the same block that uses the name assigns it again, before anything reads the first value. So in \`let s = 0; s = n * n; s\` the value \`0\` is never read.

Remove the first value (\`let s = n * n\`), or read the name where it was meant. The warning is given only when no path of the program can read the first value: not when the second assignment is in a branch, when a function, a comprehension or a held expression of the scope reads the name, when a \`break\` or a \`continue\` is between the two statements, for a \`const\`, or for a binding at the top level of a program. It is a warning: the program still runs.`,
  'undecided-condition': `The condition of an \`if\` or a \`while\` calls a function that the library, the host and the program do not define: \`g(x) = "{x}" if isInteger(x) else "{N(x)}"\`, where the library has no \`isInteger\`. A call of an unknown function is not an error: it stays as written, as a symbolic value. So the condition is neither \`true\` nor \`false\` and stays unevaluated: \`g(2)\` gives \`If(isInteger(2), …)\`.

The same holds for the guard of a \`match\` case (\`a^q if isInteger(q) => …\`) and for the predicate of a rule (\`Rule(_x^_n, _x, (x, n) => isInteger(n))\`): a case or a rule applies only when its test is \`true\`, so this case is never selected and this rule never replaces anything.

Call a function that exists (\`epsil doc <keyword>\` searches the library), or define the function in the program. To test the type of a value, write \`x is integer\`. It is a warning: the program still runs.`,

  'undecided-predicate': `The test of a \`filter\`, a \`count\`, a \`countIf\` or the \`if\` of a comprehension gave a value that is neither \`true\` nor \`false\` for an element. A comparison with a name that has no value stays a comparison: for the element \`z^2 + y\`, the test \`t => t != 0\` gives \`z^2 + y != 0\`, and a call of a function that has no definition stays a call. A \`filter\` and a comprehension keep an element only when its test is \`true\`, so this element is not kept, and \`count\` and \`countIf\` stay unevaluated.

Write \`isTrue(…)\` around the test to decide it: \`isTrue(p)\` is \`true\` when \`p\` is \`true\`, and \`false\` otherwise. So \`filter(pairs, t => !isTrue(t[2] == 0))\` keeps each pair whose second element is not known to be \`0\`, and \`filter(pairs, t => isTrue(t[2] != 0))\` keeps each pair whose second element is known not to be \`0\`.

Do not test with \`isSame(t[2], 0)\`: \`isSame\` compares its operands as written, before they are evaluated, so \`isSame(1 + 1, 2)\` is \`false\`. It is a warning: the program still runs.`,
  'list-changed-in-place': `A list was changed in place with a method, as in JavaScript or Python: \`xs.push(e)\` or \`xs.append(e)\`. An Epsil list is a value and does not change in place, and a list has no \`push\` or \`append\` member. Write \`xs = append(xs, e)\`, which gives a new list and assigns it to \`xs\`. To build a list in a loop, a comprehension is often shorter: \`[e for x in xs]\`.`,
  'add-to-one-element-list': `\`xs += [e]\` adds \`e\` to each element of the list \`xs\`: \`+\` on two lists adds them element by element, as vectors (\`[1, 2] + [10, 20]\` is \`[11, 22]\`), and \`+=\` is \`xs = xs + [e]\`. It does not append, as it does in Python. To append, write \`xs = append(xs, e)\`; to join two lists, \`xs = [...xs, ...ys]\`. When \`xs\` is the empty list \`[]\`, the addition fails, and the diagnostic is an error.`,
  'add-of-strings': `Two strings were added with \`+\`, as JavaScript and Python do to concatenate them: \`"a" + "b"\`. In Epsil, \`+\` adds numbers, and it adds two lists element by element; it does not concatenate. Write \`join("a", "b")\`, which gives \`"ab"\`. For \`s += "b"\`, write \`s = join(s, "b")\`.

An interpolation also concatenates, and it takes a value that is not a string: with \`n\` equal to \`3\`, \`"n = {n}"\` is \`"n = 3"\`. To concatenate the strings of a list, write \`stringJoin(xs)\`, or \`stringJoin(xs, ", ")\` to put a separator between them.`,
  'nominal-tuple-comparison': `A tuple and a value of a nominal tuple type are unequal even when all their fields agree. After \`type point = tuple<x: number, y: number>\`, the comparison \`point(1, 2) == (1, 2)\` gives \`false\` and \`point(1, 2) != (1, 2)\` gives \`true\`.

To compare points, use a point on both sides, as in \`point(1, 2) == point(1, 2)\`. The warning also applies to a point read from an array. The program still runs.`,

  'symbol-expected': `A name was required at this position — after \`let\` or \`const\`, as a \`for\` loop's variable, as a function's or parameter's name — but something else was found there (\`let = 42\`).

A subtler cause: the word written there is one the grammar itself consumes. \`for = 3\` is not an assignment to a variable named \`for\` — the \`for\` starts a for-loop, and the loop machinery then finds no variable name. To use such a word as a name anyway, spell it verbatim, wrapped in backquote characters: "let \`for\` = 3" (see \`epsil doc reserved-word\`).`,

  'reserved-word': `A word the language reserves was used where it cannot be a plain identifier. Two cases share this code: an active keyword where an expression was expected — \`y = while\` reads as the start of a \`while\` loop, not as a value named \`while\` — and a literal word (\`true\`, \`false\`, \`Infinity\`, \`oo\`, \`NaN\`) used to NAME a binding (\`let NaN = 1\`): a literal can never be a binding name, in any position.

Only the words the grammar actually consumes today are rejected. The longer documented reservation list (\`set\`, \`with\`, \`label\`, …) stays fully usable — a future construct claims its word contextually where possible (as \`type\` and \`alias\` do), so those words may never be taken at all.

The verbatim form always works: the name wrapped in backquote characters, "let \`while\` = 3", is an ordinary symbol in every position. Note that a BINDING position may accept an active keyword bare (\`let while = 3\` binds), but the bound name is then unreachable in expressions — \`while + 1\` reads as a loop again — so the verbatim spelling is the only robust one.`,

  'asymmetric-operator-whitespace': `An operator was written with whitespace on one side only — \`a+ b\`. An operator with whitespace on both sides or neither is infix (\`a + b\`, \`a+b\`); one with whitespace only BEFORE it starts a new statement instead (\`a +b\` is the value \`a\`, then the prefix expression \`+b\`). The asymmetric middle case matches neither reading, so it is flagged — and recovered as infix, which is almost always what was meant. The quick fix restores the symmetry.

The spacing rule is what lets line breaks alone separate statements: the parser decides where an expression ends from the spacing, so a program without semicolons still parses exactly one way. The same abutment idea splits postfix from prefix \`!\`: \`x!\` (abutting) is Factorial, while \`x !y\` ends the expression \`x\` and starts the prefix Not \`!y\`.`,

  'infinite-span':
    'Use `drop` for a suffix of an infinite sequence or write a bounded prefix such as `xs[..10]`.',
  'span-in-expression':
    'Only a selector can omit a bound or use a stride. Use `Range(start, end, step)` to construct a range anywhere.',
  'invalid-span':
    'Bounds are integer positions. A stride advances by a nonzero integer, for example `xs[..1 by -1]` reads the elements in reverse order.',
  'range-empty': `A range written with \`..\` has two literal bounds, and the first is greater than the second: \`5..1\`. The range \`a..b\` counts up from \`a\` by 1, so this one has no element: a \`for\` loop over it does not run, and a slice with it is the empty list.

To count down, write the step: \`Range(5, 1, -1)\` is 5, 4, 3, 2, 1. The quick fix writes this call. The call \`Range(5, 1)\` with no step counts down too: a \`Range\` with no step counts toward its end in either direction.`,

  'duplicate-dictionary-key': `A dictionary literal repeats a key: in \`{"a": 1, "a": 2}\` the second entry conflicts with the first. Within one uninterrupted run of literal entries, keys are unique by construction — a repeated key there is a typo or a leftover, never an override, so it is reported instead of silently picking one of the two values. (Under error recovery the FIRST entry is the one that remains.)

A spread is an override boundary: \`{"a": 1, ...d, "a": 2}\` is legal, and the second \`"a"\` deliberately overrides whatever the spread brought in — last wins, no diagnostic. And only literal keys are checked: a key computed at runtime cannot collide until the dictionary is actually built.`,

  'parameter-name-mismatch': `A function literal and its type annotation name the same parameter differently — \`const f: (a: number) -> number = (b) => b\`. A parameter name binds wherever it is written, so the \`a\` of the annotation and the \`b\` of the function literal would both claim the same slot, and the engine will not guess which one the body meant.

Rename one side so the two agree — the quick fix renames the parameters of the annotation to match those of the function literal — or leave the annotation's parameters unnamed (\`(number) -> number\`): an annotation's parameter names are optional documentation, while those of the function literal are the real binding.`,

  'absence-marker-binding': `A binding names one of the absence markers \`Nothing\` or \`Missing\`: a \`let\`, a \`const\`, an assignment, a function, a parameter, a loop variable or a \`match\` pattern. The engine recognizes these markers by their name wherever they appear — an arithmetic operand named \`Nothing\` is refused as a non-number, and an arithmetic operand named \`Missing\` is read as absent — so a binding of one of them could never behave like the value it holds. With \`Module\` (see \`epsil doc module-binding\`), they are the only library names that cannot be rebound in any scope. Every other one, including \`Pi\` and \`Square\`, is shadowed by a user binding, with one exception: at the top level of a program, a \`let\` or \`const\` of a library constant that results carry by name (\`Pi\`, \`ExponentialE\`, \`GoldenRatio\`) is refused with a run-time error, because a result built with the library constant would read the user value when its MathJSON is boxed again.

Choose another name. In a \`match\`, a bare name is a new variable, not a comparison: to test for the marker, write \`== Missing\`.`,

  'module-binding': `A binding names \`Module\`: a \`let\`, a \`const\`, an assignment, a function, a parameter, a loop variable, a \`match\` pattern or the index of a \`sum\`. \`Module\` is the operator of every qualified name: \`std::pi\` is \`["Module", "Pi"]\` in MathJSON. It cannot be rebound in any scope. The static check reports every such binding. A \`let\`, a \`const\`, an assignment or a \`function\` statement also defines nothing when it runs, and it evaluates to a \`module-binding\` error value. A parameter, a loop variable, a pattern or an index named \`Module\` is still bound when the program runs, but no binding changes what a qualified name reads: the head of a qualified name always reads the library operator \`Module\`.

Choose another name.`,

  'variable-redeclaration': `A \`let\` or \`const\` declares a name that the same scope already declares: an earlier \`let\`/\`const\` of the same block or program, a parameter of the function whose body this is, or the index of the loop whose body this is. In \`function f(x) { let x = x + 1 … }\` the second \`x\` is such a re-declaration.

A second declaration in one scope is a mistake in practice — a \`let\` where an assignment was meant, or a copied line — and the language cannot tell it from a legitimate second run of the same statement (a loop body on its next turn), so it used to overwrite the binding without a word. To update a binding, assign to it: \`x = x + 1\`. To hold a second value, choose another name.

A \`let\` in a NESTED block is not a re-declaration: \`for k in xs { if c { let k = 1 … } }\` and a closure body that declares a name its enclosing scope also has are ordinary shadowing, and stay legal. The initializer of such a shadowing \`let\` reads the OUTER name. Across programs — a rerun notebook cell or a later REPL line — a top-level \`let\` or \`const\` may replace an earlier declaration and establish a new type. Assignment instead preserves the current binding and its contract. Only a repeat within one program is reported.`,

  'read-before-initialization': `A variable that a \`let\` declares without a value was read before an assignment gave it a value. A \`let\` with no value is valid: \`let x: integer\` declares \`x\`, and \`x\` gets its value when the first assignment to it runs, as in \`let x; x = 1; x\`. The error comes when the read runs, not before.

A \`let\` or a \`const\` with a value gives the variable its value only when its statement runs. A function that reads the variable and is called before that statement gives this error: in \`let a = g(); let c = 2; function g() { c^2 }\`, the call \`g()\` reads \`c\` before \`let c = 2\` runs. A function that assigns the variable and is called before that statement gives this error too, because the statement would replace the value: in \`let a = g(1); let t = 0; function g(k) scope { t = k + 1; t }\`, the call \`g(1)\` assigns \`t\` before \`let t = 0\` runs. Move the call after the declaration, or the declaration before the call.

An assignment in a branch or in a loop body gives the value only when it runs: \`let a: integer; if c { a = 1 }; a\` gives \`1\` when \`c\` is true, and this error when \`c\` is false. A function declared by its type has no value either until a \`function\` statement of the same name defines it, or an assignment gives it a function: \`let f: (integer) -> integer; f(2)\` is this error, and \`let f: (integer) -> integer; f = (x) => x + 1; f(2)\` gives \`3\`.

Give the variable its value in the declaration, \`let x: integer = 0\`, or by an assignment that runs on every path before the read: \`let t = 0; if c { t = 1 }; t\`.`,
  'read-before-declaration': `A statement of a program or block uses a variable before the statement that declares it. A variable is declared by a \`let\` or a \`const\`. This includes a variable initialized with a function: \`let a = h(1); let h = (x) => x + 1; a\` uses \`h\` too early. A top-level \`function\` statement is different: it is prepared before the other statements and can be called above its definition. In \`do { let a = k; let k = 2; a }\` the first statement reads \`k\`, which the block declares only in the next statement. In \`do { k = 5; let k = 2 }\` the first statement assigns it.

The error is found before the program runs. Move the declaration before the first use, or give the local another name. The initializer of a \`let\` is not such a use: \`let t = t * 2\` in a nested block reads the OUTER \`t\`. A use in a function literal is not such a use either, because it runs when the function is called: a function can read a variable that a later statement of the program or block declares. A call of that function before the declaration runs is the run-time error \`read-before-initialization\`. A function literal that the initializer puts in a list, a tuple or a dictionary is such a function: in \`let t = 5; do { let t = [t, (n) => t]; t[2](0) }\` the literal reads the local \`t\`, the list. A function literal that the initializer calls, \`map((v) => v + t, xs)\`, reads the OUTER \`t\`, as the rest of the initializer does.

The unit of a quantity is not a use of a variable with the same name: \`let a = 2 m; let m = 3; a\` is \`2 m\`. A name after a pipe is a use, because it names the variable when the block declares one: in \`let b = 200 cm |> m; let m = 3\`, write the unit as a string, \`200 cm |> "m"\`.`,

  'declaration-without-value': `A \`Declare\` expression with no value is not a statement of a program or of a block: \`["Declare", "x", "'integer'"]\` evaluated alone. Nothing after it can give the name a value, so the declaration is refused. Give the value in the declaration, \`["Declare", "x", "'integer'", 0]\`, or make the declaration a statement of a block that assigns the name: \`["Block", ["Declare", "x", "'integer'"], ["Assign", "x", 0], "x"]\`.

In Epsil every \`let\` is a statement of a program or of a block, so a \`let\` with no value is valid: \`let x: integer\`. A read of the variable before an assignment gives it a value is the error \`read-before-initialization\` (see \`epsil doc read-before-initialization\`).

A \`const\` with no value is this error in every position: \`const c\` or \`const c: integer\`. No assignment can give a constant a value, so the constant could never be read. Give the value in the declaration, \`const c = 6.28\`, or declare a variable with \`let c\` when a later statement assigns it.`,

  'invalid-declaration-attribute': `The last operand of a \`Declare\` expression is a dictionary with a key that is not an attribute of a declaration. A dictionary in that position is the attributes of the declaration, with the keys \`type\`, \`value\`, \`constant\` and \`holdUntil\`, and not the initial value: \`["Declare", "d", "'unknown'", {"dict": {"a": 3}}]\` is this error for the key \`a\`. To give a dictionary as the initial value, make it the \`value\` attribute, \`["Declare", "d", {"dict": {"value": {"dict": {"a": 3}}}}]\`, or add an attributes dictionary after it: \`["Declare", "d", "'unknown'", {"dict": {"a": 3}}, {"dict": {}}]\`.

In Epsil, \`let d = {"a": 3}\` gives the value as the \`value\` attribute, so a \`let\` or a \`const\` does not give this error.`,

  'declaration-below-statement': `A \`let\` or a \`const\` is in a branch of an \`if\` or a \`match\`, or in the body of a loop, without a block around it. A local is declared by a statement of a block or of a function body, and is a local of that block in all of it. Write the declaration as a statement of the block: \`let t = 0; if c { t = 1 }; t\`, or put the branch in a block when the name is a local of the branch only: \`if c { let t = 1; f(t) }\`.`,

  'assignment-to-undeclared-variable': `An assignment writes a variable that is declared, and never declares one. In \`do { t = 1; t }\`, \`t\` has no declaration. Declare the variable with \`let\` or \`const\` in the block, or at the top level of the program, before the assignment: \`do { let t = 1; t }\`. A name declared by an earlier program on the same engine, or by the host, is declared.`,

  'assignment-to-library-function': `A definition in math style, \`Sin(x) := 5\` or \`Sin(x) = 5\`, has the name of a function of the library. The definitions of the library do not change, so the statement is refused, and it defines no function.

To define a function of your own, give it another name: \`mySin(x) := 5\`. A name with an initial lowercase letter, \`sin(x) := 5\`, is a name of the program: it hides the library function \`Sin\` only where the program writes \`sin\`. A \`function\` statement can use the name too: after \`function Sin(x) { 5 }\`, the calls that the program writes \`Sin(…)\` call that function, and \`sin(0)\` is still \`0\`. A math-style definition after that statement in the same block adds to that function: \`function Sin(x) { 5 }\` then \`Sin(0) := 7\`. In a block inside it, the definition is accepted too, and defines a local function that hides it.

\`At(xs, k) := v\` is not a definition: it assigns to the element \`k\` of the list \`xs\`, as \`xs[k] := v\` does.`,

  'selection-write': `A selection can update several elements of a list or matrix. Give all positions in the last bracket. Each destination must exist and occur only once, including positions counted from the end. Supply a scalar or a replacement with the same shape as the selection. The target must stay unchanged while the assignment runs.`,

  'assignment-to-list-element': `An assignment to a list element, \`xs[i] = v\`, gives \`xs\` a new list with the element replaced, as \`xs = replaceAt(xs, i, v)\` does. This error is a write that cannot give a list, and the variable keeps its value.

The target is a name with no value (\`ys[1] = 9\` with \`ys\` not declared). A string key is in a target with more than one position (\`d["a"][1] = 1\`): \`replaceAt\` writes the entry of a key in one dictionary only, and \`epsil check\` reports this before anything runs. An entry of a dictionary, \`d["k"] = v\`, is not this error: it gives \`d\` a copy with the entry \`k -> v\`, as \`d = replaceAt(d, "k", v)\` does. A key with no value when the write runs (\`d[k] = v\` with \`k\` not declared) is this error.

A string is written as \`replaceAt\` writes it, and gives a list: with \`let s: any = "abc"\`, \`s[1] = "z"\` gives the list of characters \`["z", "b", "c"]\`; a variable of type \`string\` (\`let s = "abc"\`) cannot hold that list, and the write is the error \`assignment-type-mismatch\`. A tuple is a value, not a collection: \`p[1] = 5\` with \`let p = (1, 2)\` is the error \`incompatible-type\`. Write the new tuple instead: \`p = (5, p[2])\`. A position past the end, zero or not an integer is the error \`out-of-range\`; the length of a string is its number of characters. A target that is a number, or a position that selects a number (\`xs[1, 1] = 5\` when \`xs\` is a flat list), is the error \`incompatible-type\` of \`replaceAt\`.`,

  'add-to-target': `The target of \`+=\` or \`-=\` is not a variable or an element. \`s += e\` is \`s = s + e\`, and \`L[i] += e\` is \`L[i] = L[i] + e\`, with the positions that \`L[i] = v\` accepts: \`m[j, i] += e\` and \`m[j][i] += e\` are the same element. The base of an element can be any expression: \`p.pixels[i] += e\` and \`f(x)[i] += e\` add to a cell of the array that the field or the call gives.

A field (\`p.x += 1\`), a call (\`f(x) += 1\`) and a string position (\`d["a"] += 1\`) are not accepted. Write the assignment in full, \`p.x = p.x + 1\`, where that form is valid.`,

  'immutable-value-assignment': `A store was made into a value that cannot change: a field of a record or a tuple (\`r.x = 1\`), or an element of a list that is not held by a variable (\`s.px[2] = 9\` with \`px\` a list field of an object, \`m[1][1] = 5\` with \`m\` an array whose cells are lists). Records, tuples and lists are values. Only an object has fields that can be stored, and only an array has cells that can be stored.

For a field of a record, build an updated copy, or declare the type as \`object{…}\`.

For an element, store a new value in the field or the cell: \`s.px = replaceAt(s.px, 2, 9)\`. Or declare it an array, whose cells are stored in place: with \`type S = object{px: array<integer>}\` and \`s = S(px: arrayFrom([1, 2, 3], "integer"))\`, \`s.px[2] = 9\` stores 9 in the second cell. An element of a list that a variable holds is not this error: \`xs[2] = 9\` gives \`xs\` a new list.`,

  'array-allocation-refused': `The storage of a new array could not be allocated: the host refused it, or JavaScript could not allocate it. \`arrayFrom\` asks the host once, with the number of cells and the size of one cell in bytes, before it allocates the storage (\`ce.arrayAllocation\`). A host that permits at most 1,000 cells makes \`arrayFrom(repeat(0, 100000), "integer<0..255>")\` this error, and no array is made.

With no such function, the engine refuses a storage of more than 2 GiB for one array. Make a smaller array, or ask the host for a larger limit.`,

  'parallel-clause-not-first': `In a comprehension, only the first clause can be \`parallel\`: \`[f(x, y) parallel for x in xs, y in ys]\`. The first clause gives the passes, which can run in any order; the other clauses run in order inside each pass, so they cannot be parallel.

To run the inner clause in parallel instead, make it the first clause, or write a parallel comprehension inside the body: \`[[f(x, y) parallel for y in ys] for x in xs]\`.`,

  'parallel-outer-write': `The body of a \`parallel for\` loop changes a variable that is declared outside the loop, and the change is not a \`+=\`. The passes of a parallel loop can run in any order, so a write such as \`L[c] = v\`, \`s = s + 1\` or \`L = replaceAt(L, c, v)\` would give a result that depends on that order.

Write the change as \`+=\` (or \`-=\`): \`L[c] += 1\`, \`s += x\`, \`s -= x\`. A variable that the body changes with \`+=\` is an accumulator: each pass adds its contributions, and the final value is the value before the loop plus all the contributions. The body can declare and change its own locals with \`let\` and \`=\`.`,

  'parallel-accumulator-read': `The body of a \`parallel for\` loop reads a variable that it also changes with \`+=\` (an accumulator). While the loop runs, the value of an accumulator depends on which passes have run, so a read of it in the body gives an unspecified value. (This is the rule of the Dex language and of OpenMP.)

\`epsil check\` reports a read written by name in the body, also in a function literal written in the body: \`L[c] += L[d]\` and \`if s > 3 { … }\`. A read by another route cannot be found before the program runs, and is not reported: a function that the body calls (\`s += total(k)\` with \`function total(x) { s + x }\`), \`parse("s")\`, a function of the host. Its value is still unspecified. The interpreter and the JavaScript target run the passes in order and give the value that this order gives, but a target that runs the passes in parallel declines such a loop, and a later version can give another value.

Read the value after the loop. To use a value of the list from before the loop, copy it first: \`let H = L\` before the loop, then \`L[c] += H[d]\` in the body.`,

  'parallel-effect': `The body of a parallel loop or a parallel comprehension can have only the \`random\` effect. Its passes can run in any order, so an effect such as \`console\` (\`print\`) or \`state\` would happen in an order that is not specified. The message lists the effects that the engine inferred for the body, also for the functions that it calls: a function of the program has the effects of its body, and a loop variable or a parameter whose type is a function type has the effects of that type. \`any\` means that the body calls a function that can have any effect.

Move the effect out of the loop: collect the values with a parallel comprehension, then print them after it. A random draw is accepted: inside \`WithRandomSeed\`, each pass draws from its own frame, so the values do not depend on the order of the passes.

A call, by its name, of a loop variable, a parameter or a variable whose type is not known is inferred \`pure\`: in \`function run(fs) { parallel for f in fs { f() } }\`, a \`print\` in a function of \`fs\` is not seen. A method call on a parameter whose type is not known, such as \`c.matches(ink, 0.02)\` in \`c => …\`, is inferred \`pure\` too. Annotate the parameter with the effects that it admits (\`fs: list<() any -> any>\`) to have such a loop checked. A call in the body of a function that an expression gives, such as \`fs[i]()\`, has the effects \`any\`: loop over the functions instead (\`parallel for f in fs { f() }\`).`,

  'parallel-exit': `A \`break\`, \`continue\` or \`return\` in the body of a parallel loop would leave the loop, or skip the rest of a pass, in an order that depends on how the passes run. A parallel loop always runs every pass.

An inner loop of the body can use \`break\` and \`continue\`: they leave or skip that inner loop only. To skip the rest of a pass, put it in an \`if\`.`,

  'parallel-comprehension-write': `The body of a parallel comprehension changes a variable that is declared outside it. A parallel comprehension gives one element for each pass and changes nothing else, also with \`+=\`.

To add to a variable in each pass, use the statement form: \`parallel for x in xs { s += f(x) }\`. The body of the comprehension can declare and change its own locals in a \`do { … }\` block.`,

  'assignment-in-operand': `An assignment is a statement, not a value. In \`f(a := 2)\` and in \`x = (a := 2) + 1\` the assignment is an operand of another expression. Write the assignment as a statement of its own, then use the name: \`a := 2; f(a)\`. The compound assignment \`+=\` is an assignment too: write \`s += 1; f(s)\`, not \`f(s += 1)\`.

The condition of an \`if\` or a \`while\` and a guard are operands too: \`if flag := true { … }\` does not assign. Write \`==\` to compare, \`if flag == true { … }\`, or assign in a statement before the condition.`,

  'held-argument-writes-caller-local': `The argument of a call of a hold function changes a variable of the calling function: \`id(do { q = q + 1; q })\` in a function with the local \`q\`. The body of a hold function evaluates its argument where it reads the parameter, outside the calling function, so the change cannot reach the variable. The call is this error, also when the body does not read the parameter.

Write the change as a statement before the call, and give the variable: \`q = q + 1; id(q)\`. A variable that the hold function can see, of the top level or of the function where the hold function is defined, is not this error: the body of the hold function changes it. A store into a cell of an array or into a field of an object is not this error either: it changes the array or the object in place, which the calling function has too.`,

  'held-argument-reads-caller-local': `The argument of a call of a hold function reads a variable of the calling function in an operand that the call cannot replace with the value of the variable: \`id(Expand(p * (x + 1)^2))\` in a function with the parameter \`p\`. The operand of \`Expand\`, \`Simplify\`, \`Together\`, \`N\` and other operators that hold their operands is not evaluated before the call. The body of a hold function evaluates its argument outside the calling function, where the variable does not exist, so the result would keep the name \`p\`. The call is this error, also when the body does not read the parameter.

Evaluate the expression into a local first, and give the local: \`let e = Expand(p * (x + 1)^2); id(e)\`. Or give the variable as an argument of its own, and use it in the body of the hold function: with \`hold scaled(e, a) = Expand(a * e)\`, write \`scaled((x + 1)^2, p)\`. A variable that the hold function can see, of the top level or of the function where the hold function is defined, is not this error. A name that the argument binds itself (the parameter of a function literal, the index of a sum, a local of a \`do\` block) and a name in the operand of \`Hold\` are not this error either.`,

  'assignment-type-mismatch': `An assignment gives a variable a value outside its binding type, at the top level as in a block. The type is its explicit annotation (\`let n: integer = 0\`), or else the type of its first value, widened: a number gives \`number\`, a string gives \`string\`, a boolean gives \`boolean\`, and the elements of a list, a set or a tuple widen the same way. A dictionary, and a record whose values widen to one type, give a dictionary of that type, with any keys. So \`let s = 0\` then \`s = s + 0.5\` is valid, and \`let s = 0\` then \`s = "x"\` is this error. An unannotated function initializer gives the variable type \`function\`, rather than fixing the initializer’s full signature: another function value is allowed, but a nonfunction is not. Each function value keeps its own annotations and checks its arguments when called. Use another name for a value of another type, or redeclare the name in a later program to establish a new contract.`,

  'constant-assignment': `A value was assigned to a constant: a name bound by \`const\`, or a constant of the library such as \`Pi\`. In \`const c = 1\` followed by \`c = 2\`, the assignment is refused and \`c\` keeps the value \`1\`. The same holds for an assignment of a function literal (\`const k = (n) => n + 1\` then \`k = (s) => s\`) and for each name of a destructuring assignment (\`(a, c) := (3, 4)\` writes neither \`a\` nor \`c\`).

\`epsil check\` reports an assignment to a \`const\` of the same program (at any depth, and each name of a destructuring \`const\`) before anything runs, wherever the assignment is: at the top level, in a block, a loop body or a function body. The run does not report it a second time. A function defined before a \`const\` of the same block is included, because the \`const\` of a block is declared when the block starts: an assignment in the function writes the constant when the call comes after the \`const\`. The declarations of a program are prepared together, so a function defined before a top-level \`const\` resolves that binding too. Moving the function above the declaration does not make the constant writable. A constant write that is not reported statically is reported when the assignment runs, as a \`runtime-error\` with this code.

To change the value, declare the name with \`let\` instead of \`const\`. To hold a second value, choose another name, or declare a local that shadows the constant: \`let c = 2\` in a function body or a block makes a new binding, and an assignment to it is valid. An indexed assignment such as \`c[1] = 2\` of a constant that holds a list is the rebinding \`c = replaceAt(c, 1, 2)\`, so it is an assignment to \`c\` too, and gives this error. A constant that holds an array accepts \`c[1] = 2\`: the store writes a cell of the array, and the binding does not change.

A host that calls \`ce.assign()\` on a constant gets a thrown error with the same message, whose \`code\` property is \`constant-assignment\`.`,

  'read-only-import': `A name that the program imports was assigned. An \`import\` makes the name a read-only view of a definition of another program: a read gives the current value of the definition, and a call of an imported function runs in the scope where it was defined. So \`scale = 3\`, \`scale := 3\` and \`scale += 1\` are refused. A second declaration of the name (\`function scale(…)\`, \`const scale = 3\`) is the error \`import-conflict\`.

\`epsil check\` reports an assignment to an imported name before anything runs, at the assignment, wherever it is: at the top level, in a block, a loop body or a function body. A \`let\`, a parameter or a loop variable of the same name in a block or a function makes a new binding that shadows the import, and an assignment to it is valid.

To hold another value, declare another name. To change the value itself, change it in the program that exports it.`,

  'write-outside-run': `A program that runs contained wrote outside its own scope. A host such as a notebook check or an assistant tool runs a program in a scope of its own (\`executeEpsil()\` with the option \`containWrites\`): the program reads the names of the scopes around it, and may not change them. So, with \`x\` and the list \`L\` declared outside the run, \`x = 3\`, \`x += 1\`, \`L[1] = 9\` and \`Evaluate(Parse("x := 3"))\` are refused, also in a function of an outer scope that the program calls, and so is a call of a closure made outside the run that changes a local it keeps (a counter). A \`type\` or \`protocol\` statement is allowed: its type belongs to the scope of the run. A conformance is refused when it adds to a type or a protocol declared outside the run (\`type Pt is Q {…}\` where the run declares neither \`Pt\` nor \`Q\`), because the types outside the run would change. A store into a cell of an array or a field of an object that existed before the run (\`a[1] = 9\`, \`p.age = 43\`) is refused, because a name outside the run can hold it; the payload is then \`array\` or \`object\`.

A refused write changes nothing.

To hold a new value, declare a name of the run: \`let x = 3\` makes a new binding that shadows the outer \`x\`, and an assignment to it is valid. An array or an object that the run makes can be changed.`,

  'scope-not-declared': `A function changes a variable outside it or makes an assumption, and it does not declare the \`scope\` effect. A function that writes outside itself must say so: an assignment to a top-level \`let\`, to a parameter or to a local of an enclosing function, an \`assume\`, or a call of a function that does one of these, in its body. A new function is not defined, and each call of it is not evaluated; a function that had a definition keeps it.

A local function that the body only calls, and that changes only names that the body declares before it, does not write outside the body: \`function w() { let a = 1; function bump() { a = a + 1 }; bump(); a }\` needs no effect. When the body returns, stores or passes the local function, or calls it from another function literal, its writes count as writes outside the body. A call from a function literal that \`count\`, \`any\`, \`all\` or \`indexWhere\` applies is a call of the body: the result of these functions cannot keep the literal.

With \`let a = 1\`, \`function f(x) { a = 2; x }\` is this error. Declare the effect after the parameters: \`function f(x) scope { a = 2; x }\`. A function literal cannot declare effects, so a function assigned as \`g = (k) => { a = k }\` is written as a \`function\` statement: \`function g(k) scope { a = k }\`.

To keep the function pure, declare a local instead with \`let\`: \`function f(x) { let a = 2; x }\` writes a new local \`a\`, and the outer \`a\` keeps its value.`,

  'unresolved-import': `An \`import\` names a name that no host or source supplies. The program does not run: the imports of a program are resolved before any of its statements runs.

An \`import\` with no \`from\` (\`import gain\`) asks the host that runs the program, such as a notebook, for the name. A host with no names to give, such as the \`epsil\` command line, gives this error for every such import. With \`from "…"\`, the host or the loader finds the name in that source.

Check the spelling of the name, and that the program that defines it exports it (\`export const gain = 2\`). A host that runs Epsil passes the option \`resolveImport\` to \`executeEpsil()\` and \`checkEpsil()\`: it gives the scope that holds each name.`,

  'import-conflict': `A name of an \`import\` is declared a second time in the same program: by a second import of the same local name, or by a declaration at the top level of the program (a \`function\`, a \`let\`, a \`const\`, a \`type\` or a \`protocol\`). A \`function\` statement does not add a clause to an imported function. The program does not run. The error is reported at the second import or at the declaration.

Rename the import with \`as\`: \`import scale as scaleOf\`. A \`let\` in a block or a function body can shadow an imported name: it makes a new local.`,

  'unsupported-specifier': `The source of this \`import\` is not supported. The string after \`from\` goes to the host that runs the program, which decides what it names. A host that loads files (the command line, the VS Code extension) reads a path relative to the file that holds the \`import\`, which starts with \`./\` or \`../\` and ends with \`.epsil\`: \`from "./shapes.epsil" import area\`. A notebook or an application may read other strings. A host that loads no file refuses every string.`,

  'unsupported-import-all': `\`from "…" import all\` imports every exported name of a source, and the host that runs the program does not list the names of this source. A file module lists them; a source that the host supplies may not. Name each name that the program imports, \`from "./shapes.epsil" import area, perimeter\`.`,

  'missing-import-base': `A program imports a file by a path relative to its own file (\`from "./shapes.epsil" import area\`), and this program has no file: it was typed in the REPL, given with \`--eval\` or read from the standard input, and the host gave no folder to start from. Save the program in a file, or run it from the folder of the modules.`,

  'module-not-found': `The file that an \`import\` names does not exist, or the host cannot read it. The path is relative to the file that holds the \`import\`, and it ends with \`.epsil\`: \`from "./shapes.epsil" import area\` reads \`shapes.epsil\` in the same folder. Nothing runs.`,

  'import-cycle': `Two modules import each other, directly or through other modules: \`a.epsil\` imports \`b.epsil\`, which imports \`a.epsil\`. Each module runs before the modules that import it, so a cycle has no order. Nothing runs. Move the names that both modules need to a third module that imports neither.`,

  'import-not-exported': `An \`import\` names a name that the module does not export. A module exports a name with \`export\` (\`export const tau = 2 * pi\`, \`export area\`); every other name of the module is private to it. Nothing runs. Export the name in the module, or import a name that it exports. A qualified name \`shapes::tau\` of a namespace (\`import "./shapes.epsil" as shapes\`) reads only the names that the module exports too.`,

  'namespace-as-value': `\`import "./shapes.epsil" as shapes\` binds the namespace \`shapes\`: the program reads each name that the module exports as \`shapes::area\`, a type as \`shapes::Point\`. A namespace is not a value: \`shapes\` alone, \`shapes.area\`, and \`shapes\` as an argument are this error. Write \`shapes::area\`, or import the names: \`from "./shapes.epsil" import area\`.`,

  'module-mutable-state': `A module keeps a value that can change, or a function that is not written as a function literal at its top level. A module runs once, and the programs that import it share it, so such a value would be state that each of them can change for the others. The loader refuses a variable declared with \`let\` at the top level, and a constant whose value holds an array, an object, or a function value: a closure made by a call (\`const counter = makeCounter()\`), a function made in a block, a list of functions, a function literal bound by a pattern (\`const (f, g) = (…)\`), a lazy collection such as \`map(f, 1..5)\`, also a finite one. A function written as a literal (\`export const area = (r) => pi * r^2\`) and a \`function\` statement are allowed: they read only the constants of the module. Build a table as a list, \`export const squares = [k^2 for k in 1..10]\` or \`[...map(f, 1..10)]\`; export each function under its own name, \`export area, perimeter\`; export the function that makes a closure, \`export function makeCounter() { … }\`, and let each program call it. A \`do\` block may use its own \`let\` variables to compute a constant: \`export const total = do { let s = 0; for k in 1..100 { s = s + k }; s }\`.`,
  'module-failed': `A module that the program imports could not be loaded: it does not parse, or one of its statements gave an error when it ran. A module runs once, with no access to the console or to random numbers, and without changing any name outside the module. The message gives the first error, and its note the place in the module. Nothing in the program runs.`,

  'invalid-export': `An \`export\` names a name that the program cannot export. An export names a \`const\`, a function, a \`type\` or a \`protocol\` declared at the top level of the program (before or after the \`export\`), a member of such a protocol, or a name that the program imports (a re-export). A \`let\` variable is not exported: an importer reads the value of an export as the exporter has it, so the value must not change. The program does not run.

Declare the name with \`const\` (\`export const n = 1\`), or export a function that gives the value.

A conformance (\`type Square is Shape { … }\`) declares no name, and is not exported: it goes with its type and its protocol, and a program that imports them has it. Remove \`export\` before it.`,

  'duplicate-export': `Two exports of a program have the same public name: \`export a as size, b as size\`. An importer would not know which one it gets. The program does not run. Rename one of them with \`as\`.`,

  'misplaced-import': `An \`import\` statement is in a block, a function body or a string interpolation. Imports are declarations of a program: the names that it imports are visible in the whole program, and they are resolved before any statement runs. Write the \`import\` at the top level, before the other statements.`,

  'misplaced-export': `An \`export\` statement is in a block, a function body or a string interpolation. Exports are declarations of a program: only a name declared at the top level of the program can be exported. Write the \`export\` at the top level.`,

  'import-not-first': `An \`import\` statement comes after a statement that is not an import. The imports of a program come first (comments and pragmas excepted), so that a reader finds every name that the program takes from outside at its top. Move the \`import\` above the other statements.`,

  'import-all-without-from': `\`import all\` with no \`from\` would import every name that the host supplies. A program names each name that it takes from the host (\`import gain, samples\`), so that the host knows on which names the program depends: in a notebook, a cell that imported every name would depend on every other cell. \`all\` is valid only with a source, \`from "./shapes.epsil" import all\`.`,

  'invalid-import-specifier': `The source of a \`from "…" import\` statement is a string on one line, with no interpolation (\`"{…}"\`). The host or the loader reads it before the program runs, so it cannot depend on a value of the program.`,

  'empty-import-list': `An \`import\` statement names no name. Write the names after \`import\`, separated by commas: \`import a, b as c\`. In parentheses, the list can be on several lines: \`import (a, b,)\`.`,

  'empty-export-list': `An \`export\` statement names no name. Write the names after \`export\`, separated by commas (\`export a, b as c\`), or write \`export\` before a declaration: \`export const k = 5\`, \`export function f(x) { … }\`.`,

  'function-redefinition': `Two clauses of one function in a single program have the same dispatch domain, so the second would silently replace the first — \`f(x) = x\` followed by \`f(x) = 2 * x\`. Parameter NAMES are not part of a clause's identity: \`g(n) = n\` then \`g(m) = 2 * m\` collides all the same, so renaming a parameter never resolves this error.

Only replacement is refused. Clauses that dispatch on genuinely different domains accumulate — a different arity (\`k(x)\` and \`k(x, y)\`), different parameter types (\`h(x: integer)\` and \`h(x: string)\`), or a literal pattern (\`g(0) = 99\` alongside \`g(x) = x\`). That is what multi-clause definitions are for.

The boundary is the program (one file, one cell). Within it, a same-domain redefinition is a mistake with no possible intent. Interactively, re-running an edited definition as a SEPARATE program — a later notebook cell, the next REPL line — replaces the earlier one; that is the intended redefinition gesture, and is legal.

In a function body or a block, a function statement declares a local, a variable that holds one function: a second definition of the name in the same block, with any domain, is the error \`variable-redeclaration\`, as two \`let\` of one name are. \`epsil check\` reports it, and the block is invalid: in \`function g() { f(y) = 1; f(x) = 3; f(0) }\`, \`g\` is not defined. A definition in a nested block, or in a function body, of a name of an enclosing scope is not a redefinition: it makes a local function that shadows the outer one. A statement that runs more than once, such as a definition in a loop body, does not collide with itself.`,

  'type-redefinition': `A type name is declared twice in the same scope: twice in one program, or by a program and a later program that runs in the same scope. A sum type's variant names count as names its statement declares, so a variant colliding with another \`type\` statement reports this too. The first declaration stays, and the second declares nothing.

A name is declared once per scope, and a type is never replaced: a value or a type that uses the first definition keeps it. To declare the name again with another definition, run the declaration in a scope of its own, nested in this one (a notebook that runs each cell in a fresh scope does this): the new type shadows the first one in that scope. A host that runs a program in a fresh scope each time can run it again with no error. \`protocol\` declarations follow the same rule (see \`epsil doc protocol-redefinition\`).`,

  'protocol-redefinition': `A protocol name is declared twice in the same scope: twice in one program, or by a program and a later program that runs in the same scope. This is the protocol counterpart of \`epsil doc type-redefinition\`, with the same rule.

A protocol is never replaced: the first declaration stays, with its members and its conformances. To declare the name again, run the declaration in a scope of its own, nested in this one: the new protocol shadows the first one in that scope.`,

  'protocol-conformance-not-owned': `A conformance (\`type T is P\`) names a type and a protocol that the program does not declare, and neither of them is declared at the root. A program declares a conformance only for a type or a protocol that it declares itself, or that is declared at the root (the engine's global scope).

The conformance is stored with what its program owns: on the type when the program declares the type, on the protocol when it declares only the protocol. A type and a protocol that another program of a nested scope declared belong to that program, which alone can make the one conform to the other. Declare the conformance in the program that declares the type or the protocol, or declare the type (or the protocol) in this program.`,

  'declaration-outside-program': `A \`type\`, \`protocol\` or conformance declaration (\`DeclareType\`, \`DeclareSumType\`, \`DeclareProtocol\` or \`DeclareConformance\`) was evaluated outside a program. Only a statement of a program declares: the declaration registers nothing, and its value is this error.

This happens when the MathJSON declaration is boxed or evaluated on its own (\`ce.box(["DeclareType", "point", "'tuple<real, real>'"])\`), and when an operator's handler boxes one while a program runs: the declarations of a program are its own direct statements. Run the declaration in a program (\`executeEpsil(ce, "type point = tuple<real, real>")\` or \`["Program", ["DeclareType", …]]\`), or declare from the host with \`ce.declareType()\`, \`ce.declareProtocol()\` or \`ce.declareProtocolImplementation()\`.`,

  'type-declaration-not-top-level': `A \`type\` statement appears inside a block or a function body. A type belongs to the scope that its program runs in — its name, constructor and conformances are visible to the whole program and to the later programs of that scope, never scoped to a block — so a nested declaration would promise a locality it cannot deliver. Declare the type at the top level of the program.

\`protocol\` declarations follow the same rule (see \`epsil doc protocol-declaration-not-top-level\`).`,

  'protocol-function-not-a-field': `A protocol's \`function\` member was read with a dot, as if it were a field or a property.

A protocol declares two kinds of member, and they are used differently. A \`function\` member is CALLED, with the receiver as its first argument: \`span(b)\`, or with the dot and parentheses, \`b.span()\`. A \`readonly\` or \`readwrite\` member is a PROPERTY, read with a dot and no parentheses: \`b.area\`. So \`b.span\` — no parentheses — is a spelling mistake rather than a missing field — the name exists, on a protocol the value conforms to. The parentheses are what make the dot a call; \`b.span\` is never a function value bound to \`b\`.

The mirror mistake, calling a property (\`area(b)\`), is reported as \`protocol-property-not-callable\`.`,

  'unknown-field': `A field was read, with a dot (\`r.b\`) or with a key (\`r["b"]\`), and the value has no field of that name.

A record type lists every field of its values: \`record{a: integer, b: string}\` holds the values with the keys \`a\` and \`b\`, and no other key. So with \`r: record{a: integer}\`, \`r.b\` is refused before the program runs. A field that a value can leave out is declared optional, with a \`?\` after its type: with \`r: record{a: integer, b: string?}\`, \`r.b\` is a \`string\`, and it reads as \`Missing\` when the value has no key \`b\` (as \`NaN\` for a numeric field).

A value that can have any keys is a dictionary: declare it \`dictionary<V>\`, and read a key with \`d["b"]\`.

An object, or a value of a declared type, also has a fixed list of fields; the message names them.

A tuple has fields only when its elements have names, as in \`tuple<x: real, y: real>\`. A tuple whose elements have no names, such as \`p = (3, 4)\`, has no field: read an element by its position, \`p[1]\`.`,

  'dot-call-not-a-protocol-function': `A function that is not a protocol member was called with a dot, as in \`xs.Sort()\`.

The dot reaches the MEMBERS of a value: its fields, its protocol properties, and — with parentheses — its protocol functions. \`c.area()\` calls the protocol function \`area\` with \`c\` as its first argument, and is the same call as \`area(c)\`. A library function or a plain user function is not a member of anything, so it is not reached this way: write the call directly, \`Sort(xs)\`, or pipe the value into it, \`xs |> Sort\`. Pipelines are the spelling for chaining such functions: \`xs |> Sort |> Reverse\`.

The diagnostic has a fixit that rewrites the call. A call with no arguments becomes a pipe: \`xs.sort()\` becomes \`xs |> sort\`. A call with arguments becomes the direct call, with the receiver first: \`xs.take(2)\` becomes \`take(xs, 2)\`; when the receiver cannot be the first argument, it is piped, so \`xs.map(x => x + 1)\` becomes \`xs |> map(x => x + 1)\`. In a chain, the fixit of an inner call is the direct call: \`xs.sort().reverse()\` becomes \`sort(xs).reverse()\`, then \`sort(xs) |> reverse\`.

To make a function callable with the dot, declare it in a \`protocol\` and conform the type to that protocol.`,

  'protocol-declaration-not-top-level': `A \`protocol\` statement appears inside a block or a function body. Protocols, like types, belong to the scope that their program runs in, not to a block (see \`epsil doc type-declaration-not-top-level\`), so protocol declarations are legal only at the top level of a program.`,

  'protocol-scope-invalid': `A \`DeclareProtocol\` or a \`DeclareConformance\` expression is inside a block or a function body. A protocol and a conformance belong to the scope that their program runs in, so their declarations are statements of the top level of a program.

In Epsil source the same mistake is reported when the program is parsed: \`protocol-declaration-not-top-level\` for a protocol, and \`type-declaration-not-top-level\` for a conformance.`,

  'protocol-name-expected': `The name of a protocol is missing: after \`protocol\`, after \`extends\` or a comma in the list of parents, or after \`is\` or \`&\` in a conformance (\`type Circle is Shape & Named\`).

A declaration starts with its name, as in \`protocol Shape { function area(self: Self) -> number }\`. The parents follow \`extends\`, separated by commas: \`protocol Solid extends Shape, Named { … }\`.`,

  'protocol-member-keyword-missing': `A member of a protocol was written with no keyword, as in \`protocol Named { name: string }\`. Each member starts with the keyword that says how it is used.

- \`function area(self: Self) -> number\` is called: \`area(c)\` or \`c.area()\`.
- \`readonly name: string\` is a property that is read: \`p.name\`.
- \`readwrite name: string\` is a property that is read and assigned: \`p.name = "Ada"\`. Only an object type can conform to a protocol that has one.`,

  'protocol-member-signature-expected': `Something in the body of a protocol is not a member. A protocol lists what a type must provide, and not how: each member is \`function name(self: Self, …) -> type\`, \`readonly name: type\` or \`readwrite name: type\`, with no body.

The body of a function goes in the implementation, for each type that conforms: \`type Circle is Shape { function area(self) -> number { pi * self.r^2 } }\`. In such a block, the same error says that a member does not start with \`function\`, \`get\` or \`set\`: write \`function area(self) -> number { … }\`, not \`area(self) -> number { … }\`.`,

  'protocol-self-required': `The first parameter of a function member of a protocol does not have the type \`Self\`. A call chooses the implementation from the type of its first argument, so that parameter must be the value that conforms.

Write it first, as in \`function scale(self: Self, k: number) -> Self\`. In a program, this error is reported with the code \`invalid-protocol-declaration\`.`,

  'invalid-protocol-declaration': `A protocol declaration, or a conformance with its implementation, is not valid, and nothing is registered. The message says what is wrong: for example, a member that is declared twice, or a function member whose first parameter does not have the type \`Self\`.

A member name is declared once in a protocol, and a function member takes the value that conforms first: \`protocol Shape { function area(self: Self) -> number }\`.`,

  'protocol-unknown': `A protocol was named that is not declared: in a conformance (\`type Circle is Shpe\`), after \`extends\`, or in a qualified name (\`Shpe.area(c)\`). Check the spelling, and declare the protocol before the statement that uses it.

The name after \`extends\` must be a protocol, not a type, and a protocol cannot extend itself.`,

  'protocol-extends-cycle': `A protocol names itself after \`extends\`, in a scope where the same name is also a protocol of an outer scope. The declaration makes a new protocol, which cannot be its own parent.

Give the new protocol another name: \`protocol LocalShape extends Shape { … }\`.`,

  'protocol-member-inherited': `A protocol declares a member that one of the protocols it extends already declares. With \`protocol A { function f(self: Self) -> number }\`, the declaration \`protocol B extends A { function f(self: Self) -> number }\` is refused.

Remove the member: a type that conforms to \`B\` must provide \`f\` in any case, because \`B\` has every requirement of \`A\`. For a different function, choose another name.`,

  'protocol-extends-member-conflict': `A protocol extends two protocols that each declare a member of the same name. A name is declared by one protocol of a hierarchy, so that one implementation block can provide every member.

Rename the member in one of the two, or move it to a protocol that both extend: with \`protocol Named { readonly name: string }\`, \`protocol A extends Named { … }\` and \`protocol B extends Named { … }\`, a protocol can extend both \`A\` and \`B\`.`,

  'protocol-target-unknown': `A conformance (\`type Circle is Shape\`) names a type that is not declared. Check the spelling, and declare the type before the statement, or in it: \`type Circle = tuple<r: number> is Shape { … }\`.`,

  'protocol-conformance-target-invalid': `The type of a conformance is not one that can conform to a protocol. The message says why.

A union such as \`integer | string\` cannot conform: write one conformance for each of its types. A tuple, record or object type with no name cannot conform: give it a name first, as in \`type Pt = tuple<x: number, y: number> is Shape { … }\`.`,

  'protocol-conformance-overlap': `Two conformances to one protocol accept some of the same values, and neither one is more specific than the other, so a call on such a value would have no best implementation. The second conformance is refused.

A conformance written with a type variable is the only one of its generic type for that protocol: after \`type list<T> is Area where T: number { … }\`, the conformance \`type list<integer> is Area { … }\` is refused. Keep one of the two, and test the value in its body when it needs a special case.

Two types where one contains the other are not a conflict: with a conformance for \`number\` and one for \`integer\`, an integer uses the second one.`,

  'protocol-requires-object': `A type whose values cannot change was made to conform to a protocol that changes them: a protocol with a \`readwrite\` property, or with a function member that declares the \`state\` effect. Only an object type can conform to it.

Declare the type as an object, \`type Badge = object{id: string}\` in place of \`record{id: string}\`. When the protocol only reads the property, declare it \`readonly\`: then any type can conform.`,

  'protocol-implementation-pending': `A type is declared to conform to a protocol (\`type Circle is Shape\`), and the program does not give the implementation. The conformance is recorded, and a call of a member of the protocol on such a value is the error \`protocol-implementation-missing\`.

Give the functions in a block: \`type Circle is Shape { function area(self) -> number { pi * self.r^2 } }\`. It is a warning: the program still runs.`,

  'protocol-implementation-missing': `An implementation of a protocol, or one of its members, does not exist. There are two usual causes.

- A call, \`area("a")\`, found no implementation for the type of its first argument. The argument is of the wrong type, or its type must conform: \`type string is Shape { function area(self) -> number { length(self) } }\`. A type uses the implementation of a wider type: one for \`number\` also serves an \`integer\`. To test a value before the call, write \`x is Shape\`.
- An implementation block does not define every member that the protocol requires, those of the protocols it extends included. The message names the members to add, and nothing is registered.`,

  'protocol-implementation-duplicate': `A program implements one protocol twice for the same type. A type has one implementation of each protocol, and the second block is refused.

Keep one block, with every member in it. The members of a protocol cannot be divided between two blocks.`,

  'protocol-implementation-split': `One implementation block was given for several protocols, as in \`type Circle is Shape & Named { … }\`. A block implements one protocol.

Write one statement for each: \`type Circle is Shape { … }\`, then \`type Circle is Named { … }\`. The form \`type Circle is Shape & Named\` is valid without a block.`,

  'protocol-member-unknown': `A name was used that is not a member of the protocol, or not a member of that kind.

- In an implementation block, the function or the property is not one that the protocol requires. Check the spelling. A function that is not part of the protocol is declared outside the block. A \`function\` member is implemented with \`function name(…)\`, and a property with \`get name(…)\`.
- In a qualified name, the member is declared by a protocol that this one extends. Name the protocol that declares it: when \`B\` extends \`A\` and \`A\` declares \`f\`, write \`A.f(x)\`, not \`B.f(x)\`.`,

  'protocol-signature-mismatch': `The parameters or the result of a protocol function are not the ones that the protocol declares.

- In an implementation block, the message shows the signature that is expected, with \`Self\` replaced by the type that conforms. A parameter must accept every value that the protocol allows, and the result must be of the declared type or of a narrower one. The effects of the function must also be ones that the protocol allows.
- In a call, the number of arguments is not the number that the chosen protocol declares. The value before the dot counts as the first argument: \`c.scale(2)\` has two.`,

  'protocol-property-readonly-set': `A \`readonly\` property of a protocol was given a value, by an assignment (\`p.name = "Ada"\`) or by a \`set\` function in an implementation block.

When the property must be assigned, declare it \`readwrite\` in the protocol, and give a \`get\` and a \`set\` function in the block. Only an object type can conform to a protocol with a \`readwrite\` property. Otherwise, remove the assignment or the \`set\` function.`,

  'type-not-callable': `The name of a type was called as a function, and the type has no constructor. A \`record\` type declares none, because its fields have names and no order, and neither does a generic \`type alias\`, or a \`type alias\` of a tuple with named fields.

For a type declared with \`type\`, declare a constructor function after the type. Its body gives the record: after \`type R = record{v: list<integer>}\`, write \`function R(v: list<integer>) { {v: v} }\`. Then \`R([1, 2])\` and \`R({v: [1, 2]})\` both give a value of the type. Write the types of the parameters: a function with one parameter that also accepts the record itself is refused. When the only field has the type \`any\` or a type variable, give the parameter a narrower type (after \`type Box<T> = record{v: T}\`, \`function Box(v: number) { {v: v} }\`). An annotation does not help here, because \`type\` makes a distinct type: \`const p: R = {v: [1, 2]}\` is an \`incompatible-type\` error.

When a plain record must be accepted, declare the type with \`type alias R = record{v: list<integer>}\`. An alias is another name for the same type, so write it as an annotation, \`const p: R = {v: [1, 2]}\`, and not as a call. A generic alias takes its type arguments: \`const p: Pair<integer> = (1, 2)\`.

A plain tuple is not a value of an alias of a tuple with named fields. Declare that type with \`type\`: after \`type Point = tuple<x: number, y: number>\`, \`Point(1, 2)\` is a value of the type.`,

  'protocol-property-not-callable': `A property of a protocol was called as a function: \`name(p)\`. A \`readonly\` or \`readwrite\` member is read with a dot and no parentheses, \`p.name\`.

The opposite mistake, a \`function\` member read without parentheses, is reported as \`protocol-function-not-a-field\`.`,

  'protocol-conditional-member-effects': `A function in the conformance of a type with type parameters (\`type list<T> is Summable where T: number { … }\`) was written with an effect specifier, such as \`pure\`. The effects of such a function are found from its body.

Remove the specifier. The conformance of a type with no type parameters accepts specifiers on its functions.`,

  'protocol-call-ambiguous': `Two implementations of a protocol function apply to the first argument of a call, and neither one is more specific than the other.

The usual cause is a type that conforms to two protocols with a member of the same name. When \`integer\` conforms to \`Monoid\` and to \`Scalable\`, and both declare \`mul\`, the calls \`mul(3, 4)\` and \`k.mul(4)\` do not say which one is meant. Write the name of the protocol: \`Monoid.mul(3, 4)\`, or with the dot, \`k.(Monoid.mul)(4)\`.

The other cause is an empty list. When \`list<string>\` and \`list<integer>\` both conform to one protocol, \`[]\` is a value of both types, also in a variable declared \`list<string>\`. The name of the protocol does not help here: test for the empty list before the call.`,

  'protocol-property-ambiguous': `A property was read or assigned with a dot (\`x.tag\`), and the value conforms to two protocols that declare a property of that name.

Write the name of the protocol, in parentheses after the dot: \`x.(A.tag)\` reads the \`tag\` of the protocol \`A\`, and \`x.(A.tag) = "a"\` assigns it.`,

  'protocol-constraint-unsatisfied': `An argument of a generic function has a type that does not conform to the protocol that the function requires. With \`function smallest(a: T, b: T) -> T where T is Ordered\`, the call \`smallest(true, false)\` is refused when \`boolean\` does not conform to \`Ordered\`.

Pass a value of a type that conforms, or make the type conform: \`type boolean is Ordered { … }\`.`,

  'protocol-in-type-position': `The name of a protocol was used as a type, as in \`function f(x: Shape)\`. A protocol says what a type can do; it is not the type of a value.

Name the type with a variable, and require the protocol of it: \`function f(x: T) -> number where T is Shape { area(x) }\`.`,

  'runtime-error': `Runtime problems in Epsil are VALUES, not exceptions: a failing subexpression evaluates to an Error value, which propagates outward through the enclosing expressions. Nothing is thrown, and the rest of the program keeps running.

The diagnostic underlines the innermost location that the source can show. Its data holds the propagation path, innermost first ("in Characters argument 1, in Map argument 2"): where the error was born, then the calls it traveled through. The text does not show the path. When the type of a variable refuses the value of an assignment in a function body, the diagnostic underlines the assignment, and a note shows the code that ran it. When the value of the assignment is itself an error, the diagnostic is the one of that error, at the place where it would be with no assignment, such as the call of the function. A variable whose type refuses the error keeps its value: after \`let n = 0\`, an assignment \`n = ln(v)\` with \`v\` holding \`"a"\` gives the error of \`ln\`, and \`n\` stays 0.

Only the last statement's value is a program's result, so an error produced by an EARLIER statement would vanish silently; that is why it is reported as a diagnostic. The final statement's error simply is the program's value.

A program produces an error value of its own with \`RuntimeError("code")\` (or \`RuntimeError(ErrorCode("code", details))\`). Do not write \`Error("code")\` for that: a written \`Error\` is a STATIC diagnostic node and marks the expression around it as invalid, so a function whose body spells one is never defined.`,

  'capability-denied': `The program used a capability of the host — the quoted name, for example \`console\` for \`print\` and \`input\` — and the host that runs the program does not allow it. The call evaluates to this error value instead of reaching the host; nothing was printed or read.

Which capabilities a program may use is a decision of the embedding application, not of the program: an application that runs programs it does not trust denies the capabilities they must not reach. There is nothing to fix in the program except to remove the call, or to run the program in a host that allows the capability.

For the author of the host: capabilities are the handlers of \`ce.effects\`. A handler set to \`null\` is a denial; \`ce.withEffects({ console: null }, () => …)\` denies one for the duration of a callback.`,

  'depends-on-failed': `A statement reads a name whose value comes from an earlier statement that failed. The error of that statement is reported at the statement itself; the run reports the statements that read its result once each, with this code, and not with the \`runtime-error\` that the failure causes in them again.

The note points at the statement that set the name. Fix its error first: the statements that depend on it are then run with a value. A read through a function of the program counts too: when \`f\` reads \`a\`, the statement \`let b = f(1)\` reads \`a\`.

The last statement of a program is the exception: its error is the value of the program, and it gets no diagnostic.`,

  'static-type-error': `This problem was detected before anything ran, when the program was canonicalized — the same analysis \`epsil check\` performs.

A static diagnostic never suppresses evaluation: the program still runs exactly as written (errors are values — see \`epsil doc runtime-error\`). When the run finds the same error at the same place, it does not report it a second time.

The text of the diagnostic has no label: it says what is wrong, as in "Expected \`number\`, got \`string\`". The text of an error that only the run finds (\`epsil doc runtime-error\`) has none either: the code of the diagnostic tells the two apart.`,

  'unknown-unit': `A space after a number introduces a unit. Unit symbols are case-sensitive.

Write \`2 m\` for two metres. To multiply by the value of a variable, write \`2m\` or \`2 * m\`. Keep the operators inside a unit together. In \`36 km/h\` the divisor is hours, while in \`36 km / h\` it is the variable \`h\`.

A unit operand of \`quantity\`, \`unitConvert\`, \`isCompatibleUnit\` or \`unitDimension\` is not evaluated: a name in it is a unit, not a variable, and a call in it does not run. To compute the unit, write \`Evaluate(…)\`. With \`let q = 3 kN * 2 m\`, write \`isCompatibleUnit(Evaluate(quantityUnit(q)), "J")\`, not \`isCompatibleUnit(q, "J")\`. With \`let u = "J"\`, write \`unitDimension(Evaluate(u))\`.`,

  'ambiguous-unit': `The unit of a literal belongs to one number. Write \`1e3 m\` or \`quantity(10^3, "m")\` for a thousand metres.

A unit can have a product in the numerator and a single factor in the denominator. Write \`m/s^2\` for metres per second squared. For a fractional power, use a unit string such as \`quantity(2, "m^(1/2)")\`. To square the whole quantity, write \`(2 m)^2\`.`,

  'unknown-module': `A qualified name \`m::x\` names a module that does not exist. A module name is \`std\`, the standard library, or a namespace that the program imports. \`std::pi\` is the library constant \`Pi\`, and \`std::floor(2.5)\` calls the library function \`Floor\`, also where the program binds \`pi\` or \`floor\` to something else. After \`import "./shapes.epsil" as shapes\`, \`shapes::area\` is the export \`area\` of the file \`shapes.epsil\`.

A qualified name reads a name of a module, and \`.\` reads a field of a value: to read a field of a variable \`m\`, write \`m.x\`.`,

  'not-a-library-name': `A qualified name \`std::x\` names a definition of the standard library, and the library defines no \`x\`. Both spellings of a library name are valid after \`std::\`: \`std::pi\` and \`std::Pi\` are the constant \`Pi\`. A name of the program is never a library name, so \`std::\` cannot reach a variable or a function that the program defines.

The program still runs, and the qualified name evaluates to a \`not-a-library-name\` error value.`,

  'qualified-call-arguments-canonical': `A call of a library function was made with arguments that were already canonical, where the program binds the name of the function, and the library function holds or binds an argument: the index \`k\` of a sum, the branches of an \`If\`. The MathJSON \`["Apply", ["Module", "Sum"], "k", ["Limits", "k", 1, 3]]\` (the Epsil \`std::sum(k, k in 1..3)\`) is valid: the engine reads the arguments as written. A callee in another form that becomes the library function only when it is canonicalized, such as \`["Apply", ["Sequence", ["Module", "Sum"]], …]\`, gets the arguments after they were canonicalized in the scope of the call, where the index \`k\` is a variable of that scope. So the call is an error.

Write the callee as \`["Module", name]\`, in parentheses (\`["Delimiter", ["Module", name]]\`) or not. A library function whose arguments are all values (\`Floor\`, \`Equal\`, \`List\`) accepts canonical arguments, and is called with any form of the callee.`,

  'unknown-protocol': `A conformance test named a protocol that does not exist: \`Conforms(x, "Hashble")\` where no \`protocol Hashble\` was ever declared. A name that does not exist is a mistake to surface, so it is an error — never a quiet \`False\`, which would make a typo indistinguishable from a genuine non-conformance.

This error comes from the \`Conforms\` operator, whose protocol names ride as strings and so are only checkable when it runs. The \`is\` spelling of the same test (\`x is Hashable\`) resolves the name when the program is parsed, so a typo there is reported earlier, as a parse-time diagnostic, and never reaches this error.`,

  'polytype-comparison-unsupported': `A type comparison was given a QUANTIFIED type — a generic signature with a \`where\` clause, such as the type of a built-in like \`Sort\` — and comparing those is not supported: \`Subtype\`, the dynamic test (\`x is T\`, \`MatchesType\`), and \`Conforms\` all reject a quantified operand rather than guess.

Deciding whether one generic signature is a subtype of another engages existential matching — "is there an instantiation that works" — which is a different, harder question than the ground-type compatibility these operators answer. A quantified type is still a legal VALUE (\`Type(Sort)\` observes one, prints it, and round-trips through \`TypeFrom\`/\`StringFrom\`); only comparing it is rejected.

To ask about a SPECIFIC use of a generic, compare the instantiated ground type instead — the type of an actual call's argument or result.`,
};

/**
 * The explanation for a diagnostic code, or `undefined`. Case-insensitive:
 * codes are typed by hand from a rendered diagnostic.
 */
export function explainErrorCode(code: string): string | undefined {
  const key = code.toLowerCase();
  // Any word can be looked up, also a member of a plain object
  // (`constructor`), which is not a code.
  return Object.hasOwn(ERROR_EXPLANATIONS, key)
    ? ERROR_EXPLANATIONS[key]
    : undefined;
}

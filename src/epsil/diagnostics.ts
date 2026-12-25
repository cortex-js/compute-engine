/**
 * Diagnostic codes shared by the Epsil lexer, parser, and presentation layer.
 */

export type DiagnosticCode =
  | 'asymmetric-operator-whitespace' // %0 = operator
  | 'reserved-word' // %0 = word
  | 'loop-in-expression' // %0 = `for` or `while` — a loop, which is a statement, in expression position (`timing(for k in ks { … })`). Carries a fixit that wraps the loop in `do { … }`
  | 'binary-number-expected'
  | 'closing-bracket-expected' // %0 = bracket
  | 'legacy-interpolation'
  | 'decimal-number-expected'
  | 'dictionary-key-value-expected'
  | 'dictionary-entry-expected'
  | 'legacy-dictionary-arrow'
  | 'computed-key-expression-expected'
  | 'dictionary-body-parentheses' // braces after an arrow open a block; wrap a returned dictionary in parentheses
  | 'brace-set-literal' // %0 = the spelling that replaces the opening brace (`set(`, `setFrom([`, or `do {` for a brace that holds one `name = value`, the block of another language) — a set written with braces (`{1, 2}`, `{x for x in xs}`, the pattern `{a, b}`): braces make a dictionary. Carries a fixit and is recovered as the set
  | 'duplicate-dictionary-key' // %0 = key
  | 'eof-expected' // %0 = unexpected symbol
  | 'empty-verbatim-symbol'
  | 'end-of-comment-expected'
  | 'exponent-expected'
  | 'expression-expected'
  | 'expression-nesting-limit' // %0 = maximum supported recursive expression nesting
  | 'hexadecimal-number-expected'
  | 'invalid-symbol-name' // %0 = symbol name
  | 'type-annotation-error' // %0 = message from the type subparser
  | 'type-variables-unsupported' // %0 = type name — a parameterized NOMINAL type (`type name<…> = …`); only the `type alias name<…>` form takes a clause
  | 'empty-type-parameter-clause' // %0 = function name — `function f<>(…)`: the clause slot is present but declares nothing
  | 'duplicate-type-parameter' // %0 = variable name — the same name twice in one `function f<T, T>(…)` clause
  | 'duplicate-type-parameter-clause' // %0 = function name — BOTH binder spellings on one definition (`function f<T>(x: T) -> T where T`); `<T>` and `where T` are the same binding site
  | 'generic-clause-unsupported' // %0 = function name — a generic (`function f<T>(…)`) definition cannot take part in a multi-clause set
  | 'hold-literal-parameter' // %0 = function name — a `hold` definition, or a definition with a `hold` parameter, with a literal parameter (`hold f(0) = …`, `f(hold e, 0) = …`); a literal parameter selects a clause by the argument's VALUE, and a hold function is single-clause
  | 'bind-requires-hold' // %0 = function name — a `bind`-marked (bound-variable) parameter on a definition without the `hold` prefix and without a `hold` parameter; a bound variable can only be received unevaluated
  | 'unexpected-definition-attribute' // %0 = the word — an algebraic word (`commutative`, `associative`, `idempotent`, `involution`) where it has no meaning: on a `hold` definition or a definition with a `hold` parameter (its calls are neither reordered nor flattened) or on a protocol member (a requirement, not an operator); `bind` or `hold` on a parameter of a protocol member
  | 'duplicate-definition-attribute' // %0 = the word — the same algebraic word twice in one specifier slot
  | 'type-declaration-not-top-level' // %0 = type name — a `type` statement inside a block or function body; a type belongs to the scope of its program, not to a block, so declarations are legal only at the top level of a program
  | 'type-redefinition' // %0 = type name — a second declaration of a type name in ONE scope, by the same program or by a later program of that scope (a sum's variant names count as its statement's own). A name is declared once per scope; a program in a nested scope shadows it instead. The static pass reports the case within one program; the statement route reports both. See `docs/TYPE-SYSTEM.md`, "Declarations and their scope"
  | 'object-type-not-inline' // an `object{…}` layout written anywhere other than as the definition of a NOMINAL named type (`let x: object{id: string}`, nested inside a declaration body, or as a `type alias` body). Object types are nominal: only a named declaration mints the constructor and carries the conformances, so an inline layout would name a type nothing can construct. See `docs/TYPE_SYSTEM_ROADMAP.md` Appendix B, "Declaring an object type"
  | 'protocol-redefinition' // %0 = protocol name — the protocol counterpart of `type-redefinition`; same rule, once per scope
  | 'function-redefinition' // %0 = function name — two clauses in ONE program share a parameter list, so the second silently replaces the first (user ruling 2026-08-14). Only REPLACEMENT is refused: clauses at distinct parameter lists still accumulate, which is what multi-clause functions are for. The boundary is the program, not the scope as for the two above — a re-run cell still replaces last-wins. Reported by BOTH tiers, like the two above: the static pass collects each clause's parameter domain from the canonicalized literal (`epsil check` reports it before anything runs), the statement route by the batch stamp. See `docs/TYPE-SYSTEM.md`
  | 'absence-marker-binding' // %0 = name — a binding (`let`, `const`, assignment, parameter, loop variable, match pattern, function name) of `Nothing` or `Missing`. The engine recognizes these absence markers by their name, so they cannot be rebound (user decision 2026-09-27). Reported by the static pass at every binding site, and by the `Declare`/`Assign`/`DefineFunction` handlers at run time
  | 'module-binding' // %0 = name — a binding (`let`, `const`, assignment, parameter, loop variable, match pattern, function name) of `Module`. `Module` is the operator of every qualified name (`std::pi` is `["Module", "Pi"]`), so a binding of it would change what every qualified name reads, and it cannot be rebound. Reported by the static pass at every binding site, and by the `Declare`/`Assign`/`DefineFunction` handlers at run time
  | 'variable-redeclaration' // %0 = name — a `let`/`const` of a name the SAME scope already declares: an earlier `let`/`const` of the block or program, a parameter of the enclosing function, or an index of the enclosing loop (user ruling 2026-09-05). Assign (`x = …`) to update a binding, or choose another name; a `let` in a NESTED block shadows an outer name legally. Reported by the static pass at the top level and by `canonicalBlock` inside a block; across programs (a re-run cell) a top-level `let` re-declares legally
  | 'protocol-declaration-not-top-level' // %0 = protocol name — a `protocol` statement inside a block or function body; a protocol belongs to the scope of its program, not to a block, so declarations are legal only at the top level of a program
  | 'protocol-name-expected' // a `protocol` statement whose head is not followed by a name
  | 'protocol-member-keyword-missing' // %0 = member name — a bare `value: string` protocol member; every member starts with `function`, `readonly` or `readwrite`
  | 'protocol-member-signature-expected' // %0 = protocol name — a protocol member that is neither `function IDENT(…) -> type` nor `readonly`/`readwrite` IDENT: type`
  | 'protocol-implementation-pending' // (warning) %0 = conformance target, %1 = protocol name — a conformance still without an implementation at the end of a `ce.parse()` batch
  | 'protocol-in-type-position' // %0 = protocol name — a PROTOCOL used where a type is expected (`function f(x: Comparable)`); protocols are not types (ruling P8), so the annotation must be a constrained variable instead
  | 'misplaced-import' // an `import` statement that is not a direct statement of a program (inside a block, a function body or an interpolation); imports are declarations of the program
  | 'misplaced-export' // an `export` statement that is not a direct statement of a program; exports are declarations of the program
  | 'import-not-first' // an `import` statement after a statement that is not an import (comments and pragmas excepted): the imports of a program come first
  | 'import-all-without-from' // `import all` with no `from "…"`: an import of the names that the host supplies names each name
  | 'invalid-import-specifier' // %0 = `multiline` or `interpolated` — the specifier of `from "…" import` is a single-line string with no `{…}` interpolation
  | 'empty-import-list' // an `import` statement that names nothing (`import`, `import ()`)
  | 'empty-export-list' // an `export` statement that names nothing
  | 'invalid-export' // %0 = `conformance` — `export` before a conformance (`type T is P { … }`), which declares no name: it goes with its type
  | 'unsupported-specifier' // %0 = specifier — the host of the file modules does not accept this specifier: a file is `./name.epsil` or `../name.epsil` (`modules.ts`)
  | 'missing-import-base' // %0 = specifier — a relative specifier in a program that has no location, and the host gave none (`modules.ts`)
  | 'module-not-found' // %0 = specifier or identity — the host has no source for the module (`modules.ts`)
  | 'import-cycle' // %0 = the cycle, the identities joined with ` → ` — modules that import each other, directly or not (`modules.ts`)
  | 'import-not-exported' // %0 = name, %1 = specifier, or the namespace of a qualified name `g::name` — the module does not export the name: it is private, or absent (`modules.ts`, and the canonical handler of `Module`)
  | 'namespace-as-value' // %0 = the namespace — `g` of `import "./g.epsil" as g` used as a value: alone, before `.`, or as an argument. Its members are read as `g::name`
  | 'module-mutable-state' // %0 = names, %1 = identity of the module — a top-level binding of a module that can change: a `let` (rule M1), or a value that holds an array, an object, a lazy collection that calls a function, or a function value not written as a function literal at the top level (rule M5); a module keeps only constants and functions (`modules.ts`)
  | 'module-failed' // %0 = identity of the module, %1 = the text of its first error — the module did not parse, or a statement of its run gave an error (`modules.ts`)
  | 'host-pragma-disabled' // %0 = pragma name (host-state pragmas gated off)
  | 'error-directive' // %0 = message from a `#error` pragma
  | 'format-directive-ignored' // %0 = the comment — a `// epsil-format:` comment that `formatEpsil` did not apply: its value is not `off` or `on`, or it is not on a line of its own between statements
  | 'format-failed' // %0 = what differs — `formatEpsil` produced a text that does not parse to the same program or does not keep the same comments (a defect of the formatter); the source is left as it is
  | 'runtime-error' // %0 = error description (non-final statement evaluated to an error value), %1 = breadcrumb frame chain ('' when the error was raised in place, e.g. "in Ln argument 1, in Add argument 2"), %2 = engine error code (keys `epsil doc <code>` extended docs), %3 (only when the range of the diagnostic is the site of the error) = the description without "at `site`": the text of the diagnostic is %3 when present, %0 otherwise
  | 'depends-on-failed' // %0 = the name, %1 = the function of the program through which the statement reads it ('' when it reads the name itself), %2 = the breadcrumb frame chain of the error in the statement, as in `runtime-error` (not rendered) — a top-level statement whose value holds an error reads a name that an earlier top-level statement that failed wrote last; reported once, in place of the `runtime-error` that the failure causes in the statement (not for the last statement, whose error is the value of the program)
  | 'static-type-error' // %0 = error description, %1 = offending statement in Epsil form, which the text of the diagnostic does not show, %2 = engine error code, %3 (only when the range of the diagnostic is the site of the error) = the description without "at `site`": the text of the diagnostic is %3 when present, %0 otherwise (a type error the engine detects at canonicalization time, before anything runs)
  | 'evaluation-canceled' // %0 = machine-readable CancellationCause, %1 = description of the error value, as for `runtime-error` (non-final statement hit a cap breach: timeout/iteration/recursion)
  | 'unknown-function' // %0 = called name, %1 = suggested known operator ("did you mean")
  | 'ambiguous-unit' // %0 = exponent, power or absent for a compound denominator
  | 'unknown-unit' // %0 = an unrecognized factor in a quantity literal
  | 'unknown-module' // %0 = the name before `::` — a qualified name `m::x` whose module is neither `std` (`std::pi` names the library constant `Pi`) nor a namespace of the program (`import "./m.epsil" as m`). Reported by the parser
  | 'not-a-library-name' // %0 = the name after `std::` — a qualified name `std::x` where `x` is not a name of the library, in either spelling (`std::pi` and `std::Pi` are valid). Reported by the static pass, which reads the library of the engine
  | 'print-not-available' // %0 = called name — an unresolved print-like alias (`puts`, `echo`, ...); the function that exists is `print`
  | 'type-not-callable' // %0 = type name, %1 = `distinct` (declared with `type`), `alias`, `generic-alias` or `named-tuple-alias` — the name of a type with no constructor used as a function. A distinct type needs a constructor function (`function %0(…) { {…} }`); an alias is written as an annotation (`const p: %0 = …`, with type arguments when it is generic); an alias of a tuple with named fields accepts no tuple value, and is declared with `type` instead
  | 'protocol-property-not-callable' // %0 = member name, %1 = protocol name — a protocol PROPERTY (`readonly`/`readwrite`) member called as a function (`area(c)`). The two member kinds have different spellings: a `function` member is called (`span(b)`), a property is read with a dot (`b.area`). Only properties reach this — a function member in call position is exactly right
  | 'chained-assignment' // `a = b = 5` or `a := b := 5` — an assignment is a statement, not a value, so assignments do not chain. In `a = b = 5` the inner `=` compares. Write two statements, `b := 5; a := b`, or `a := (b == 5)` if the comparison was meant
  | 'assignment-to-library-function' // %0 = function name — `Sin(x) := 5` or `Sin(x) = 5`: a definition in math style whose name is a function of a library; at the top level it would replace that function for every later computation on the engine, and it is refused in a block too. The statement `function Sin(x) { … }` defines a function of that name on purpose, and a math-style definition after it is accepted: in its block it adds to that function, and in a block inside it it defines a local function
  | 'selection-write'
  | 'assignment-to-list-element' // `d["a"][1] = 1` — an assignment to an element with a string key among several positions. The assignment `xs[i] = v` is `xs = replaceAt(xs, i, v)`, and `d["k"] = v` is `d = replaceAt(d, "k", v)`, which writes the entry of a key in one dictionary only
  | 'add-to-target' // `p.x += 1`, `f(x) += 1`, `xs["a"] += 1` — the target of `+=` is not a variable or an element at integer positions (`s += e`, `L[i] += e`, `p.pixels[i] += e`)
  | 'parallel-clause-not-first' // `[e for x in xs, parallel for y in ys]` — only the FIRST clause of a comprehension can be `parallel`; the other clauses run in order inside each pass
  | 'parallel-outer-write' // %0 = variable name — the body of a `parallel for` loop changes a variable declared outside the loop other than with `+=` (`L[c] = v`, `s = s + 1`, `L = replaceAt(…)`)
  | 'parallel-accumulator-read' // %0 = variable name — the body of a `parallel for` loop reads by name a variable that it changes with `+=` (an accumulator): `L[c] += L[d]`, `if s > 3 { … }`. A read by another route (a called function, `parse("s")`) is not reported, and gives an unspecified value
  | 'parallel-effect' // %0 = the effect labels of the body — the body of a parallel loop or comprehension has an effect other than `random` (`console`, `state`, …), or effects that cannot be inferred (`any`)
  | 'parallel-exit' // %0 = `break`, `continue` or `return` — the statement leaves the parallel loop; an inner loop of the body can use `break` and `continue`
  | 'parallel-comprehension-write' // %0 = variable name — the body of a parallel comprehension changes a variable declared outside it (also with `+=`)
  | 'destructuring-bare-equal' // `(a, b) = (b, a)` — a parenthesized left side is not a binding target, so this COMPARES two tuples and discards the result. Write `(a, b) := (b, a)` to destructure, or `==` if the comparison was meant
  | 'control-outside-loop' // %0 = `break`, `continue`, `Break()` or `Continue()` — used outside a `while`/`for` body. The context resets at every function/lambda boundary, so a `break` inside a lambda defined in a loop is also outside
  | 'undecided-predicate' // (warning) %0 = `filter`, `count`, `countIf` or `Comprehension` (the `if` of a comprehension), %1 = the first element whose test is undecided, %2 = the value of the test for it (`z^2 + y != 0`), %3 = the number of the other such elements in the statement — the predicate gave a boolean that is neither true nor false (a relation with a name that has no value). `filter` does not keep such an element when its result is listed, a comprehension does not keep it, and the count stays unevaluated. Write `isTrue(…)` around the test to decide it. Reported at the top-level statement, once for each operator, when the statement runs
  | 'undecided-condition' // (warning) %0 = the called name, %1 = the Epsil spelling of a close library name, or '' — the condition of an `if` or a `while`, the guard of a `match` case or the predicate of a `Rule` written as a function literal (or an operand of `&&`, `||` or `!` in it) calls a name that has no definition in the library, the host or the program: the call stays as written, so when it is read the condition is neither true nor false and stays unevaluated. Static tier
  | 'pattern-shadows-constant' // %0 = unused capture that shadows a constant
  | 'parameter-shadows-constant' // %0 = name — a function parameter named after a multi-character engine constant (`f(Pi) = …`): the body's `Pi` is the argument, not π
  | 'zero-index' // literal index 0 — indexing is 1-based
  | 'floor-division-comment' // `//` after code on the same line looks like floor division; it starts a comment
  | 'latex-parsing-unavailable' // no LaTeX parser was injected for a `$…$` island
  | 'conditional-else-expected' // a conditional expression (`a if c else b`) is missing its `else` branch
  | 'conditional-if-line-start' // an `if` starting a line always begins an if-STATEMENT; a conditional tail (`a if c else b`) must keep `if` on the same line as `a`
  | 'match-case-arrow-expected' // a `match` case is missing its `=>` arrow
  | 'match-case-separator' // match cases are separated by a newline or `;`, not a comma
  | 'match-alternative-binding' // a named binding appears inside an or-alternative
  | 'match-multiple-rest' // more than one `...rest` in a single list/tuple pattern
  | 'match-irrefutable-case' // %0 = binding name — a non-final case that matches anything
  | 'match-not-exhaustive' // (warning) %0 = the subject's declared type, %1 = the uncovered alternatives spelled as patterns (`red(), yellow()`) — a `match` on a closed type (a sugar-declared sum, or `boolean`) with no case for some inhabitant, so that subject evaluates to the `match-no-case` error value. Static tier only: the subject must be a name with a declared annotation in scope
  | 'equation-not-assignment' // (warning) %0 = the equation as written — the whole body of a `match` case, a conditional branch or a function is `name = value`, where `name` is a declared variable that is not a constant, or an element or a field of such a variable (`a[1] = value`, `p.x = value`), and nothing reads the value of the body. In expression position `=` compares, so the variable keeps its value. Static tier only. Write `do { name = value }` to assign (a function that writes a variable outside itself also declares the `scope` effect), or `==` if the comparison was meant
  | 'same-of-variable' // (warning) %0 = valued name, %1 = spelling of IsSame. The comparison sees the name as written.
  | 'pipe-into-variable' // (warning) %0 = the callee as written (`solve`), %1 = its arguments as written (`x`) — a pipe stage that calls a library operator with only its optional variable (`eq |> solve(x)`). The call is complete, so the pipe does not add the piped value to it, and `x` is the expression. Static tier only. Write `eq |> solve(_, x)`
  | 'invalid-pipe-unit' // a pipe stage written as an interpolated string (`q |> "{u}"`): a string literal stage is a unit, an interpolation is a string, never a function. Static tier only
  | 'function-named-unit' // (warning) %0 = the name as written (`min`) — a pipe of a value of type `quantity` into a name that is a unit and the name of a library function (`q |> min`, `q |> second`). The pipe calls the function; `q |> "min"` converts. Not reported for `N`, whose call on a quantity (`q |> N`, the numeric approximation) is meant. Static tier only
  | 'unused-variable' // (warning) %0 = name — a `let` or `const` of a block or of a function body whose name nothing reads. Not for a binding at the top level of a program, nor for a name that starts with `_`. Static tier only
  | 'overwritten-before-read' // (warning) %0 = name — a value given to a local variable (by its `let` or by an assignment statement) that the next statement of the same block that uses the name replaces with an assignment, before anything reads it. Static tier only
  | 'add-of-strings' // `"a" + "b"`, or `s += "b"` on a string — a sum whose operands are all strings: `+` adds numbers and does not concatenate; write `join("a", "b")`. Replaces the `incompatible-type` message of the sum, and keeps its `code`. Static tier only
  | 'nominal-tuple-comparison' // (warning) %0 = nominal type name, %1 = comparison result for values
  | 'list-changed-in-place' // %0 = the receiver as written, %1 = `push` or `append`, %2 = the element as written — `xs.push(e)` or `xs.append(e)` on a list: a list does not change in place; write `xs = append(xs, e)`. Static tier only
  | 'add-to-one-element-list' // (warning; an error when the list has no element type) %0 = the target as written, %1 = the element as written — `xs += [e]` on a list adds `e` to each element of `xs`, as `+` does on lists; to append, write `xs = append(xs, e)`. Static tier only
  | 'if-let-equal-expected' // an `if let` head is missing the `=` between its pattern and its subject
  | 'if-let-irrefutable' // (warning) %0 = binding name — an `if let` pattern that matches anything (a bare binding or `_`, no type guard), so the statement cannot fail and an `else` would never run; a plain `let` binds unconditionally
  | 'while-let-equal-expected' // a `while let` head is missing the `=` between its pattern and its subject
  | 'while-let-irrefutable' // (warning) %0 = binding name — a `while let` pattern that matches anything (a bare binding or `_`, no type guard), so the loop can only end on a `break` in its body; `while true` with a `let` in the body says so plainly
  | 'type-pattern-unsupported' // %0 = annotation text — a typed pattern's annotation is not a simple named type (it never resolves, so the case can never match)
  | 'range-pattern-bounds' // a range pattern bound is not a numeric literal
  | 'range-pattern-step' // a stepped / non-binary range in pattern position
  | 'range-pattern-empty' // %0 = lo, %1 = hi — an empty range pattern (lo > hi)
  | 'infinite-span'
  | 'span-in-expression'
  | 'invalid-span'
  | 'range-empty' // (warning) %0 = lo, %1 = hi — `lo..hi` with literal bounds and lo > hi has no element
  | 'invalid-escape-sequence' // %0 = escape sequence char
  | 'invalid-unicode-codepoint-string' // %0 = the escape as written
  | 'invalid-unicode-codepoint-value' // %0 = codepoint
  | 'literal-expected' // %0 = literal
  | 'multiline-string-expected'
  | 'multiline-whitespace-expected'
  | 'opening-bracket-expected' // %0 = bracket
  | 'primary-expected'
  | 'string-literal-opening-delimiter-expected'
  | 'string-literal-closing-delimiter-expected' // %0 = the closing delimiter (`"`, `"##`, `"""`, `$`)
  | 'unmatched-pipe-rule' // %0 = name absent from the literal target
  | 'mapsto-arrow-expected' // `->` (KeyValuePair) whose left side is shaped like a parameter list — `(x: number) -> x^2`, `(x, y) -> x + y`, `= x -> x + 1` — a function written with the wrong arrow; recovered as the intended `=>`. Also reported by the static checker, without recovery, for a rule passed at a function parameter of a call (`map(x -> x^2, xs)`); that form carries the callee and the 1-based argument position as arguments
  | 'mapsto-arrow-legacy' // the retired `|->` spelling of the mapsto arrow — `x |-> x + 1`; carries a fixit replacing it by `=>` and is recovered AS the arrow, so the rest of the program parses normally
  | 'parameter-name-mismatch' // %0 = lambda parameter name, %1 = name in the type annotation — a typed declaration's annotation and its lambda initializer name the same positional parameter differently
  | 'pattern-binding-expected' // a leaf of a destructuring pattern (`((p, q)) => …`, `for (p, q) in xs`, `let (p, q) = v`) that is neither a name, `_`, nor a nested pattern — a pattern in BINDING position matches by shape alone, so it has no place for a literal to match against
  | 'pattern-too-short' // a destructuring pattern of a declaration or a `for` loop with fewer than two elements — `let (a) = v`, `for () in xs`; parentheses around one name do not make a pattern
  | 'pattern-element-annotation' // a per-element type annotation inside a destructuring pattern — `((p: integer, q)) => …`; a pattern position binds a name and states no type
  | 'default-value-invalid' // %0 = the reason — a parameter default (`k = …`) that is not a number, a string, a boolean, a symbol, `[]` or `{}`; or that names a parameter of the same list, or is `Nothing` or `Missing`; or a default on a `bind` parameter, in a clause of a multi-clause function, or in a parameter list with a rest parameter
  | 'symbol-expected'
  | 'unbalanced-verbatim-symbol' // %0 = symbol name
  | 'other-language-syntax' // %0 = the construct of another language: `return`, `++`, `--`, `elif`, `#`, `def`, `function` (a function literal `function(x) { … }`) or `c-for` (`for (init; test; step)`). Each has a sentence that gives the Epsil spelling; a fixit when the rewrite is local and safe
  | 'unexpected-symbol'; // %0 symbol, %1 = trace

export type DiagnosticMessage = DiagnosticCode | [DiagnosticCode, ...any];

/**
 * The parser will attempt to continue parsing even when an error is
 * encountered.
 *
 * However, in the rare cases where parsing cannot proceed, this
 * error will be thrown.
 *
 * This would happen if a `#error` directive is encountered.
 */
export class FatalParsingError extends Error {
  constructor(msg: string) {
    super();
    this.message = msg;
  }
}

/**
 * A replacement of the source range `[start, end)` with `value`.
 *
 * `caret`, when present, is a range `[caretStart, caretEnd]` (both ends
 * included) where an editor inserts `value` at the caret in place of the
 * range, when the caret is in it as the fixit is applied. The fixit of an
 * unclosed single-line string has one: it covers the text of the string
 * after its opening delimiter and after its last `{…}` hole, so a user who
 * typed `"Buzz` and stopped closes the string where they stopped. A host
 * without a caret ignores it.
 */
export type Fixit = [
  start: number,
  end: number,
  value: string,
  caret?: [caretStart: number, caretEnd: number],
];

/**
 * A supplementary explanation attached to a diagnostic: the context that
 * makes the primary message actionable — the signature of the function whose
 * call failed, the place that function was defined.
 *
 * A note carrying a `range` points at a *second* place in the source, and a
 * renderer that shows source excerpts is expected to show that place too
 * (the CLI renders a sub-block with its own `-->` location line); a note
 * without one is a plain sentence appended under the primary excerpt.
 *
 * Notes are advisory: dropping them loses explanation, never meaning, so a
 * host is free to render only `message`.
 */
export type DiagnosticNote = {
  message: string;
  range?: [start: number, end: number];
};

export type ParsingDiagnostic = {
  // A `warning` is a diagnostic that indicate something that does not
  // prevent the code from being compiled. It could be a linting issue for
  // example.
  // An `error` is something that will prevent the code from being parsed.
  severity: 'warning' | 'error';
  message: DiagnosticMessage;
  /**
   * The engine error code of a `static-type-error` diagnostic, for example
   * `assignment-to-undeclared-variable` or `read-before-declaration`: a host
   * reads it to tell one static error from another without reading the
   * message. It is the same as the element `message[3]`. A diagnostic that
   * replaces the message of a static type error keeps it: `add-of-strings`,
   * and `list-changed-in-place` for a call of `append`. The other
   * diagnostics do not have it: their code is the first element of
   * `message`.
   */
  code?: string;
  /**
   * The operands of the engine error that follow its code, as text, for a
   * diagnostic that has a `code`: the name of the variable for
   * `variable-redeclaration` (`['a1']` for `let a1 = 1; let (a1, c1) = (3,
   * 4)`), `read-before-declaration`, `assignment-to-undeclared-variable`,
   * `constant-assignment` and `read-only-import`, the expected and the actual
   * type for `incompatible-type` (a type of a name that names two types in
   * the message is written with its module, `Point (/b.epsil)`, and does not
   * parse as a type). A host reads them to write its own message
   * without reading the source at `range` or the description in the message. A
   * diagnostic whose engine error has no operand after its code does not have
   * the field, nor do `invalid-clause-definition`,
   * `generic-clause-unsupported` and `add-of-strings` (a sum of strings stands
   * for several engine errors).
   */
  args?: string[];
  range: [start: number, end: number, position?: number];
  // "Fixits" is a suggestion in the form of a series of operations
  // to modify the source in a way that could address the warning or error.
  // The fixit for a warning is always safe to apply. The fixit for an error
  // is a guess and should be reviewed before being applied.
  fixits?: Fixit[];
  // Supplementary explanations — see {@link DiagnosticNote}. They add context
  // to the message; they never change what the diagnostic means.
  notes?: DiagnosticNote[];
  /**
   * `true` when the parser reached the end of the input before the construct
   * was complete: more text at the end of the source can remove the error
   * (`"abc`, `f(1`, `let a = 1 +`, `if x`). An editor can wait before it
   * shows such a diagnostic on the line being typed. The other diagnostics do
   * not have the field.
   *
   * The parser sets it on a diagnostic that expects more input
   * (`closing-bracket-expected`, `expression-expected`,
   * `string-literal-closing-delimiter-expected`, `unexpected-symbol`, ...)
   * when nothing but white space and comments follows the place of the error.
   * An error before the last line (`let a = 1 +\nlet b = 2`) does not have
   * it: the input continues after the construct. Neither does a single-line
   * string that a line break ended (`"abc` and a new line), nor an error that
   * more text cannot remove (`1 )`, `let a = *`).
   */
  incomplete?: true;
};

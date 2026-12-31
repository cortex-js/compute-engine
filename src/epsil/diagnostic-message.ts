import type { ParsingDiagnostic } from './diagnostics.js';

/** `text` with its first letter in upper case. A text that starts with a
 * code span is unchanged. */
function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The messages of a `CancellationError` that name only the limit
 * (`common/interruptible.ts`, `engine-runtime-state.ts`): an
 * `evaluation-canceled` diagnostic with one of them gets the sentence of its
 * cause. */
const CANCELLATION_LABELS = new Set([
  'Operation canceled',
  'Recursion limit exceeded',
  'Timeout exceeded',
  'Step budget exhausted',
]);

/** The text of a `static-type-error` or a `runtime-error` from the arguments
 * of its message: the description without the site when the message has one
 * (`args[3]`), with a capital. A message that the program wrote
 * (`Error("n is negative")`) is its own code (`args[2]`), and its text is
 * unchanged. */
function described(args: readonly (string | number)[]): string {
  const text = String(args[3] || args[0]);
  return args[2] === args[0] ? text : capitalized(text);
}

/**
 * The text of a diagnostic of `parseEpsil()` or `checkEpsil()`, for display
 * to a user: the message tuple `[code, ...args]` of the diagnostic written as
 * a sentence, without the code.
 *
 * ```ts
 * epsilDiagnosticMessage(checkEpsil(ce, 'let x: notatype = 1').diagnostics[0]);
 * // ➔ 'Unknown type `notatype`'
 * ```
 *
 * The command line, the MCP server and the VS Code extension show the same
 * text. The text is in English.
 *
 * The text does not quote the source that the range of the diagnostic names:
 * a host shows the text with that range underlined. It names a part of the
 * source ("at `x`") only when the range is wider than that part.
 */
export function epsilDiagnosticMessage(diagnostic: ParsingDiagnostic): string {
  const parts = Array.isArray(diagnostic.message)
    ? diagnostic.message
    : [diagnostic.message];
  const [code, ...args] = parts;

  switch (code) {
    case 'unknown-function':
      return `Unknown function \`${args[0]}\`. Did you mean \`${args[1]}\`?`;
    case 'print-not-available':
      return `There is no function \`${args[0]}\`. Did you mean \`print\`?`;
    case 'type-not-callable':
      // A plain value is refused where a distinct type, or an alias of a tuple
      // with named fields, is declared: an annotation does not help there.
      if (args[1] === 'distinct')
        return `\`${args[0]}\` is a type with no constructor. Declare a constructor function with typed parameters after the type: \`function ${args[0]}(…) { {…} }\`. To accept a plain record instead, declare the type with \`type alias\``;
      if (args[1] === 'named-tuple-alias')
        return `\`${args[0]}\` is an alias of a tuple with named fields, and has no constructor. Declare it with \`type\`, not with \`type alias\`, to call \`${args[0]}(…)\``;
      return `\`${args[0]}\` is a type, not a function. To give a value this type, annotate its declaration: \`const p: ${args[0]}${args[1] === 'generic-alias' ? '<…>' : ''} = …\``;
    case 'type-declaration-not-top-level':
      return `The type \`${args[0]}\` is declared inside a block. Declare a type at the top level of the program`;
    case 'type-redefinition':
      return `The type \`${args[0]}\` is declared twice in this program`;
    case 'object-type-not-inline':
      return `An \`object{…}\` type must have a name. Declare it with \`type Person = object{…}\`, not with \`type alias\`, and write \`Person\` here`;
    case 'protocol-redefinition':
      return `The protocol \`${args[0]}\` is declared twice in this program`;
    case 'function-redefinition':
      return `There is already a definition for \`${args[0]}\` with the same arguments. Remove one, or change the number or the types of its parameters`;
    case 'absence-marker-binding':
      return `\`${args[0]}\` is reserved and cannot be used as a name`;
    case 'variable-redeclaration':
      return `\`${args[0]}\` is already declared in this scope. Choose another name. To change the value of a variable, write \`${args[0]} = …\``;
    case 'protocol-declaration-not-top-level':
      return `The protocol \`${args[0]}\` is declared inside a block. Declare a protocol at the top level of the program`;
    case 'protocol-name-expected':
      return `Expected a protocol name after \`protocol\``;
    case 'protocol-member-keyword-missing':
      return `The protocol member \`${args[0]}\` needs a keyword. Did you mean \`readonly ${args[0]}\` or \`readwrite ${args[0]}\`?`;
    case 'protocol-member-signature-expected':
      return `Expected a member of the protocol \`${args[0]}\`: \`function name(self: Self, …) -> type\`, \`readonly name: type\` or \`readwrite name: type\``;
    case 'protocol-implementation-pending':
      return `\`${args[0]}\` does not implement the protocol \`${args[1]}\` yet. Write its functions in a block: \`type ${args[0]} is ${args[1]} { … }\``;
    case 'protocol-property-not-callable':
      return `\`${args[0]}\` is a property of the protocol \`${args[1]}\`, not a function. Read it with a dot: \`x.${args[0]}\``;
    case 'protocol-in-type-position':
      return `\`${args[0]}\` is a protocol, not a type. Use a constrained variable: \`where T is ${args[0]}\``;
    case 'type-variables-unsupported':
      return `Generic type aliases are not supported yet: \`type ${args[0]}<…>\` is reserved syntax`;
    case 'empty-type-parameter-clause':
      return `\`function ${args[0]}<>\` declares no type variable. Write \`function ${args[0]}<T>(…)\`, or remove \`<>\``;
    case 'duplicate-type-parameter':
      return `The type variable \`${args[0]}\` is declared more than once`;
    case 'duplicate-type-parameter-clause':
      return `\`${args[0]}\` declares its type variables twice, with \`function ${args[0]}<T>(…)\` and with \`… where T\`. Keep one of the two`;
    case 'generic-clause-unsupported':
      return `\`${args[0]}\` is generic, and a generic function has one clause: it cannot have a literal parameter or a second clause`;
    case 'misplaced-import':
      return `An \`import\` statement is valid only at the top level of a program, not in a block or a function body`;
    case 'misplaced-export':
      return `An \`export\` statement is valid only at the top level of a program, not in a block or a function body`;
    case 'import-not-first':
      return `The \`import\` statements of a program come before every other statement. Move this one to the top`;
    case 'import-all-without-from':
      return `\`import all\` is not available here. List the names to import: \`import a, b\``;
    case 'invalid-import-specifier':
      return args[0] === 'interpolated'
        ? `The source after \`from\` cannot hold an interpolation \`{…}\``
        : `The source after \`from\` must be a string on one line`;
    case 'empty-import-list':
      return `Expected a name after \`import\``;
    case 'invalid-export':
      return args[0] === 'conformance'
        ? `A conformance is not exported: it goes with its type and its protocol, and every program that sees them sees it. Remove \`export\``
        : `\`${args[0]}\` cannot be exported`;
    case 'empty-export-list':
      return `Expected a name or a declaration after \`export\``;
    case 'unsupported-specifier':
      return `\`${args[0]}\` cannot be imported: a file is imported as \`./name.epsil\` or \`../name.epsil\``;
    case 'missing-import-base':
      return `\`${args[0]}\` is a path relative to the program, and the program has no location`;
    case 'module-not-found':
      return `There is no file \`${args[0]}\``;
    case 'import-cycle':
      return `These modules import each other: ${args[0]}. Move what they share to a module that none of them imports`;
    case 'import-not-exported':
      return `\`${args[1]}\` does not export \`${args[0]}\`. A module exports a name with \`export\``;
    case 'namespace-as-value':
      return `\`${args[0]}\` is a namespace, not a value. Read a name that its module exports as \`${args[0]}::name\``;
    case 'module-mutable-state':
      return `\`${args[0]}\` of the module \`${args[1]}\` keeps a value that can change, or a function that is not written as a function literal at the top level: a variable, an array, an object, a closure, a list of functions, a lazy collection such as \`map(…)\`. A module keeps only constants, functions, and lists of values`;
    case 'module-failed':
      return `The module \`${args[0]}\` cannot be loaded: ${args[1]}`;
    case 'control-outside-loop':
      return `\`${args[0]}\` is valid only in the body of a \`while\` or \`for\` loop, and not in a function inside that body`;
    case 'chained-assignment':
      return `Two assignments cannot be chained. Write two statements, \`b := 5; a := b\`, or \`a := (b == 5)\` to compare`;
    case 'add-to-target':
      return `The target of \`+=\` or \`-=\` must be a variable or an element at integer positions: \`s += e\`, \`L[i] += e\` or \`p.pixels[i] += e\``;
    case 'parallel-clause-not-first':
      return `Only the first clause of a comprehension can be \`parallel\`: the other clauses run in order inside each pass of the first one`;
    case 'parallel-outer-write':
      return `The body of a \`parallel for\` loop can change \`${args[0]}\`, which is declared outside the loop, only with \`+=\`: the passes can run in any order`;
    case 'parallel-accumulator-read':
      return `The body of a \`parallel for\` loop changes \`${args[0]}\` with \`+=\`, so it cannot read \`${args[0]}\`: its value depends on the order of the passes`;
    case 'parallel-effect':
      return `The body of a parallel loop can have only the \`random\` effect, and this body has: ${args[0]}`;
    case 'parallel-exit':
      return `\`${args[0]}\` cannot leave a parallel loop; an inner loop of the body can use \`break\` and \`continue\``;
    case 'parallel-comprehension-write':
      return `The body of a parallel comprehension cannot change \`${args[0]}\`, which is declared outside it. To add to a variable, write a \`parallel for\` loop with \`+=\``;
    case 'pattern-shadows-constant':
      return `The pattern \`${args[0]}\` binds a new variable that the case never uses. Write \`= ${args[0]}\` to match the constant or \`_\` to ignore the value`;
    case 'parameter-shadows-constant':
      return `The parameter \`${args[0]}\` has the name of a constant: in the body, \`${args[0]}\` is the argument, not the constant. Rename the parameter, or write the value of the constant in the body`;
    case 'undecided-predicate': {
      const others =
        args[3] === undefined || args[3] === '0'
          ? ''
          : ` (and for ${args[3]} other element${args[3] === '1' ? '' : 's'})`;
      if (args[0] === 'Comprehension')
        return `The \`if\` test of a comprehension is neither true nor false for the element \`${args[1]}\`${others}: it gives \`${args[2]}\`, so the comprehension stays unevaluated (or the element is not in the list). Write \`isTrue(…)\` around the test to decide it: \`isTrue(p)\` is \`false\` when \`p\` is not \`true\``;
      const effect =
        args[0] === 'filter'
          ? 'is not selected and the result stays unevaluated (or the element is not kept)'
          : 'is not counted, and the count stays unevaluated';
      return `The test of \`${args[0]}\` is neither true nor false for the element \`${args[1]}\`${others}: it gives \`${args[2]}\`, so the element ${effect}. Write \`isTrue(…)\` around the test to decide it: \`isTrue(p)\` is \`false\` when \`p\` is not \`true\``;
    }
    case 'undecided-condition':
      return `\`${args[0]}\` is not a function of the library or of the program: when the condition calls it, the condition is neither true nor false and stays unevaluated${args[1] ? `. Did you mean \`${args[1]}\`?` : ''}`;
    case 'zero-index':
      return `Indexing is 1-based: \`xs[1]\` is the first element (the index \`0\` gives \`NaN\`)`;
    case 'pattern-binding-expected':
      return `Each element of a destructuring pattern must be a name, \`_\` to skip the position, or a nested pattern \`(…)\`. To compare with a value, write a \`match\` expression`;
    case 'default-value-invalid':
      return `Invalid default value: ${args[0]}`;
    case 'pattern-too-short':
      return `A destructuring pattern must have at least two elements, as in \`(a, b)\`. To bind the whole value, write one name without parentheses`;
    case 'pattern-element-annotation':
      return `An element of a destructuring pattern cannot have a type. Remove the annotation, as in \`((p, q)) => …\`, or give the tuple one parameter name and take it apart in the body`;
    case 'range-pattern-bounds':
      return `The bounds of a range pattern must be number literals. For a computed bound, write a guard: \`n if n >= lo && n <= hi => …\``;
    case 'range-pattern-step':
      return `A range with a step is not a pattern. Write \`lo..hi\` with two number literals, or a guard`;
    case 'match-not-exhaustive':
      return `The \`match\` on a \`${args[0]}\` value has no case for ${args[1]}. Add a case for each, or a final \`_\` case`;
    case 'equation-not-assignment':
      return `\`${args[0]}\` is an equation here, not an assignment, and nothing reads its value. Write \`do { ${args[0]} }\` to assign, or \`==\` to compare. A function that changes a variable outside itself also needs the \`scope\` effect`;
    case 'same-of-variable':
      return `\`${args[1]}\` compares the name as written. Use \`===\` to compare the values structurally`;
    case 'pipe-into-variable':
      return `\`${args[1]}\` is the expression of \`${args[0]}\` here, not the variable. To use the piped value as the expression, write \`${args[0]}(_, ${args[1]})\``;
    case 'invalid-pipe-unit':
      return 'A unit stage is a string literal, such as `q |> "min"`. For a unit computed at run time, write `unitConvert(q, evaluate(u))`';
    case 'function-named-unit':
      return `\`|> ${args[0]}\` calls the function \`${args[0]}\`. To convert to the unit \`${args[0]}\`, write \`|> "${args[0]}"\``;
    case 'unused-variable':
      return `\`${args[0]}\` is never read. Remove the declaration, or start the name with \`_\``;
    case 'overwritten-before-read':
      return `The value given to \`${args[0]}\` here is never read: \`${args[0]}\` is assigned again before it is read`;
    case 'list-changed-in-place':
      return `A list does not change in place, and it has no \`${args[1]}\`. Write \`${args[0]} = append(${args[0]}, ${args[2]})\``;
    case 'add-to-one-element-list':
      return `\`+=\` adds \`${args[1]}\` to each element of \`${args[0]}\`, as \`+\` does on lists. To append, write \`${args[0]} = append(${args[0]}, ${args[1]})\``;
    case 'add-of-strings':
      return 'Use `join` to concatenate strings';
    case 'nominal-tuple-comparison':
      return `A \`${args[0]}\` value compared with a plain tuple gives \`${args[1]}\`. To compare the fields, write a \`${args[0]}\` value on both sides`;
    case 'range-pattern-empty':
      return `The range pattern \`${args[0]}..${args[1]}\` is empty: its first bound is greater than its second, so this case never matches`;
    case 'infinite-span':
      return 'This span needs a finite length. Use `drop` or write an explicit positive end';
    case 'span-in-expression':
      return 'Write a span directly inside brackets, as in `xs[2..6 by 2]`. For a range value, write `Range(2, 6, 2)`';
    case 'invalid-span':
      return args[0] === 'step'
        ? 'A span step must be a nonzero integer'
        : 'A span bound must be an integer';
    case 'range-empty':
      return `The range \`${args[0]}..${args[1]}\` is empty: a range written with \`..\` counts up. To count down, write \`Range(${args[0]}, ${args[1]}, -1)\``;
    case 'floor-division-comment':
      return `\`//\` starts a comment: it is not a floor division. For the integer quotient, write \`Floor(a / b)\``;
    case 'runtime-error':
      // `%1` (the breadcrumb frame chain, engine design §2a) is deliberately
      // not rendered: the caret already points at the innermost source-mapped
      // frame. It stays in the diagnostic data for machine consumers.
      // `%3` is the description without the site, when the range of the
      // diagnostic is the site. The text has no label, as the text of a
      // `static-type-error`.
      return described(args);
    case 'depends-on-failed':
      return args[1]
        ? `This statement reads \`${args[0]}\` through \`${args[1]}\`, and the statement that set \`${args[0]}\` failed. Fix that error first`
        : `This statement reads \`${args[0]}\`, and the statement that set it failed. Fix that error first`;
    case 'static-type-error':
      // The text has no label: the description says what is wrong, and a
      // host shows that the diagnostic is an error. The statement in error
      // (`args[1]`) is not in the text: the range of the diagnostic shows it
      // in the source. `args[3]` is the description without the site, when
      // the range is the site.
      return described(args);
    case 'evaluation-canceled': {
      // `args[1]` is the description of the error value. A description that
      // says more than the name of the limit (the value of the limit, the
      // operator, the option that sets it) is the text. Otherwise the text
      // is the sentence of the cause (`args[0]`).
      const detail = String(args[1] ?? '');
      if (detail !== '' && !CANCELLATION_LABELS.has(detail))
        return capitalized(detail);
      switch (args[0]) {
        case 'recursion-depth-exceeded':
          return 'Recursion limit exceeded: a function calls itself without end, or deeper than the recursion limit allows';
        case 'iteration-limit-exceeded':
          return 'Iteration limit exceeded: a loop ran more times than the iteration limit allows, possibly without end';
        case 'timeout':
          return 'Time limit exceeded: the program stopped';
        case 'step-budget':
          return 'Step budget exceeded: the program stopped';
        case 'allocation-limit':
          return 'Allocation limit exceeded: the program made more elements than the limit allows, and stopped';
        default:
          return 'Evaluation canceled';
      }
    }
    case 'host-pragma-disabled':
      return `\`${args[0]}\` is turned off here: it reads information about this computer`;
    case 'closing-bracket-expected':
      return `Expected closing bracket \`${args[0]}\``;
    case 'string-literal-closing-delimiter-expected':
      return `Expected closing string delimiter \`${args[0]}\``;
    case 'match-case-separator':
      return `The cases of a \`match\` are separated by a newline or \`;\`, not by a comma`;
    case 'if-let-equal-expected':
      return `Expected \`=\` after the \`if let\` pattern, followed by the value to match`;
    case 'if-let-irrefutable':
      return `The pattern \`${args[0]}\` matches every value, so this \`if let\` always succeeds. Write \`let\` in its place`;
    case 'while-let-equal-expected':
      return `Expected \`=\` after the \`while let\` pattern, followed by the value to match`;
    case 'while-let-irrefutable':
      return `The pattern \`${args[0]}\` matches every value, so this \`while let\` ends only on a \`break\` in its body. Write \`while true\`, with a \`let\` in the body`;
    case 'conditional-if-line-start':
      return `An \`if\` at the start of a line begins a new statement. For a conditional expression, \`a if c else b\`, keep \`if\` on the line of the value before it`;
    case 'unmatched-pipe-rule':
      return `This rule cannot match \`${args[0]}\` in the input. To write a function, use \`=>\``;
    case 'mapsto-arrow-expected':
      // With arguments, the static checker found a rule (`x -> x^2`) passed
      // at a function parameter of a call: the callee and the 1-based
      // argument position. Without them, the parser found a pair whose left
      // side is shaped like a parameter list.
      if (args.length >= 2)
        return `\`->\` makes a key-value pair, and argument ${args[1]} of \`${args[0]}\` must be a function. To write a function, use the arrow \`=>\``;
      return `\`->\` pairs a key with a value, and the key must be a string. To write a function, use the arrow \`=>\``;
    case 'legacy-interpolation':
      return 'Use braces for string interpolation, as in `"Hello {name}"`';
    case 'legacy-dictionary-arrow':
      return 'Use `:` for dictionary entries and `{}` for an empty dictionary';
    case 'computed-key-expression-expected':
      return 'A computed dictionary key needs one expression in brackets, as in `{[name]: value}`';
    case 'dictionary-body-parentheses':
      return 'Braces after `=>` open a block. To return a dictionary, put it in parentheses';
    case 'brace-set-literal':
      return args[0] === 'setFrom(['
        ? 'Braces make a dictionary. Write a set comprehension as `setFrom([… for …])`'
        : args[0] === 'do {'
          ? 'Braces make a dictionary. Write a block as `do { … }`'
          : 'Braces make a dictionary. Write a set as `set(…)`';
    case 'loop-in-expression':
      return `A \`${args[0]}\` loop is a statement, not an expression. Put it in a block: \`do { ${args[0]} … { … } }\``;
    case 'mapsto-arrow-legacy':
      return `Use \`=>\` for a function literal`;
    case 'format-directive-ignored':
      return `\`${args[0]}\` has no effect. Write \`// epsil-format: off\` or \`// epsil-format: on\` on a line of its own, between two statements`;
    case 'format-failed':
      return `The program could not be formatted: ${args[0]}. The source is unchanged`;
    case 'parameter-name-mismatch':
      return `The parameter is named \`${args[0]}\` in the function literal and \`${args[1]}\` in the type annotation. Give it one name, or leave the parameters of the annotation unnamed`;
    case 'other-language-syntax':
      switch (args[0]) {
        case 'return':
          return 'Epsil has no `return`: a function gives the value of its last expression';
        case '++':
          return 'Epsil has no `++`. Write `x += 1`';
        case '--':
          return 'Epsil has no `--`. Write `x -= 1`';
        case 'elif':
          return 'Write `else if`';
        case '#':
          return 'A comment starts with `//`';
        case 'def':
          return 'Write a function as `function f(x) { … }`';
        case 'function':
          return 'Write a function literal as `(x) => …`, or `(x) => { … }` for a body of statements';
        case 'c-for':
          return 'Write a loop over a range as `for i in 0..2 { … }`';
        default:
          return `\`${args[0]}\` is not Epsil`;
      }
    case 'unexpected-symbol':
      return `Unexpected symbol \`${args[0]}\``;
    case 'dictionary-entry-expected':
      return 'Expected a dictionary entry';
    case 'expression-expected':
      return 'Expected an expression';
    case 'literal-expected':
      return args[0] === undefined
        ? 'Expected a literal'
        : `Expected \`${args[0]}\``;
    case 'type-annotation-error':
      // The argument is the sentence of the type parser.
      if (typeof args[0] === 'string' && args[0] !== '') return args[0];
      return 'Invalid type annotation';
    case 'assignment-to-library-function':
      return `\`${args[0]}\` is a function of the library, so \`${args[0]}(…) = …\` cannot define it. To define a function of this name, write \`function ${args[0]}(…) { … }\``;
    case 'selection-write':
      return String(args[0]);
    case 'assignment-to-list-element':
      return `This element cannot be assigned: a string key is one of several positions. Assign with one key, or with positions that are all numbers`;
    case 'asymmetric-operator-whitespace':
      return `The operator \`${args[0]}\` has a space on one side only. Write a space on both sides, or on neither`;
    case 'binary-number-expected':
      return 'Expected a binary number';
    case 'decimal-number-expected':
      return 'Expected a decimal number';
    case 'hexadecimal-number-expected':
      return 'Expected a hexadecimal number';
    case 'exponent-expected':
      return 'Expected an exponent';
    case 'bind-requires-hold':
      return `\`${args[0]}\` has a \`bind\` parameter, so its definition must start with \`hold\` or have a \`hold\` parameter`;
    case 'conditional-else-expected':
      return `A conditional expression needs an \`else\` branch: \`a if c else b\``;
    case 'destructuring-bare-equal':
      return `\`=\` compares the two tuples here, and nothing reads the result. Write \`:=\` to assign to the names, or \`==\` to compare`;
    case 'dictionary-key-value-expected':
      return `Expected a dictionary entry: \`key: value\``;
    case 'duplicate-definition-attribute':
      return `\`${args[0]}\` is written twice. Remove one`;
    case 'duplicate-dictionary-key':
      return `The key \`${args[0]}\` is in this dictionary twice. Remove one of the two entries`;
    case 'empty-verbatim-symbol':
      return `A name between backticks cannot be empty`;
    case 'end-of-comment-expected':
      return `This comment has no end. Close it with \`*/\``;
    case 'eof-expected':
      return args[0] === undefined
        ? 'Expected the end of the program'
        : `Expected the end of the program, got \`${args[0]}\``;
    case 'error-directive':
      return args[0]
        ? `\`#error\`: ${args[0]}`
        : `The program has an \`#error\` directive`;
    case 'expression-nesting-limit':
      return `This expression is nested more than ${args[0]} levels deep. Give a name to a part of it`;
    case 'hold-literal-parameter':
      return `\`${args[0]}\` is a \`hold\` function, which does not evaluate its held arguments, so it cannot have a literal parameter`;
    case 'invalid-escape-sequence':
      return `\`${args[0]}\` is not an escape sequence`;
    case 'invalid-symbol-name':
      return `\`${args[0]}\` is not a valid name`;
    case 'invalid-unicode-codepoint-string':
      return `\`${args[0]}\` is not a Unicode escape. Write the code point in hexadecimal: \`\\u{1F600}\``;
    case 'invalid-unicode-codepoint-value':
      return `\`${args[0]}\` is not a Unicode code point`;
    case 'latex-parsing-unavailable':
      return `LaTeX between \`$…$\` is not available here`;
    case 'match-alternative-binding':
      return `A pattern with alternatives (\`|\`) cannot bind a name`;
    case 'match-case-arrow-expected':
      return `Expected \`=>\` after the pattern of a \`match\` case`;
    case 'match-irrefutable-case':
      // `_` is the wildcard: it has no value to compare with.
      return args[0] === '_'
        ? `The pattern \`_\` matches every value, so the cases after it never run. Move this case to the end`
        : `The pattern \`${args[0]}\` matches every value, so the cases after it never run. Move this case to the end, or write \`= ${args[0]}\` to compare with the value of \`${args[0]}\``;
    case 'match-multiple-rest':
      return `A pattern can have only one \`...rest\``;
    case 'module-binding':
      return `\`${args[0]}\` is reserved and cannot be used as a name`;
    case 'multiline-string-expected':
      return 'The text of a multiline string starts on the line after the opening `"""`';
    case 'multiline-whitespace-expected':
      return 'Each line of a multiline string must start with the indentation of the closing `"""`, which must be alone on its line';
    case 'not-a-library-name':
      return `The standard library has no \`${args[0]}\``;
    case 'opening-bracket-expected':
      return `Expected opening bracket \`${args[0]}\``;
    case 'primary-expected':
      return 'Expected a value';
    case 'reserved-word':
      return `\`${args[0]}\` is a reserved word and cannot be used as a name`;
    case 'string-literal-opening-delimiter-expected':
      return `This \`${args[0]}\` does not close a string: no string is open`;
    case 'symbol-expected':
      return 'Expected a name';
    case 'type-pattern-unsupported':
      return `The type \`${args[0]}\` cannot be used in a pattern. Write the name of a type`;
    case 'unbalanced-verbatim-symbol':
      return `A name that starts with a backtick must end with one`;
    case 'unexpected-definition-attribute':
      // `bind` and `hold` are reported on a protocol member only; an
      // algebraic word, also on a `hold` definition.
      return args[0] === 'bind' || args[0] === 'hold'
        ? `\`${args[0]}\` is not valid here: a member of a protocol has no \`${args[0]}\` parameter`
        : `\`${args[0]}\` is not valid here: it has no meaning on a \`hold\` definition or on a protocol member`;
    case 'ambiguous-unit':
      if (args[0] === 'exponent')
        return 'The unit would belong to the exponent. Write a magnitude such as `1e3 m` or `quantity(10^3, "m")`.';
      if (args[0] === 'power')
        return 'Write an integer power such as `m^2`, or put parentheses around the quantity to raise it to a power.';
      return 'Use one denominator in a unit, as in `m/s^2`. Put spaces around arithmetic operators.';
    case 'unknown-unit':
      return `Unknown unit \`${args[0]}\`. For multiplication, write \`*\` before the name.`;
    case 'unknown-module':
      return `There is no module \`${args[0]}\`. A module is \`std\`, or a namespace that the program imports: \`import "./${args[0]}.epsil" as ${args[0]}\``;
    default: {
      const description = String(code).replaceAll('-', ' ');
      return args.length === 0
        ? description
        : `${description}: ${args.map(String).join(', ')}`;
    }
  }
}

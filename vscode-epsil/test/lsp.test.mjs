// End-to-end tests for the Epsil language server, driven over stdio LSP —
// the same wire protocol VS Code speaks. Run with `npm test` (which builds
// first); each scenario spawns a fresh server process.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LspClient } from './lsp-client.mjs';

const URI = 'file:///tmp/lsp-test.epsil';

let failures = 0;
let current = '';
function check(label, ok, detail) {
  console.log(
    `${ok ? 'PASS' : 'FAIL'}: [${current}] ${label}${ok ? '' : ` — ${detail}`}`
  );
  if (!ok) failures += 1;
}

async function scenario(name, capabilities, body) {
  current = name;
  const client = new LspClient(capabilities);
  try {
    await client.initialize();
    await body(client);
  } catch (error) {
    check('scenario completed', false, error.stack ?? error.message);
  } finally {
    client.kill();
  }
}

// ── Hover ───────────────────────────────────────────────────────────────
const HOVER_SOURCE = [
  'function foo(x: string, n: integer) { x }',
  '// remember to call Length here',
  'const s = "call Length first"',
  'const total = Length([1, 2, 3]) + Pi',
  '/// Doubles its argument.',
  '/// Second **line**.',
  'twice(x) = 2 * x',
  'function noisy(x) { Print(x); x }',
  'let scaled = x => Random() * x',
].join('\n');

await scenario('hover', undefined, async (c) => {
  await c.open(URI, HOVER_SOURCE);

  const length = await c.hover(URI, 3, 14);
  check(
    'a library function shows its signature and description',
    length?.contents.value.includes('Length: (any) -> infinity | integer') ===
      true &&
      length.contents.value.includes('*function*') &&
      length.contents.value.toLowerCase().includes('number of elements'),
    JSON.stringify(length)
  );
  check(
    'the hover range covers the name',
    length?.range.start.character === 14 && length.range.end.character === 20,
    JSON.stringify(length?.range)
  );

  const pi = await c.hover(URI, 3, 34);
  check(
    'a constant shows its type and value',
    pi?.contents.value.includes('Pi: real') === true &&
      pi.contents.value.includes('3.14159'),
    JSON.stringify(pi)
  );

  const foo = await c.hover(URI, 0, 10);
  check(
    'a function defined in the file shows its header, not its body',
    foo?.contents.value.includes('function foo(x: string, n: integer)') ===
      true && !foo.contents.value.includes('{'),
    JSON.stringify(foo)
  );

  check(
    'a pure function shows its inferred effects',
    foo?.contents.value.includes('Effects: `pure` *(inferred)*') === true,
    JSON.stringify(foo)
  );
  const noisy = await c.hover(URI, 7, 12);
  check(
    'an effectful function shows its inferred effect labels',
    noisy?.contents.value.includes('function noisy(x)') === true &&
      noisy.contents.value.includes('Effects: `console` *(inferred)*'),
    JSON.stringify(noisy)
  );
  const scaled = await c.hover(URI, 8, 6);
  check(
    'a let-bound lambda shows its inferred effects too',
    scaled?.contents.value.includes('Effects: `random` *(inferred)*') === true,
    JSON.stringify(scaled)
  );

  const documented = await c.hover(URI, 6, 1);
  check(
    'a documented function shows its doc comment below the header',
    documented?.contents.value.includes('twice(x)') === true &&
      documented.contents.value.includes('Doubles its argument.') &&
      documented.contents.value.includes('Second **line**.') &&
      !documented.contents.value.includes('///'),
    JSON.stringify(documented)
  );

  const declared = await c.hover(URI, 3, 6);
  check(
    'a const shows its declaring statement',
    declared?.contents.value.includes(
      'const total = Length([1, 2, 3]) + Pi'
    ) === true,
    JSON.stringify(declared)
  );

  // Text that merely LOOKS like a name is not one: the lexer decides.
  const inComment = await c.hover(URI, 1, 21);
  check(
    'a name inside a comment has no hover',
    inComment === null,
    JSON.stringify(inComment)
  );
  const inString = await c.hover(URI, 2, 17);
  check(
    'a name inside a string has no hover',
    inString === null,
    JSON.stringify(inString)
  );
  const onNumber = await c.hover(URI, 3, 24);
  check('a number has no hover', onNumber === null, JSON.stringify(onNumber));
  const onKeyword = await c.hover(URI, 0, 0);
  check(
    'a keyword has no hover',
    onKeyword === null,
    JSON.stringify(onKeyword)
  );
});

// ── Hover: a protocol function member named like a library function ─────
// A free `floor` after the `protocol` statement calls the protocol's
// dispatcher, which falls back to the library `Floor` when no implementation
// applies, so its hover names the member and the fallback, and rename names
// the member. A `floor` before the statement is the library function.
await scenario('protocol member hover', undefined, async (c) => {
  await c.open(
    URI,
    [
      'floor(2.5)',
      'protocol F { function floor(self: Self) -> integer }',
      'type Money = tuple<cents: integer>',
      'type Money is F { function floor(self: Money) -> integer { self.cents } }',
      'floor(Money(3))',
    ].join('\n')
  );

  const member = await c.hover(URI, 4, 2);
  check(
    'a bare call after the protocol shows the protocol member',
    member?.contents.value.includes('protocol `F`') === true &&
      member.contents.value.includes('function floor(self: Self) -> integer') &&
      member.contents.value.includes('the library function `Floor`'),
    JSON.stringify(member)
  );

  const library = await c.hover(URI, 0, 2);
  check(
    'a bare call before the protocol shows the library function',
    library?.contents.value.includes('Floor') === true,
    JSON.stringify(library)
  );

  const rename = await c.requestRaw('textDocument/prepareRename', {
    textDocument: { uri: URI },
    position: { line: 4, character: 2 },
  });
  check(
    'a bare call of a protocol member cannot be renamed',
    rename.error?.message.includes('protocol `F`') === true,
    JSON.stringify(rename)
  );

  // The engine defines `e` under that exact spelling, so the member does not
  // shadow it: a bare `e` stays the library constant when the program runs.
  const E_URI = 'file:///tmp/lsp-test-protocol-e.epsil';
  await c.open(E_URI, 'protocol F { function e(self: Self) -> real }\ne');
  const constant = await c.hover(E_URI, 1, 0);
  check(
    'a bare name that the engine defines shows the library constant',
    constant?.contents.value.includes("Euler's number") === true &&
      !constant.contents.value.includes('protocol `F`'),
    JSON.stringify(constant)
  );

  // Two unrelated protocols can declare a member of the same name.
  const TWO_URI = 'file:///tmp/lsp-test-protocol-two.epsil';
  await c.open(
    TWO_URI,
    [
      'protocol F { function floor(self: Self) -> integer }',
      'protocol G { function floor(self: Self) -> integer }',
      'floor(2.5)',
    ].join('\n')
  );
  const both = await c.hover(TWO_URI, 2, 2);
  check(
    'a bare call after two protocols that declare the member names both',
    both?.contents.value.includes('protocol `F`') === true &&
      both.contents.value.includes('protocol `G`'),
    JSON.stringify(both)
  );
});

// ── Diagnostics: signature notes ────────────────────────────────────────
await scenario('signature notes', undefined, async (c) => {
  const diagnostics = await c.open(URI, 'let a = Ln()\na');
  const [first] = diagnostics;
  // For a full-capability client the message is a one-line headline: notes
  // live in the hover's markdown section instead of being folded in.
  check(
    'the message stays a one-line headline without the note',
    first !== undefined &&
      !first.message.includes('note:') &&
      !first.message.includes('\n'),
    JSON.stringify(diagnostics)
  );
  check(
    'the diagnostic keeps its code and severity',
    first?.code === 'static-type-error' && first.severity === 1,
    JSON.stringify(first)
  );
  // A documented code links to its section of the hosted error reference.
  check(
    'the code links to its explanation',
    first?.codeDescription?.href ===
      'https://epsil.dev/errors/#static-type-error',
    JSON.stringify(first?.codeDescription)
  );
  const hover = await c.hover(URI, 0, 9);
  check(
    'the signature note appears in the hover instead',
    hover?.contents.value.includes(
      '*note:* `Ln` has signature `(complex | infinity, base: (complex | infinity)?) -> complex | infinity`'
    ) === true,
    JSON.stringify(hover)
  );
});

await scenario('user-defined callee', undefined, async (c) => {
  // The static pass checks calls to a function the file itself defines, so
  // the definition site is reachable — and becomes navigable related
  // information rather than a sentence. A named call must supply every
  // required parameter; a positional call with fewer arguments is a partial
  // application, checked at the end of this scenario.
  const diagnostics = await c.open(
    URI,
    'function parseDigits(cs: string, i: integer) {\n  i\n}\n\nparseDigits(cs: "42")'
  );
  const [first] = diagnostics;
  check(
    'a wrong call to a local function is reported, headline only',
    first?.message.includes('A required argument is missing') === true &&
      !first.message.includes('note:') &&
      !first.message.includes('has signature'),
    JSON.stringify(diagnostics)
  );
  check(
    'the definition is published as related information',
    first?.relatedInformation?.[0]?.message ===
      '`parseDigits` is defined here' &&
      first.relatedInformation[0].location.range.start.line === 0 &&
      first.relatedInformation[0].location.range.start.character === 9,
    JSON.stringify(first?.relatedInformation)
  );
  check(
    'and the call itself is what gets underlined',
    first?.range.start.line === 4 && first.range.start.character === 0,
    JSON.stringify(first?.range)
  );
  const partial = await c.open(
    URI,
    'function parseDigits(cs: string, i: integer) {\n  i\n}\n\nparseDigits("42")'
  );
  check(
    'a positional call with fewer arguments is a partial application, not an error',
    partial.length === 0,
    JSON.stringify(partial)
  );
});

// ── Hover: the diagnostic's notes rendered rich ─────────────────────────
// `Diagnostic.message` is plain text wherever the editor shows it, so it is
// kept to a one-line headline; the notes appear only in the hover, as
// markdown — backtick quotes become code spans, and a "defined here" note
// quotes the definition line in a highlighted code block.
await scenario('diagnostic hover', undefined, async (c) => {
  await c.open(
    URI,
    'function parseDigits(cs: string, i: integer) {\n  i\n}\n\nparseDigits(cs: "42")'
  );

  const onCall = await c.hover(URI, 4, 3);
  const value = onCall?.contents.value ?? '';
  check(
    'the headline is not restated in the hover markdown',
    !value.includes('a required argument is missing'),
    JSON.stringify(onCall)
  );
  check(
    'notes render as their own paragraphs',
    value.includes('*note:*') && value.includes('`parseDigits` has signature'),
    value
  );
  // Hovering the callee's NAME: the symbol hover already captions this very
  // declaration, so the note's own "Declaration of …" quote is elided
  // rather than shown twice.
  check(
    'the "defined here" quote is elided when the symbol hover shows it',
    value.split('Declaration of `parseDigits`').length === 2 &&
      !value.includes('is defined here') &&
      !value.includes('function parseDigits(cs: string, i: integer) {'),
    value
  );
  check(
    'the symbol hover follows, separated by a rule',
    value.includes('\n\n---\n\n') &&
      // The declaration hover quotes the HEADER, which stops before the body.
      value.includes(
        '```epsil\nfunction parseDigits(cs: string, i: integer)\n```'
      ),
    value
  );

  // Inside the argument string there is no identifier, so this hover is
  // served by the diagnostic alone — no symbol hover, no elision, and it
  // anchors to no range. The note reads like the declaration hover and
  // quotes the raw source LINE (brace included).
  const inArgument = await c.hover(URI, 4, 17);
  const argValue = inArgument?.contents.value ?? '';
  check(
    'a diagnostic hover needs no identifier under the cursor',
    argValue.includes('`parseDigits` has signature') &&
      argValue.includes('Declaration of `parseDigits` (line 1):') &&
      argValue.includes(
        '```epsil\nfunction parseDigits(cs: string, i: integer) {'
      ) &&
      inArgument.range === undefined,
    JSON.stringify(inArgument)
  );

  // Away from the diagnostic, the hover is the plain symbol hover.
  const offDiagnostic = await c.hover(URI, 0, 10);
  check(
    'off the diagnostic no error section is added',
    offDiagnostic?.contents.value.includes('note:') === false,
    JSON.stringify(offDiagnostic)
  );

  // The overlap is half-open, matching the published range: the call's last
  // character (the `)` at 20) is covered, the position just past it is not.
  const atLastChar = await c.hover(URI, 4, 20);
  check(
    'the diagnostic hover covers its last character',
    atLastChar?.contents.value.includes('`parseDigits` has signature') === true,
    JSON.stringify(atLastChar)
  );
  const pastEnd = await c.hover(URI, 4, 21);
  check(
    'and stops at the end of the underline',
    pastEnd === null,
    JSON.stringify(pastEnd)
  );
});

await scenario(
  'diagnostic hover with CR line endings',
  undefined,
  async (c) => {
    // Lines separated by lone carriage returns — a break the language (and the
    // diagnostic renderer) recognizes. The quoted line and the line numbers
    // must follow those rules, not just '\n'.
    await c.open(
      URI,
      'function parseDigits(cs: string, i: integer) {\r  i\r}\r\rparseDigits(cs: "42")'
    );
    // Inside the argument string: no symbol hover, so the "defined here" note
    // renders in full.
    const hover = await c.hover(URI, 4, 17);
    const value = hover?.contents.value ?? '';
    check(
      'the "defined here" quote is the definition line, not the whole document',
      value.includes(
        '```epsil\nfunction parseDigits(cs: string, i: integer) {\n```'
      ),
      value
    );
    check(
      'captions still number lines correctly',
      value.includes('Declaration of `parseDigits` (line 1):'),
      value
    );
  }
);

await scenario(
  'signature notes without relatedInformation',
  { textDocument: { publishDiagnostics: {} } },
  async (c) => {
    const diagnostics = await c.open(URI, 'let a = Ln()\na');
    check(
      'a client without the capability still gets the note',
      diagnostics[0]?.message.includes('note: `Ln` has signature') === true,
      JSON.stringify(diagnostics)
    );
    check(
      'and no relatedInformation is sent',
      diagnostics[0]?.relatedInformation === undefined,
      JSON.stringify(diagnostics[0])
    );
    check(
      'and no codeDescription either, absent that capability',
      diagnostics[0]?.codeDescription === undefined,
      JSON.stringify(diagnostics[0])
    );
  }
);

// ── Diagnostics: the plain path still works ─────────────────────────────
await scenario('fixit diagnostic', undefined, async (c) => {
  const diagnostics = await c.open(URI, 'const f = x -> x + 1');
  check(
    'the mapsto-arrow diagnostic underlines just the arrow',
    diagnostics[0]?.range.start.character === 12 &&
      diagnostics[0].range.end.character === 14,
    JSON.stringify(diagnostics[0]?.range)
  );
  check(
    'and carries the explanation as its message',
    diagnostics[0]?.message.includes('use the arrow `=>`') === true,
    JSON.stringify(diagnostics[0]?.message)
  );

  // A fixit-carrying diagnostic closes its hover with a preview of the line
  // as it would read once the quick fix is applied.
  const hover = await c.hover(URI, 0, 13);
  const value = hover?.contents.value ?? '';
  check(
    'the hover previews the fixed line',
    value.includes('*fix:* Use the function arrow') &&
      value.includes('```epsil\nconst f = x => x + 1\n```'),
    value
  );
});

// ── Representation views (the `epsil/view` request) ────────────────────
await scenario('representation views', undefined, async (c) => {
  // The trig argument is the free input `x`, not a constant or a `let`: the
  // compiler folds every value it knows at compile time, a `let` included, so
  // `Sin(c / 6)` would reach the compiled views as a literal and the checks
  // below could not see whether each target lowers `Sin` to its own spelling.
  await c.open(URI, 'let c = 42\nc + Sin(x / 6)');

  const ast = await c.request('epsil/view', { uri: URI, view: 'ast' });
  check(
    'the parsed view shows shorthand MathJSON of the raw parse',
    ast?.content.includes('"Program"') === true &&
      ast.content.includes('"Declare"') &&
      // `let` parse sugar, still undesugared at this stage.
      ast.content.includes('"KeyValuePair"') &&
      ast.content.startsWith('// MathJSON as parsed'),
    JSON.stringify(ast)
  );

  const canonical = await c.request('epsil/view', {
    uri: URI,
    view: 'canonical',
  });
  check(
    'the canonical view lists one entry per statement',
    canonical?.content.startsWith('// Canonical MathJSON') === true &&
      canonical.content.includes('["Declare","c"') &&
      canonical.content.includes('"Sin"'),
    JSON.stringify(canonical)
  );

  const js = await c.request('epsil/view', { uri: URI, view: 'javascript' });
  check(
    'the JavaScript view shows the compiled program',
    js?.content.includes('Math.sin((_.x / 6))') === true,
    JSON.stringify(js)
  );

  const glsl = await c.request('epsil/view', { uri: URI, view: 'glsl' });
  check(
    'the GLSL view shows the compiled program',
    glsl?.content.startsWith('// Compiled to GLSL') === true &&
      glsl.content.includes('sin(_gpu_ir_quot(x, 6.0))'),
    JSON.stringify(glsl)
  );

  const unknown = await c.request('epsil/view', {
    uri: 'file:///tmp/not-open.epsil',
    view: 'ast',
  });
  check(
    'a document the server is not tracking yields null',
    unknown === null,
    JSON.stringify(unknown)
  );
});

await scenario(
  'representation views on a broken program',
  undefined,
  async (c) => {
    const diagnostics = await c.open(URI, 'let = 42');
    // `symbol-expected` has an entry in the error reference, so it links;
    // `closing-bracket-expected` (below) has none, so it must not — a code is
    // never a dead link.
    check(
      'a documented parse-error code links to the reference',
      diagnostics[0]?.code === 'symbol-expected' &&
        diagnostics[0].codeDescription?.href ===
          'https://epsil.dev/errors/#symbol-expected',
      JSON.stringify(diagnostics[0])
    );
    const unclosed = await c.open(URI, '(1');
    check(
      'an undocumented code carries no codeDescription',
      unclosed[0]?.code === 'closing-bracket-expected' &&
        unclosed[0].codeDescription === undefined,
      JSON.stringify(unclosed[0])
    );
    await c.open(URI, 'let = 42');

    const ast = await c.request('epsil/view', { uri: URI, view: 'ast' });
    check(
      'the parsed view reports the errors and still shows the recovered AST',
      ast?.content.includes('// error, line 1:') === true,
      JSON.stringify(ast)
    );

    const canonical = await c.request('epsil/view', {
      uri: URI,
      view: 'canonical',
    });
    check(
      'the canonicalizing views decline until the program parses',
      canonical?.content.includes('needs a program that parses') === true &&
        canonical.content.includes('// error, line 1:'),
      JSON.stringify(canonical)
    );
  }
);

// ── Navigation: definition, references, highlights, rename ─────────────
//
await scenario('rename a forward variable reference', undefined, async (c) => {
  await c.open(URI, 'let h = () => mean(3)\nlet mean = (x) => x + 4\nh()');
  const rename = await c.request('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 1, character: 4 },
    newName: 'offsetValue',
  });
  const edits = rename?.changes?.[URI];
  check(
    'renaming the variable also edits the call in the earlier function',
    edits?.length === 2 &&
      edits.every((edit) => edit.newText === 'offsetValue') &&
      edits[0].range.start.line === 0 &&
      edits[0].range.start.character === 14 &&
      edits[1].range.start.line === 1 &&
      edits[1].range.start.character === 4,
    JSON.stringify(rename)
  );
});

await scenario(
  'a recursive call in a function selected by an initializer',
  undefined,
  async (c) => {
    await c.open(
      URI,
      'let f = if true {\n' +
        '  (n) => if n == 0 { 1 } else { n * f(n - 1) }\n' +
        '} else { (n) => 0 }\n' +
        'f(3)'
    );
    const definition = await c.request('textDocument/definition', {
      textDocument: { uri: URI },
      position: { line: 1, character: 36 },
    });
    check(
      'go-to-definition on the recursive call finds the let',
      definition?.range.start.line === 0 &&
        definition.range.start.character === 4,
      JSON.stringify(definition)
    );
    const rename = await c.request('textDocument/rename', {
      textDocument: { uri: URI },
      position: { line: 0, character: 4 },
      newName: 'fact',
    });
    const edits = rename?.changes?.[URI];
    check(
      'renaming the let also edits the recursive call',
      edits?.length === 3 &&
        edits.some(
          (edit) =>
            edit.range.start.line === 1 && edit.range.start.character === 36
        ),
      JSON.stringify(rename)
    );
  }
);

await scenario('forward rename capture', undefined, async (c) => {
  await c.open(URI, 'let h = () => mean(3)\nlet x = 1');
  const rename = await c.requestRaw('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 1, character: 4 },
    newName: 'mean',
  });
  check(
    'rename refuses to capture the library call in the earlier function',
    rename.error?.message.includes('a name refers to') === true,
    JSON.stringify(rename)
  );
});

// One program exercises the scope rules end to end: an outer `x`, a
// function-local `y`, a shadowing local `x` (uses above it bind outward —
// interpreter-verified semantics), and uses of everything at top level.
const NAV_SOURCE = [
  'let x = 1', //          0
  'function f() {', //     1
  ' let y = x', //         2  ← this x is the OUTER x
  ' let x = 2', //         3
  ' x + y', //             4  ← this x is the INNER x
  '}', //                  5
  'x + f(x)', //           6
].join('\n');

await scenario('navigation', undefined, async (c) => {
  await c.open(URI, NAV_SOURCE);

  const outerHover = await c.hover(URI, 6, 0);
  const innerHover = await c.hover(URI, 4, 1);
  check(
    'hovers follow lexical shadowing instead of the first same-named declaration',
    outerHover?.contents.value.includes('let x = 1') === true &&
      !outerHover.contents.value.includes('let x = 2') &&
      innerHover?.contents.value.includes('let x = 2') === true &&
      !innerHover.contents.value.includes('let x = 1'),
    JSON.stringify({ outerHover, innerHover })
  );

  const outer = await c.request('textDocument/definition', {
    textDocument: { uri: URI },
    position: { line: 6, character: 0 },
  });
  check(
    'go-to-definition from a top-level use finds the outer let',
    outer?.range.start.line === 0 && outer.range.start.character === 4,
    JSON.stringify(outer)
  );

  const inner = await c.request('textDocument/definition', {
    textDocument: { uri: URI },
    position: { line: 4, character: 1 },
  });
  check(
    'go-to-definition under a shadowing let finds the local, not the outer',
    inner?.range.start.line === 3 && inner.range.start.character === 5,
    JSON.stringify(inner)
  );

  const fn = await c.request('textDocument/definition', {
    textDocument: { uri: URI },
    position: { line: 6, character: 5 },
  });
  check(
    'go-to-definition on a call finds the function statement',
    fn?.range.start.line === 1 && fn.range.start.character === 9,
    JSON.stringify(fn)
  );

  const references = await c.request('textDocument/references', {
    textDocument: { uri: URI },
    position: { line: 0, character: 4 },
    context: { includeDeclaration: true },
  });
  check(
    'references to the outer x span its declaration and every co-binding use',
    references?.length === 3 &&
      references.some((r) => r.range.start.line === 0) &&
      references.filter((r) => r.range.start.line === 6).length === 2 &&
      // The inner x also owns the read before its declaration.
      !references.some(
        (r) => r.range.start.line >= 2 && r.range.start.line <= 4
      ),
    JSON.stringify(references)
  );

  const highlights = await c.request('textDocument/documentHighlight', {
    textDocument: { uri: URI },
    position: { line: 4, character: 1 },
  });
  check(
    'occurrence highlights cover the inner x only, write-kinded at its definition',
    highlights?.length === 3 &&
      highlights[0].range.start.line === 2 &&
      highlights[0].kind === 2 && // Read before initialization
      highlights[1].range.start.line === 3 &&
      highlights[1].kind === 3 && // Write
      highlights[2].range.start.line === 4 &&
      highlights[2].kind === 2, // Read
    JSON.stringify(highlights)
  );

  const prepared = await c.request('textDocument/prepareRename', {
    textDocument: { uri: URI },
    position: { line: 2, character: 5 },
  });
  check(
    'prepareRename answers the name token range and placeholder',
    prepared?.placeholder === 'y' &&
      prepared.range.start.line === 2 &&
      prepared.range.start.character === 5 &&
      prepared.range.end.character === 6,
    JSON.stringify(prepared)
  );

  const rename = await c.request('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 2, character: 5 },
    newName: 'total',
  });
  const edits = rename?.changes?.[URI];
  check(
    'renaming the local y edits its two occurrences and nothing else',
    edits?.length === 2 &&
      edits.every((e) => e.newText === 'total') &&
      edits[0].range.start.line === 2 &&
      edits[1].range.start.line === 4 &&
      edits[1].range.start.character === 5,
    JSON.stringify(rename)
  );

  const captured = await c.requestRaw('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 4, character: 1 },
    newName: 'y',
  });
  check(
    'a rename that would capture an existing name is refused',
    captured.error?.message.includes('already in use') === true,
    JSON.stringify(captured)
  );

  const notAName = await c.request('textDocument/definition', {
    textDocument: { uri: URI },
    position: { line: 1, character: 0 }, // the `function` keyword
  });
  check(
    'a non-name position has no definition',
    notAName === null,
    JSON.stringify(notAName)
  );
});

// A library call that binds a variable (`sum`, `limit`) gives it a scope of
// its own, like a parameter: an outer `let` of the same name is another
// binding. The resolver gets this from the engine's binding sites, the same
// source as the runner's library-name resolution (CE-1141).
const BINDER_SOURCE = [
  'let k = 2', //            0  ← the outer k, never read
  'sum(k^2, k, 1, 3)', //    1  ← the k of the sum, chars 4 and 9
  'let h = 5', //            2  ← the outer h, never read
  'limit(sin(h)/h, 0)', //   3  ← the implicit h of the limit, chars 10, 13
  'limit(sin(x)/x + y, 0)', // 4  ← binds x (first in sorted order), reads y
  'limit(limit(K/(K + M), 0), 0)', // 5 ← the inner limit binds K, the outer M
].join('\n');

await scenario('binder calls', undefined, async (c) => {
  await c.open(URI, BINDER_SOURCE);

  const outerK = await c.request('textDocument/documentHighlight', {
    textDocument: { uri: URI },
    position: { line: 0, character: 4 },
  });
  check(
    'highlighting the let k leaves the index of the sum alone',
    outerK?.length === 1 && outerK[0].range.start.line === 0,
    JSON.stringify(outerK)
  );

  const sumK = await c.request('textDocument/documentHighlight', {
    textDocument: { uri: URI },
    position: { line: 1, character: 9 },
  });
  check(
    'highlighting the index of the sum covers its occurrences in the call only',
    sumK?.length === 2 &&
      sumK.every((h) => h.range.start.line === 1) &&
      sumK.map((h) => h.range.start.character).join(',') === '4,9',
    JSON.stringify(sumK)
  );

  const renamedK = await c.request('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 0, character: 4 },
    newName: 'm',
  });
  const editsK = renamedK?.changes?.[URI];
  check(
    'renaming the let k edits its declaration only',
    editsK?.length === 1 && editsK[0].range.start.line === 0,
    JSON.stringify(renamedK)
  );

  const renamedIndex = await c.request('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 1, character: 4 },
    newName: 'j',
  });
  const editsIndex = renamedIndex?.changes?.[URI];
  check(
    'renaming the index of the sum edits the two k of the call only',
    editsIndex?.length === 2 &&
      editsIndex.every((e) => e.range.start.line === 1 && e.newText === 'j'),
    JSON.stringify(renamedIndex)
  );

  const outerH = await c.request('textDocument/references', {
    textDocument: { uri: URI },
    position: { line: 2, character: 4 },
    context: { includeDeclaration: true },
  });
  check(
    'the let h has no reference in the limit, which binds its own h',
    outerH?.length === 1 && outerH[0].range.start.line === 2,
    JSON.stringify(outerH)
  );

  const limitH = await c.request('textDocument/references', {
    textDocument: { uri: URI },
    position: { line: 3, character: 10 },
    context: { includeDeclaration: true },
  });
  check(
    'the implicit variable of a limit has its two occurrences in the call',
    limitH?.length === 2 &&
      limitH.map((r) => r.range.start.character).join(',') === '10,13',
    JSON.stringify(limitH)
  );

  // The engine chooses the implicit variable of a `limit` by name: never a
  // library name, and the first in sorted order among the names the operand
  // reads. A rename that changes that choice changes the value and is
  // refused; one that keeps it goes through.
  const toPi = await c.requestRaw('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 3, character: 10 },
    newName: 'Pi',
  });
  check(
    'renaming the implicit variable of a limit to a library name is refused',
    toPi.error?.message.includes('would change which variable') === true,
    JSON.stringify(toPi)
  );

  const toT = await c.request('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 3, character: 13 },
    newName: 't',
  });
  const editsT = toT?.changes?.[URI];
  check(
    'renaming the implicit variable of a limit to a free name edits the call',
    editsT?.length === 2 &&
      editsT.every((e) => e.range.start.line === 3 && e.newText === 't'),
    JSON.stringify(toT)
  );

  const toZ = await c.requestRaw('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 4, character: 10 },
    newName: 'z',
  });
  check(
    'renaming the implicit variable past another candidate in sorted order is refused',
    toZ.error?.message.includes('would change which variable') === true,
    JSON.stringify(toZ)
  );

  const toA = await c.request('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 4, character: 10 },
    newName: 'a',
  });
  const editsA = toA?.changes?.[URI];
  check(
    'renaming the implicit variable to a name that keeps the choice edits the call',
    editsA?.length === 2 &&
      editsA.every((e) => e.range.start.line === 4 && e.newText === 'a'),
    JSON.stringify(toA)
  );

  // After `K` becomes `N`, the inner limit binds `M` and the outer one `N`:
  // the same kinds and spans, in exchanged scopes, and the value changes
  // from 1 to 0.
  const toN = await c.requestRaw('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 5, character: 12 },
    newName: 'N',
  });
  check(
    'a rename that exchanges the variables of two nested limits is refused',
    toN.error?.message.includes('would change which variable') === true,
    JSON.stringify(toN)
  );

  const toA2 = await c.request('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 5, character: 12 },
    newName: 'A',
  });
  const editsA2 = toA2?.changes?.[URI];
  check(
    'a rename that keeps the variables of two nested limits edits the inner one',
    editsA2?.length === 2 &&
      editsA2.every((e) => e.range.start.line === 5 && e.newText === 'A'),
    JSON.stringify(toA2)
  );
});

await scenario(
  'outline',
  {
    textDocument: {
      documentSymbol: { hierarchicalDocumentSymbolSupport: true },
    },
  },
  async (c) => {
    await c.open(URI, NAV_SOURCE);
    const symbols = await c.request('textDocument/documentSymbol', {
      textDocument: { uri: URI },
    });
    const f = symbols?.find((s) => s.name === 'f');
    check(
      'the outline nests function-local declarations under the function',
      symbols?.length === 2 &&
        symbols[0].name === 'x' &&
        symbols[0].kind === 13 && // Variable
        f?.kind === 12 && // Function
        f.children.map((s) => s.name).join(',') === 'y,x',
      JSON.stringify(symbols)
    );
  }
);

await scenario(
  'outline with interleaved function clauses',
  {
    textDocument: {
      documentSymbol: { hierarchicalDocumentSymbolSupport: true },
    },
  },
  async (c) => {
    await c.open(URI, 'f(0) = 0\nlet between = 1\nf(n: integer) = n');
    const symbols = await c.request('textDocument/documentSymbol', {
      textDocument: { uri: URI },
    });
    const f = symbols?.find((s) => s.name === 'f');
    check(
      'a declaration between clauses remains top-level',
      symbols?.map((s) => s.name).join(',') === 'f,between' &&
        f?.children?.length === 0,
      JSON.stringify(symbols)
    );
  }
);

await scenario(
  'outline with a local in a clause after an interleaved declaration',
  {
    textDocument: {
      documentSymbol: { hierarchicalDocumentSymbolSupport: true },
    },
  },
  async (c) => {
    await c.open(
      URI,
      [
        'f(0) = 0',
        'let between = 1',
        'function f(n: integer) {',
        '  let inner = n',
        '  inner',
        '}',
      ].join('\n')
    );
    const symbols = await c.request('textDocument/documentSymbol', {
      textDocument: { uri: URI },
    });
    const f = symbols?.find((s) => s.name === 'f');
    check(
      'a local in a later clause still nests under the function',
      symbols?.map((s) => s.name).join(',') === 'f,between' &&
        f?.children?.map((s) => s.name).join(',') === 'inner',
      JSON.stringify(symbols)
    );
  }
);

await scenario('outline for a flat client', undefined, async (c) => {
  await c.open(URI, NAV_SOURCE);
  const symbols = await c.request('textDocument/documentSymbol', {
    textDocument: { uri: URI },
  });
  check(
    'a client without hierarchy support gets a flat SymbolInformation list',
    symbols?.length === 4 &&
      symbols.every((s) => s.location?.uri === URI) &&
      symbols.map((s) => s.name).join(',') === 'x,f,y,x',
    JSON.stringify(symbols)
  );
});

await scenario('rename refusals', undefined, async (c) => {
  await c.open(
    URI,
    ['type Point = tuple<number, number>', 'let z = Pi + 1', 'w = z'].join('\n')
  );

  const library = await c.requestRaw('textDocument/prepareRename', {
    textDocument: { uri: URI },
    position: { line: 1, character: 8 },
  });
  check(
    'a library builtin cannot be renamed',
    library.error?.message.includes('library') === true,
    JSON.stringify(library)
  );

  const reserved = await c.requestRaw('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 1, character: 4 },
    newName: 'while',
  });
  check(
    'a reserved word is refused as a new name',
    reserved.error?.message.includes('reserved word') === true,
    JSON.stringify(reserved)
  );

  const invalid = await c.requestRaw('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 1, character: 4 },
    newName: '9bad',
  });
  check(
    'a non-name is refused as a new name',
    invalid.error?.message.includes('not a valid symbol name') === true,
    JSON.stringify(invalid)
  );

  const collides = await c.requestRaw('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 1, character: 4 },
    newName: 'w',
  });
  check(
    'renaming z to a name already used in its scope is refused',
    collides.error?.message.includes('already in use') === true,
    JSON.stringify(collides)
  );

  const wildcard = await c.requestRaw('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 1, character: 4 },
    newName: '_',
  });
  check(
    'the discard wildcard is refused as a new name',
    wildcard.error?.message.includes('discard wildcard') === true,
    JSON.stringify(wildcard)
  );

  const unterminated = await c.requestRaw('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 1, character: 4 },
    newName: '`bad',
  });
  check(
    'an unterminated verbatim spelling is refused as a new name',
    unterminated.error?.message.includes('not a valid symbol name') === true,
    JSON.stringify(unterminated)
  );

  const glyphReserved = await c.requestRaw('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 1, character: 4 },
    newName: '∞',
  });
  check(
    'a glyph that cooks to a reserved literal is refused by its cooked name',
    glyphReserved.error?.message.includes('reserved word') === true &&
      glyphReserved.error.message.includes('Infinity'),
    JSON.stringify(glyphReserved)
  );

  const renamed = await c.request('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 1, character: 4 },
    newName: 'q',
  });
  check(
    'a conflict-free rename of the same symbol succeeds',
    renamed?.changes?.[URI]?.length === 2,
    JSON.stringify(renamed)
  );
});

await scenario(
  'rename capture by the library and by labels',
  undefined,
  async (c) => {
    await c.open(URI, 'k + 1');
    const intoLibrary = await c.requestRaw('textDocument/rename', {
      textDocument: { uri: URI },
      position: { line: 0, character: 0 },
      newName: 'Pi',
    });
    check(
      'a free name cannot be renamed INTO a library name',
      intoLibrary.error?.message.includes('library name') === true,
      JSON.stringify(intoLibrary)
    );

    // A label is renamed with its parameter when the callee's parameters are
    // certain: a name bound to exactly one function literal.
    await c.open(URI, 'g(a) = a + 1\ng(a: 2)');
    const labeled = await c.request('textDocument/rename', {
      textDocument: { uri: URI },
      position: { line: 0, character: 2 },
      newName: 'n',
    });
    const labelEdits = labeled?.changes?.[URI];
    check(
      'renaming a parameter rewrites the named-argument label with it',
      labelEdits?.length === 3 &&
        labelEdits.every((e) => e.newText === 'n') &&
        labelEdits.some(
          (e) => e.range.start.line === 1 && e.range.start.character === 2
        ),
      JSON.stringify(labeled)
    );

    const fromLabel = await c.request('textDocument/definition', {
      textDocument: { uri: URI },
      position: { line: 1, character: 2 },
    });
    check(
      'go-to-definition on a label reaches the parameter',
      fromLabel?.range.start.line === 0 &&
        fromLabel.range.start.character === 2,
      JSON.stringify(fromLabel)
    );

    // Two clauses have one parameter list each, so the label names no single
    // parameter and the rename is refused rather than done by halves.
    await c.open(URI, 'g(a) = a + 1\ng(a, b) = a * b\ng(a: 2)');
    const ambiguous = await c.requestRaw('textDocument/prepareRename', {
      textDocument: { uri: URI },
      position: { line: 0, character: 2 },
    });
    check(
      'a label whose callee cannot be resolved refuses the parameter rename',
      ambiguous.error?.message.includes('could not be resolved') === true,
      JSON.stringify(ambiguous)
    );
  }
);

await scenario('rename and navigate a type', undefined, async (c) => {
  await c.open(
    URI,
    [
      'type Point = tuple<number, number>',
      'let p: Point = (1, 2)',
      'f(a: Point) -> list<Point> = [a]',
    ].join('\n')
  );

  const definition = await c.request('textDocument/definition', {
    textDocument: { uri: URI },
    position: { line: 1, character: 8 },
  });
  check(
    'go-to-definition on a type annotation reaches the type declaration',
    definition?.range.start.line === 0 &&
      definition.range.start.character === 5,
    JSON.stringify(definition)
  );

  const references = await c.request('textDocument/references', {
    textDocument: { uri: URI },
    position: { line: 0, character: 5 },
    context: { includeDeclaration: true },
  });
  check(
    'references of a type list its declaration and every annotation use',
    references?.length === 4,
    JSON.stringify(references)
  );

  const rename = await c.request('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 0, character: 5 },
    newName: 'Vec',
  });
  const edits = rename?.changes?.[URI];
  check(
    'renaming a type rewrites its annotation uses',
    edits?.length === 4 &&
      edits.every((e) => e.newText === 'Vec') &&
      edits.filter((e) => e.range.start.line === 2).length === 2,
    JSON.stringify(rename)
  );

  // The new name of a type obeys the type grammar, and must not be a name
  // the renamed uses would be captured by.
  for (const [newName, why] of [
    ['Self', 'reserves'],
    ['number', 'builtin'],
    ['`my type`', 'plain identifier'],
  ]) {
    const refused = await c.requestRaw('textDocument/rename', {
      textDocument: { uri: URI },
      position: { line: 0, character: 5 },
      newName,
    });
    check(
      `a type cannot be renamed to ${newName}`,
      refused.error?.message.includes(why) === true,
      JSON.stringify(refused)
    );
  }

  await c.open(
    URI,
    ['type Point = integer', 'function f<T>(x: Point, y: T) -> T { y }'].join(
      '\n'
    )
  );
  const captured = await c.requestRaw('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 0, character: 5 },
    newName: 'T',
  });
  check(
    'a type cannot be renamed to a generic parameter that would capture its uses',
    captured.error?.message.includes('type parameter') === true,
    JSON.stringify(captured)
  );

  await c.open(URI, 'const f: (a: number) -> number = (a) => a\nf(a: 1)');
  const annotated = await c.request('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 0, character: 34 },
    newName: 'n',
  });
  check(
    'renaming a parameter rewrites the name its signature annotation spells',
    annotated?.changes?.[URI]?.length === 4 &&
      annotated.changes[URI].some((e) => e.range.start.character === 10),
    JSON.stringify(annotated)
  );

  // An unresolved label refuses only the parameters it could name.
  await c.open(URI, 'g(a) = a + 1\ng(a, b) = a * b\ng(a: 2)\nq(a) = a');
  const unrelated = await c.request('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 3, character: 2 },
    newName: 'n',
  });
  check(
    'a label of another function does not refuse an unrelated parameter',
    unrelated?.changes?.[URI]?.length === 2,
    JSON.stringify(unrelated)
  );

  // A sum-type variant spelled like the type is a spelling the resolver
  // gives to no binding, so the rename fails closed.
  await c.open(
    URI,
    [
      'type Point = tuple<number, number>',
      'type shape = Point(number) | other',
    ].join('\n')
  );
  const stray = await c.requestRaw('textDocument/prepareRename', {
    textDocument: { uri: URI },
    position: { line: 0, character: 5 },
  });
  check(
    'a spelling of the type name that resolves to nothing refuses the rename',
    stray.error?.message.includes('could not be resolved') === true,
    JSON.stringify(stray)
  );
});

await scenario('rename with LaTeX islands', undefined, async (c) => {
  const diagnostics = await c.open(URI, 'let y = 1\n$\\frac{1}{2}$\ny');
  const unrelated = await c.request('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 0, character: 4 },
    newName: 'z',
  });
  check(
    'a valid LaTeX island does not create a divergent parse error for rename',
    diagnostics.length === 0 && unrelated?.changes?.[URI]?.length === 2,
    JSON.stringify({ diagnostics, unrelated })
  );

  // Use an expression canonicalization could erase completely; rename safety
  // must inspect the unsimplified LaTeX tree.
  await c.open(URI, 'let x = 1\n$x-x$\nx');
  const referenced = await c.requestRaw('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 0, character: 4 },
    newName: 'z',
  });
  check(
    'rename fails closed when the binding is referenced inside LaTeX',
    referenced.error?.message.includes('LaTeX') === true,
    JSON.stringify(referenced)
  );
});

// One server process serves every document of a session, so anything the
// server declares in an engine it keeps is visible to the next document.
// Parsing a `$…$` island canonicalizes it, and canonicalizing `x + 1`
// DECLARES `x` in the engine that ran the parse — which would then report
// `x` as a defined name and refuse to rename a free `x` anywhere else.
await scenario(
  'LaTeX islands do not leak declarations across documents',
  undefined,
  async (c) => {
    const OTHER = 'file:///tmp/lsp-test-other.epsil';
    await c.open(URI, ['let a = 1', '$x + 1$', 'a'].join('\n'));
    // `documentSymbol` goes through the parse that injects the LaTeX parser.
    await c.request('textDocument/documentSymbol', {
      textDocument: { uri: URI },
    });

    await c.open(OTHER, 'x + 1');
    const renamed = await c.requestRaw('textDocument/rename', {
      textDocument: { uri: OTHER },
      position: { line: 0, character: 0 },
      newName: 'w',
    });
    check(
      'a free name is still renamable after another document mentioned it in LaTeX',
      renamed.error === undefined &&
        renamed.result?.changes?.[OTHER]?.length === 1,
      JSON.stringify(renamed)
    );
  }
);

await scenario(
  'rename with an early read of a shadowing local',
  undefined,
  async (c) => {
    const block = 'do { let before = x; let x = 2; before }';
    await c.open(URI, 'let x = 10\n' + block);
    const definition = await c.request('textDocument/definition', {
      textDocument: { uri: URI },
      position: { line: 1, character: block.indexOf('= x') + 2 },
    });
    check(
      'go to definition reaches the uninitialized inner declaration',
      definition?.range.start.line === 1 &&
        definition.range.start.character === block.lastIndexOf('x'),
      JSON.stringify(definition)
    );
    const rename = await c.request('textDocument/rename', {
      textDocument: { uri: URI },
      position: { line: 0, character: 4 },
      newName: 'outer',
    });
    const edits = rename?.changes?.[URI];
    check(
      'renaming the outer variable leaves the inner read alone',
      edits?.length === 1 && edits[0].range.start.line === 0,
      JSON.stringify(rename)
    );
  }
);

await scenario('rename on a broken parse', undefined, async (c) => {
  await c.open(URI, 'q = 2\nlet = 1');
  const refused = await c.requestRaw('textDocument/rename', {
    textDocument: { uri: URI },
    position: { line: 0, character: 0 },
    newName: 'r',
  });
  check(
    'rename is refused while the file has parse errors',
    refused.error?.message.includes('parse errors') === true,
    JSON.stringify(refused)
  );
  const prepared = await c.requestRaw('textDocument/prepareRename', {
    textDocument: { uri: URI },
    position: { line: 0, character: 0 },
  });
  check(
    'prepareRename agrees with rename on a broken parse',
    prepared.error?.message.includes('parse errors') === true,
    JSON.stringify(prepared)
  );
});

// ── Completion ──────────────────────────────────────────────────────────
await scenario('completion', undefined, async (c) => {
  await c.open(URI, 'let count: integer = 1\nlet a: integer = co');
  const items = (
    await c.request('textDocument/completion', {
      textDocument: { uri: URI },
      position: { line: 1, character: 19 },
    })
  ).items;
  const labels = items.map((item) => item.label);
  check(
    'the items match the word typed, the source name first',
    labels[0] === 'count' &&
      labels.includes('cos') &&
      labels.every((label) => label.toLowerCase().startsWith('c')),
    JSON.stringify(labels)
  );
  const count = items[0];
  check(
    'a source name has its kind, type and an edit over the word typed',
    count.kind === 6 &&
      count.detail === 'integer' &&
      count.textEdit.newText === 'count' &&
      count.textEdit.range.start.line === 1 &&
      count.textEdit.range.start.character === 17 &&
      count.textEdit.range.end.character === 19,
    JSON.stringify(count)
  );
  const cos = items.find((item) => item.label === 'cos');
  check(
    'a library function has its signature, and the order is kept',
    cos?.kind === 3 &&
      cos.detail.includes('->') &&
      items.every(
        (item, i) => i === 0 || items[i - 1].sortText < item.sortText
      ),
    JSON.stringify(cos)
  );
});

await scenario('completion of a fix-it', undefined, async (c) => {
  // The fix-it that adds the missing cases of a `match`.
  const source =
    'type Color = red | green\nfunction f(c: Color) -> integer {\n  match c {\n    red() => 1\n    \n  }\n}';
  await c.open(URI, source);
  const items = (
    await c.request('textDocument/completion', {
      textDocument: { uri: URI },
      position: { line: 4, character: 4 },
    })
  ).items;
  const fixit = items.find((item) => item.label === 'add the missing cases');
  check(
    'a fix-it item inserts its edit, not its label',
    fixit?.textEdit?.newText === 'green() => nothing' &&
      fixit.textEdit.range.start.line === 4 &&
      fixit.textEdit.range.start.character === 4 &&
      fixit.textEdit.range.end.character === 4 &&
      fixit.filterText === '' &&
      fixit.additionalTextEdits === undefined,
    JSON.stringify(fixit)
  );
});

await scenario(
  'completion with insertReplaceSupport',
  {
    textDocument: {
      completion: { completionItem: { insertReplaceSupport: true } },
    },
  },
  async (c) => {
    // The cursor inside a word: `l▮e`
    await c.open(URI, 'le');
    const items = (
      await c.request('textDocument/completion', {
        textDocument: { uri: URI },
        position: { line: 0, character: 1 },
      })
    ).items;
    const edit = items.find((item) => item.label === 'let')?.textEdit;
    check(
      'an item inserts over the word before the cursor and replaces the whole word',
      edit?.newText === 'let' &&
        edit.insert.start.character === 0 &&
        edit.insert.end.character === 1 &&
        edit.replace.start.character === 0 &&
        edit.replace.end.character === 2,
      JSON.stringify(edit)
    );
  }
);

// ── Signature help ──────────────────────────────────────────────────────
await scenario('signature help', undefined, async (c) => {
  const source =
    'function f(x: real, n: integer = 2) -> real { x }\nf(1, \nf(1, 2, 3';
  await c.open(URI, source);
  const help = await c.request('textDocument/signatureHelp', {
    textDocument: { uri: URI },
    position: { line: 1, character: 5 },
  });
  const signature = help?.signatures?.[0];
  const label = signature?.label ?? '';
  const [start, end] = signature?.parameters?.[1]?.label ?? [];
  check(
    'a partial call has the signature, with parameter label ranges',
    help?.signatures.length === 1 &&
      label === 'f(x: real, n: integer?) -> real' &&
      label.slice(start, end) === 'n: integer?' &&
      help.activeSignature === 0 &&
      help.activeParameter === 1,
    JSON.stringify(help)
  );
  const past = await c.request('textDocument/signatureHelp', {
    textDocument: { uri: URI },
    position: { line: 2, character: 9 },
  });
  check(
    'an argument past the last parameter is sent past the last index',
    past?.activeParameter === 2,
    JSON.stringify(past)
  );
  const outside = await c.request('textDocument/signatureHelp', {
    textDocument: { uri: URI },
    position: { line: 0, character: 0 },
  });
  check('outside a call there is no signature help', outside === null);
});

await scenario(
  'signature help with noActiveParameterSupport',
  {
    textDocument: {
      signatureHelp: {
        signatureInformation: { noActiveParameterSupport: true },
      },
    },
  },
  async (c) => {
    await c.open(
      URI,
      'function f(x: real, n: integer = 2) -> real { x }\nf(1, 2, 3'
    );
    const past = await c.request('textDocument/signatureHelp', {
      textDocument: { uri: URI },
      position: { line: 1, character: 9 },
    });
    check(
      'an argument past the last parameter is sent as null',
      past?.signatures.length === 1 && past.activeParameter === null,
      JSON.stringify(past)
    );
  }
);

// ── Formatting ──────────────────────────────────────────────────────────
await scenario('formatting', undefined, async (c) => {
  await c.open(URI, 'let   x=1+2 // sum\nf(x)=x^2');
  const edits = await c.request('textDocument/formatting', {
    textDocument: { uri: URI },
    options: { tabSize: 4, insertSpaces: true },
  });
  check(
    'the document is replaced by its formatted text',
    edits?.length === 1 &&
      edits[0].newText === 'let x = 1 + 2 // sum\nf(x) = x^2\n' &&
      edits[0].range.start.line === 0 &&
      edits[0].range.end.line === 1 &&
      edits[0].range.end.character === 8,
    JSON.stringify(edits)
  );
});

await scenario(
  'formatting leaves a program with a syntax error',
  undefined,
  async (c) => {
    await c.open(URI, 'let = 3');
    const edits = await c.request('textDocument/formatting', {
      textDocument: { uri: URI },
      options: { tabSize: 2, insertSpaces: true },
    });
    check(
      'no edit',
      Array.isArray(edits) && edits.length === 0,
      JSON.stringify(edits)
    );
  }
);

// ── Idioms: the calls that `epsil fix` would rewrite ──────────────────
await scenario('idiom action', undefined, async (c) => {
  const diagnostics = await c.open(
    URI,
    'let r = Mod(7, 3)\nString(r)\nBlock(Add(1, 2))'
  );
  check(
    'an idiom is not a diagnostic',
    !diagnostics.some((d) => d.code === 'idiom-available'),
    JSON.stringify(diagnostics)
  );
  const actionsAt = (line, character) =>
    c.request('textDocument/codeAction', {
      textDocument: { uri: URI },
      range: {
        start: { line, character },
        end: { line, character },
      },
      context: { diagnostics: [] },
    });
  const mod = await actionsAt(0, 10);
  const action = mod?.find((x) => x.title === 'Write 7 % 3');
  check(
    'the call under the cursor has a rewrite action',
    action?.kind === 'refactor.rewrite' &&
      action.edit?.changes?.[URI]?.[0]?.newText === '7 % 3' &&
      action.edit.changes[URI][0].range.start.character === 8 &&
      action.edit.changes[URI][0].range.end.character === 17,
    JSON.stringify(mod)
  );
  const string = await actionsAt(1, 3);
  check(
    'String(r) has none: its rewrite is another expression',
    Array.isArray(string) && string.length === 0,
    JSON.stringify(string)
  );
  const block = await actionsAt(2, 2);
  check(
    'the replacement is formatted',
    block?.some((x) => x.title === 'Write do { Add(1, 2) }') === true,
    JSON.stringify(block?.map((x) => x.title))
  );
});

// ── Completion by a term, and inlay hints (CE-1664) ─────────────────────
await scenario(
  'completion of a library name by a term',
  undefined,
  async (c) => {
    await c.open(URI, 'let a = adjoint');
    const list = await c.request('textDocument/completion', {
      textDocument: { uri: URI },
      position: { line: 0, character: 15 },
    });
    check(
      'the list is incomplete: the client asks again as the word grows',
      list.isIncomplete === true,
      JSON.stringify(list.isIncomplete)
    );
    const items = list.items;
    const transpose = items.find((item) => item.label === 'conjugateTranspose');
    check(
      'a name found by a word of its description is filtered by that word',
      transpose?.filterText === 'adjoint',
      JSON.stringify(transpose)
    );
  }
);

await scenario('inlay hints', undefined, async (c) => {
  await c.open(URI, 'let s = "ab"\nlet k: real = 1\nconst n = 5');
  const hints = await c.request('textDocument/inlayHint', {
    textDocument: { uri: URI },
    range: { start: { line: 0, character: 0 }, end: { line: 3, character: 0 } },
  });
  check(
    'a declaration that writes no type shows its type after the name',
    hints.length === 2 &&
      hints[0].label === ': string' &&
      hints[0].position.line === 0 &&
      hints[0].position.character === 5 &&
      hints[0].textEdits[0].newText === ': string' &&
      hints[1].label === ': integer' &&
      hints[1].position.line === 2,
    JSON.stringify(hints)
  );
  const firstLine = await c.request('textDocument/inlayHint', {
    textDocument: { uri: URI },
    range: {
      start: { line: 0, character: 0 },
      end: { line: 0, character: 12 },
    },
  });
  check(
    'only the hints of the range',
    firstLine.length === 1,
    JSON.stringify(firstLine)
  );
});

// ── File modules ────────────────────────────────────────────────────────
// The modules are files on disk; the program that imports them is open in
// the editor. Each module is read and checked, and none runs.
{
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'epsil-lsp-')));
  writeFileSync(
    join(folder, 'geometry.epsil'),
    'export function area(r: real) -> real { Pi * r^2 }\nexport const k = 3\n'
  );
  writeFileSync(join(folder, 'state.epsil'), 'let n = 0\nexport n\n');
  const main = pathToFileURL(join(folder, 'main.epsil')).href;
  await scenario('file modules', undefined, async (c) => {
    const good = await c.open(
      main,
      'from "./geometry.epsil" import area, k\narea(2) + k\narea("x")\n'
    );
    check(
      'an imported function has the types of the module',
      good.length === 1 &&
        good[0].range.start.line === 2 &&
        good[0].message.includes('Expected `real`, got `string`'),
      JSON.stringify(good)
    );
    const help = await c.request('textDocument/signatureHelp', {
      textDocument: { uri: main },
      position: { line: 1, character: 5 },
    });
    check(
      'signature help shows the signature of an imported function',
      help?.signatures?.[0]?.label === 'area(r: real) -> real',
      JSON.stringify(help)
    );
    // An edit of the module in the editor, not saved, checks the program
    // again: `area` now takes a string.
    c.notify('textDocument/didOpen', {
      textDocument: {
        uri: pathToFileURL(join(folder, 'geometry.epsil')).href,
        languageId: 'epsil',
        version: 1,
        text: 'export function area(r: string) -> real { 1 }\nexport const k = 3\n',
      },
    });
    let edited;
    for (let i = 0; i < 50; i++) {
      edited = c.diagnostics.get(main);
      if (edited?.some((d) => d.range.start.line === 1)) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    check(
      'an unsaved edit of an open module checks its importer again',
      edited?.length === 1 &&
        edited[0].range.start.line === 1 &&
        edited[0].message.includes('Expected `string`'),
      JSON.stringify(edited)
    );
  });
  writeFileSync(
    join(folder, 'lib.epsil'),
    '/// The area.\nexport function area(a: real) -> real { a }\nexport function haversine(a: real, b: real) -> real { a + b }\n'
  );
  await scenario('file module `import all`', undefined, async (c) => {
    const text =
      'from "./lib.epsil" import all\nlet x = 3\nhaversine(1, 2) + area(x)\n';
    await c.open(main, text);
    const hoverText = async (line, character) =>
      (await c.hover(main, line, character))?.contents.value ?? '';
    const haversine = await hoverText(2, 2);
    check(
      'the hover shows the imported function, not the library function',
      haversine.includes('haversine: (a: real, b: real) -> real') &&
        !haversine.includes('Haversine function'),
      haversine
    );
    const area = await hoverText(2, 19);
    check(
      'the hover shows the type and the comment of the module',
      area.includes('area: (a: real) -> real') && area.includes('The area.'),
      area
    );
    const rename = (line, character, newName) =>
      c.requestRaw('textDocument/rename', {
        textDocument: { uri: main },
        position: { line, character },
        newName,
      });
    const refused = await rename(2, 19, 'surface');
    check(
      'a name that `import all` brings cannot be renamed',
      refused.error?.message.includes('`import all` brings it') === true,
      JSON.stringify(refused)
    );
    const captured = await rename(1, 4, 'area');
    check(
      'a rename to a name that `import all` brings is refused',
      captured.error !== undefined,
      JSON.stringify(captured)
    );
    const allowed = await rename(1, 4, 'y');
    check(
      'a variable of the program is renamed',
      allowed.result?.changes?.[main]?.length === 2,
      JSON.stringify(allowed)
    );
    // The declaration of an imported name is an error, and a rename of the
    // declaration ends it.
    const conflict = pathToFileURL(join(folder, 'conflict.epsil')).href;
    await c.open(
      conflict,
      'from "./lib.epsil" import all\nfunction area(x) { x }\narea(1)\n'
    );
    const symbols = await c.request('textDocument/documentSymbol', {
      textDocument: { uri: conflict },
    });
    check(
      'the outline lists a function with the name of an import',
      symbols?.some((s) => s.name === 'area') === true,
      JSON.stringify(symbols)
    );
    const ended = await c.requestRaw('textDocument/rename', {
      textDocument: { uri: conflict },
      position: { line: 1, character: 10 },
      newName: 'surface',
    });
    check(
      'a function that conflicts with an import can be renamed',
      ended.result?.changes?.[conflict]?.length === 2,
      JSON.stringify(ended)
    );
    writeFileSync(
      join(folder, 'types.epsil'),
      'export type Point = tuple<x: real, y: real>\n'
    );
    writeFileSync(join(folder, 'private.epsil'), 'const hidden = 1\n');
    // [name, source, line and character of the name, new name, edits]
    for (const [name, source, line, character, newName, edits] of [
      [
        'a variable that conflicts with an import',
        'from "./lib.epsil" import all\nlet area = 3\narea + 1\n',
        1,
        5,
        'surface',
        2,
      ],
      [
        'a type that conflicts with an import, with its annotations,',
        'from "./types.epsil" import all\ntype Point = tuple<x: real, y: real>\nlet p: Point = Point(1, 2)\n',
        1,
        6,
        'Place',
        3,
      ],
      [
        'a type that conflicts with an import, from an annotation,',
        'from "./types.epsil" import all\ntype Point = tuple<x: real, y: real>\nlet p: Point = Point(1, 2)\n',
        2,
        8,
        'Location',
        3,
      ],
      [
        'an undeclared name next to a module with no exports',
        'from "./private.epsil" import all\nunknown + 1\n',
        1,
        1,
        'other',
        1,
      ],
    ]) {
      const uri = pathToFileURL(join(folder, `rename-${newName}.epsil`)).href;
      await c.open(uri, source);
      const done = await c.requestRaw('textDocument/rename', {
        textDocument: { uri },
        position: { line, character },
        newName,
      });
      check(
        `${name} can be renamed`,
        done.result?.changes?.[uri]?.length === edits,
        JSON.stringify(done)
      );
    }
    // The initializer reads the imported function, not the variable.
    const initializer = pathToFileURL(join(folder, 'initializer.epsil')).href;
    await c.open(
      initializer,
      'from "./lib.epsil" import all\nlet haversine = haversine(1, 2)\n'
    );
    const read = (await c.hover(initializer, 1, 18))?.contents.value ?? '';
    check(
      'the hover of a read in the initializer of a conflicting variable shows the import',
      read.includes('haversine: (a: real, b: real) -> real') &&
        !read.includes('Haversine function'),
      read
    );
    const alone = await c.requestRaw('textDocument/rename', {
      textDocument: { uri: initializer },
      position: { line: 1, character: 18 },
      newName: 'surface',
    });
    check(
      'a read in the initializer of a conflicting variable is not renamed',
      alone.error?.message.includes('`import all` brings it') === true,
      JSON.stringify(alone)
    );
    // `area` is not used, so only the list of the exports has it.
    const alias = pathToFileURL(join(folder, 'alias.epsil')).href;
    await c.open(
      alias,
      'from "./lib.epsil" import all\nfrom "./geometry.epsil" import k as local\nlocal + 1\n'
    );
    const renameAlias = (newName) =>
      c.requestRaw('textDocument/rename', {
        textDocument: { uri: alias },
        position: { line: 2, character: 1 },
        newName,
      });
    const second = await renameAlias('area');
    check(
      'an alias is not renamed to an unused name that `import all` brings',
      second.error?.message.includes('already in use') === true,
      JSON.stringify(second)
    );
    const free = await renameAlias('other');
    check(
      'an alias is renamed to a name that no import brings',
      free.result?.changes?.[alias]?.length === 2,
      JSON.stringify(free)
    );
    // The names of a module that does not resolve are not known.
    const missing = pathToFileURL(join(folder, 'missing.epsil')).href;
    await c.open(
      missing,
      'from "./nope.epsil" import all\nlet x = 3\narea(x)\n'
    );
    for (const method of ['prepareRename', 'rename']) {
      const unknown = await c.requestRaw(`textDocument/${method}`, {
        textDocument: { uri: missing },
        position: { line: 2, character: 1 },
        ...(method === 'rename' ? { newName: 'surface' } : {}),
      });
      check(
        `${method} refuses a name that a missing module can export`,
        unknown.error?.message.includes('./nope.epsil') === true,
        JSON.stringify(unknown)
      );
    }
    const declared = await c.requestRaw('textDocument/rename', {
      textDocument: { uri: missing },
      position: { line: 1, character: 4 },
      newName: 'y',
    });
    check(
      'a variable is renamed when a module does not resolve',
      declared.result?.changes?.[missing]?.length === 2,
      JSON.stringify(declared)
    );
  });
  await scenario('file module problems', undefined, async (c) => {
    const diagnostics = await c.open(
      main,
      'from "./state.epsil" import n\nfrom "./nope.epsil" import m\nn + m\n'
    );
    const messages = diagnostics.map((d) => d.message).join('\n');
    check(
      'a problem of a module is reported once, at the import',
      diagnostics.length === 2 &&
        diagnostics[0].range.start.line === 0 &&
        messages.includes('state.epsil') &&
        diagnostics[1].range.start.line === 1 &&
        messages.includes('nope.epsil'),
      JSON.stringify(diagnostics)
    );
  });
  writeFileSync(
    join(folder, 'shapes.epsil'),
    'export type Point = tuple<x: real, y: real>\nexport protocol Shape { function area(self) -> real }\n'
  );
  await scenario('file module types', undefined, async (c) => {
    const diagnostics = await c.open(
      main,
      'from "./shapes.epsil" import Point, Shape\nfunction f(q: Point) -> real { q.x }\nf(Point(1, 2))\ntype C = tuple<r: real>\ntype C is Shape { function area(self: C) -> real { self.r } }\nf(1)\n'
    );
    check(
      'an imported type and protocol are checked',
      diagnostics.length === 1 && diagnostics[0].range.start.line === 5,
      JSON.stringify(diagnostics)
    );
  });
  await scenario('file module namespace', undefined, async (c) => {
    const diagnostics = await c.open(
      main,
      'import "./shapes.epsil" as g\nfunction f(q: g::Point) -> real { q.x }\nf(g::Point(1, 2))\nf(1)\n'
    );
    check(
      'a namespace is checked',
      diagnostics.length === 1 && diagnostics[0].range.start.line === 3,
      JSON.stringify(diagnostics)
    );
    const other = pathToFileURL(join(folder, 'other.epsil')).href;
    await c.open(other, 'import "./shapes.epsil" as g\ng::\n');
    const labels = (
      await c.request('textDocument/completion', {
        textDocument: { uri: other },
        position: { line: 1, character: 3 },
      })
    ).items.map((item) => item.label);
    check(
      'completion after `g::` lists the exports of the module',
      labels.length === 2 &&
        labels.includes('Point') &&
        labels.includes('Shape'),
      JSON.stringify(labels)
    );
  });
  rmSync(folder, { recursive: true, force: true });
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);

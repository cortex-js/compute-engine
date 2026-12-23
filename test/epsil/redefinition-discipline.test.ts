import { ComputeEngine } from '../../src/compute-engine';
import { checkSource, parseSource } from '../../src/cli/check';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { compile } from '../../src/compute-engine/compilation/compile-expression';
import { staticDiagnostics } from '../../src/epsil/static-diagnostics';
import type { ParsingDiagnostic } from '../../src/epsil/diagnostics';
import { typeToString } from '../../src/common/type/serialize';
import { withoutUnreadLocals } from '../utils';

//
// Redefinition rules for types, protocols, and function clauses.
//
// Redefinition means two different things depending on where it happens.
// Within one compilation unit (one Epsil program = one `executeEpsil` batch), a
// second `type`/`protocol` declaration of a name is a mistake and errors;
// across units it is the notebook gesture and keeps its per-construct
// replacement semantics. The boundary is the unit, not an engine mode.
//
// Two tiers detect the same condition by different means, because the static
// checker also runs with no batch at all (`epsil check` calls
// `staticDiagnostics` directly): a pass-local collector on the static tier, the
// batch stamp on the runtime tier. Both produce the same codes:
// `type-redefinition` / `protocol-redefinition` / `function-redefinition`.
//
// Function clauses follow the same rule when replacing a clause in the same
// unit; adding one at a distinct
// parameter list is untouched). Their static collector is keyed by parameter
// DOMAIN rather than by name, since one name legitimately carries many clauses
// — see "the discipline over function clauses" at the end of this file.
//

/** The diagnostic CODES of a diagnostic list, in order. */
function codes(diagnostics: readonly ParsingDiagnostic[]): string[] {
  return diagnostics.map((d) =>
    Array.isArray(d.message) ? String(d.message[0]) : String(d.message)
  );
}

/** The static pass on its own — the `epsil check` entry point's shape, run
 * against a caller-supplied engine so a test can also inspect what the pass
 * left behind. */
function staticCheck(ce: ComputeEngine, source: string): ParsingDiagnostic[] {
  const { ast, diagnostics } = parseSource(source, undefined, ce);
  expect(diagnostics.filter((d) => d.severity === 'error')).toHaveLength(0);
  return staticDiagnostics(ce, ast!, source);
}

describe('SAME-SCOPE RE-DECLARATION — `let`/`const` (ruled 2026-09-05)', () => {
  // A `let`/`const` may not re-declare a name its own scope already declares:
  // an earlier `let` of the block or program, a parameter of the enclosing
  // function, or the index of the enclosing loop. Shadowing a name from an
  // OUTER scope in a nested block stays legal, and the shadowing `let`'s
  // initializer reads the outer name.
  const run = (source: string, ce = new ComputeEngine()) => {
    const r = executeEpsil(ce, source);
    return { value: r.value.json, codes: r.diagnostics.map((d) => d.message) };
  };
  const staticCodeOf = (message: unknown) =>
    Array.isArray(message)
      ? message[0] === 'static-type-error'
        ? message[3]
        : message[0]
      : message;

  test('a second top-level `let` of one program is reported, with the first site', () => {
    const source = 'let a = 1\nlet a = 2\na';
    const { diagnostics } = checkSource(source);
    expect(codes(diagnostics)).toEqual(['static-type-error']);
    const [d] = diagnostics;
    expect(d.message).toEqual([
      'static-type-error',
      expect.stringContaining('`a`'),
      'let a = 2',
      'variable-redeclaration',
    ]);
    expect(source.slice(d.range[0], d.range[1])).toBe('let a = 2');
    expect(d.notes).toHaveLength(1);
    expect(source.slice(d.notes![0].range[0], d.notes![0].range[1])).toBe(
      'let a = 1'
    );
    // Runtime tier: the second statement is the error value, and the
    // program keeps reading the FIRST binding.
    const r = run(source);
    expect(r.value).toBe(1);
    expect(r.codes).toEqual([d.message]);
  });

  test('a destructuring `let` counts each pattern leaf', () => {
    expect(
      checkSource('let (p, q) = (1, 2)\nlet p = 3').diagnostics.map((d) =>
        staticCodeOf(d.message)
      )
    ).toEqual(['variable-redeclaration']);
    expect(
      checkSource('let p = 3\nlet (p, q) = (1, 2)').diagnostics.map((d) =>
        staticCodeOf(d.message)
      )
    ).toEqual(['variable-redeclaration']);
    // `_` declares nothing.
    expect(
      codes(checkSource('let (_, q) = (1, 2)\nlet (_, r) = (3, 4)').diagnostics)
    ).toEqual([]);
  });

  test('across programs on one engine a top-level `let` re-declares legally', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let a = 1');
    const r = run('let a = 2\na', ce);
    expect(r.value).toBe(2);
    expect(r.codes).toEqual([]);
  });

  test('a `let` re-declaring a parameter, in the function body itself', () => {
    for (const source of [
      'function f(x) { let x = x + 1\n x }\nf(1)',
      'function f(x) { let x = 10\n x }\nf(1)',
    ]) {
      const { diagnostics } = checkSource(source);
      expect([source, codes(diagnostics)]).toEqual([
        source,
        ['static-type-error'],
      ]);
      expect(staticCodeOf(diagnostics[0].message)).toBe(
        'variable-redeclaration'
      );
    }
  });

  test('a `let` re-declaring a loop index, in the loop body itself', () => {
    const { diagnostics } = checkSource(
      'let xs = []\nfor k in 1..3 { let k = k * 2\n xs = Append(xs, k) }\nxs'
    );
    expect(codes(diagnostics)).toEqual(['static-type-error']);
    expect(staticCodeOf(diagnostics[0].message)).toBe('variable-redeclaration');
    // A destructuring loop variable counts each leaf.
    const leaf = checkSource(
      'let s = 0\nfor (p, q) in [(1, 2)] { let p = 7\n s = s + p + q }\ns'
    );
    expect(staticCodeOf(leaf.diagnostics[0]?.message)).toBe(
      'variable-redeclaration'
    );
  });

  test('a second `let` of one block', () => {
    for (const source of [
      'function h() { let a = 1\n let a = 2\n a }\nh()',
      'function h() { let a = 1\n let (a, b) = (2, 3)\n a }\nh()',
    ]) {
      // The second program never reads `b`.
      const diagnostics = withoutUnreadLocals(checkSource(source).diagnostics);
      expect([source, staticCodeOf(diagnostics[0]?.message)]).toEqual([
        source,
        'variable-redeclaration',
      ]);
    }
  });

  test('shadowing an OUTER name in a nested block stays legal', () => {
    // A parameter, shadowed from an `if` block inside the body.
    expect(run('function f(x) { if true { let x = 10\n x } }\nf(1)')).toEqual({
      value: 10,
      codes: [],
    });
    // A captured outer variable, shadowed in a nested block of a closure
    // body; the earlier statement, outside that block, reads the outer value.
    expect(
      run(
        'let y = 5\nfunction g() { let z = y\n if true { let y = 1\n y + z } }\ng()'
      )
    ).toEqual({ value: 6, codes: [] });
    // In the SAME block, the earlier statement reads the local before its
    // `let`: a static error, as in JavaScript (user decision 2026-10-17).
    expect(
      run(
        'let y = 5\nfunction g() { let z = y\n let y = 1\n y + z }\ng()'
      ).codes.map(staticCodeOf)
    ).toEqual(['read-before-declaration']);
    // A loop index, shadowed from an `if` block inside the body: every turn
    // reads the loop's fresh value, not the previous turn's shadow.
    expect(
      run(
        'let xs = []\nfor k in 1..3 { if true { let k = k * 2\n xs = Append(xs, k) } }\nxs'
      )
    ).toEqual({ value: ['List', 2, 4, 6], codes: [] });
  });

  test('a shadowing `let` in a re-entered block reads the OUTER name every turn', () => {
    // Used to collect 2, 4, 8: the binding the statement created on the
    // previous turn shadowed the outer `t` while its own initializer ran.
    expect(
      run(
        'let t = 1\nlet xs = []\nfor k in 1..3 { let t = t * 2\n xs = Append(xs, t) }\n(t, xs)'
      )
    ).toEqual({ value: ['Tuple', 1, ['List', 2, 2, 2]], codes: [] });
  });

  test('a refused destructuring `let` declares none of its leaves', () => {
    // `let (a, b)` collides on `a`, so the statement is refused whole and `b`
    // stays free: the later `let b` is a first declaration, not a repeat.
    const source = 'let a = 1\nlet (a, b) = (2, 3)\nlet b = 4\nb';
    const { diagnostics } = checkSource(source);
    expect(diagnostics.map((d) => d.message)).toEqual([
      [
        'static-type-error',
        expect.stringContaining('`a`'),
        'let (a, b) = (2, 3)',
        'variable-redeclaration',
      ],
    ]);
    expect(run(source).value).toBe(4);
    // The same, inside a block.
    // The first `a` is never read.
    const block = withoutUnreadLocals(
      checkSource(
        'function h() { let a = 1\n let (a, b) = (2, 3)\n let b = 4\n b }'
      ).diagnostics
    );
    expect(block).toHaveLength(1);
    expect(staticCodeOf(block[0].message)).toBe('variable-redeclaration');
  });

  test('a re-run `let` that fails keeps the previous bindings', () => {
    // The previous bindings are hidden only while the initializer runs; a
    // destructuring shape mismatch is reported without discarding them.
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let (a, b) = (1, 2)');
    const r = executeEpsil(ce, 'let (a, b) = 3');
    expect(r.value.operator).toBe('Error');
    expect(run('(a, b)', ce).value).toEqual(['Tuple', 1, 2]);
  });

  test('the compiler refuses a block that re-declares its parameter', () => {
    const ce = new ComputeEngine();
    const [ast] = parseEpsil('function f(x) { let x = 10\n x }\nf(1)');
    expect(() => compile(ce.box(ast), { fallback: false })).toThrow(
      /variable-redeclaration/
    );
  });
});

describe('REDEFINITION — static tier', () => {
  test('a second `type` declaration in one program errors, with both ranges', () => {
    const source = 'type Dup = integer\ntype Dup = string';
    const { diagnostics } = checkSource(source);
    expect(codes(diagnostics)).toEqual(['type-redefinition']);

    const [d] = diagnostics;
    expect(d.severity).toBe('error');
    expect(d.message).toEqual(['type-redefinition', 'Dup']);
    // The PRIMARY range is the second statement…
    expect(source.slice(d.range[0], d.range[1])).toBe('type Dup = string');
    // …and the note points at the first.
    expect(d.notes).toHaveLength(1);
    const note = d.notes![0];
    expect(note.message).toContain('first declared here');
    expect(source.slice(note.range![0], note.range![1])).toBe(
      'type Dup = integer'
    );
  });

  test('a second `protocol` declaration in one program errors', () => {
    const source = 'protocol P {}\nprotocol P {}';
    const { diagnostics } = checkSource(source);
    expect(codes(diagnostics)).toEqual(['protocol-redefinition']);
    expect(diagnostics[0].message).toEqual(['protocol-redefinition', 'P']);
    expect(diagnostics[0].notes?.[0].range).toEqual([0, 13]);
  });

  test('the SAME diagnostic arrives through the `executeEpsil` pre-pass', () => {
    // The static tier must fire on BOTH entry points: `checkSource` runs the
    // pass with no batch at all, `executeEpsil` runs it inside one.
    const ce = new ComputeEngine();
    const { diagnostics } = executeEpsil(
      ce,
      'type Dup = integer\ntype Dup = string\n1'
    );
    expect(
      diagnostics.filter((d) => codes([d])[0] === 'type-redefinition')
    ).toHaveLength(1);
  });

  test('one declaration of a name is never flagged', () => {
    expect(
      codes(checkSource('type Ok = integer\nprotocol Q {}\n1').diagnostics)
    ).toEqual([]);
  });

  test('`type X is P` — a bare conformance — is never flagged', () => {
    // It lowers to `DeclareConformance`, registers no type, and is outside the
    // discipline entirely: the gate is the AST HEAD, never the `type` keyword.
    const source = [
      'type point = tuple<x: number, y: number>',
      'protocol Marker {}',
      'type point is Marker',
      'type point is Marker',
    ].join('\n');
    expect(codes(checkSource(source).diagnostics)).toEqual([]);
  });

  test('a declaration in each of two SEPARATE programs is not a redefinition', () => {
    // The collector is pass-local: it never sees another unit's declarations.
    expect(codes(checkSource('type Solo = integer').diagnostics)).toEqual([]);
    expect(codes(checkSource('type Solo = string').diagnostics)).toEqual([]);
  });

  test('a statement REJECTED for another reason is not the recorded first declaration', () => {
    // `T` is already a HOST declaration, so neither `type T = …` statement
    // declares anything: both are refused by the `declaredByStatement` guard.
    // A collector that recorded names before the statement was validated would
    // make the FIRST (already-rejected) statement the "first declaration" and
    // report the second as a `type-redefinition` — a problem that does not
    // exist, and one the runtime tier does not report. The two tiers must
    // describe the same program the same way.
    const ce = new ComputeEngine();
    ce.declareType('T', 'boolean');
    const { diagnostics } = executeEpsil(
      ce,
      'type T = string\ntype T = number\n1'
    );
    expect(codes(diagnostics)).not.toContain('type-redefinition');
    // Both statements report the HOST conflict — the real problem, twice.
    const conflicts = diagnostics.filter((d) =>
      JSON.stringify(d.message).includes('already defined')
    );
    expect(conflicts).toHaveLength(2);
    // …and the host declaration is untouched.
    expect(typeToString(ce._typeRegistry['T'].def!)).toBe('boolean');
  });

  test('the protocol counterpart of the rejected-first-declaration rule', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('HostQ', {});
    const { diagnostics } = executeEpsil(
      ce,
      'protocol HostQ {}\nprotocol HostQ {}\n1'
    );
    expect(codes(diagnostics)).not.toContain('protocol-redefinition');
    const conflicts = diagnostics.filter((d) =>
      JSON.stringify(d.message).includes('already declared')
    );
    expect(conflicts).toHaveLength(2);
  });
});

describe('REDEFINITION — runtime tier', () => {
  test('the evaluation route produces an error VALUE with the same code', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, 'type Dup = integer\ntype Dup = string');
    expect(value.toString()).toContain('type-redefinition');
  });

  test('a protocol duplicate produces the protocol code', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, 'protocol P {}\nprotocol P {}');
    expect(value.toString()).toContain('protocol-redefinition');
  });

  test('REJECT BEFORE MUTATE — the first declaration survives intact', () => {
    const ce = new ComputeEngine();
    // Unit 1 establishes the record; everything that mentions `M` captures
    // THIS object.
    executeEpsil(ce, 'type M = tuple<a: integer>');
    const record = ce._typeRegistry['M'];
    expect(typeToString(record.def!)).toBe('tuple<a: integer>');

    // Unit 2, in a scope of its own, declares the name (a record that
    // shadows the outer one) and then declares it a SECOND time within
    // itself (illegal). The duplicate is refused, and the outer record is
    // untouched.
    ce.pushScope();
    const { diagnostics } = executeEpsil(
      ce,
      'type M = tuple<a: integer>\ntype M = tuple<b: string>\n1'
    );
    expect(codes(diagnostics)).toContain('type-redefinition');
    expect(typeToString(ce._typeResolver.resolve('M')!.def!)).toBe(
      'tuple<a: integer>'
    );
    ce.popScope();

    expect(ce._typeResolver.resolve('M')).toBe(record);
    expect(typeToString(record.def!)).toBe('tuple<a: integer>');
  });

  test('STATEMENT IDENTITY — one statement registering three times never flags', () => {
    // A single `type` statement registers up to three times per batch: the
    // static pre-pass canonicalizes it, then the evaluation loop canonicalizes
    // AND evaluates it. All three carry the same statement identity.
    const ce = new ComputeEngine();
    const { diagnostics, value } = executeEpsil(
      ce,
      'type S = tuple<a: integer>\nprotocol SP {}\n42'
    );
    expect(codes(diagnostics)).toEqual([]);
    expect(value.toString()).toBe('42');
    expect(ce._typeRegistry['S']).toBeDefined();
    expect(ce._protocolRegistry['SP']).toBeDefined();

    // The stamp is on the record the EVALUATION left behind — the last of the
    // three registrations. It has to be: the statement-route marker is
    // restored, never consumed, so every registration a statement makes
    // carries the stamp. Were the marker consumed by its first reader, the
    // evaluate registration would land unstamped and the immunity would rest
    // on nothing.
    expect(ce._typeRegistry['S']._declOrigin?.batch).toBeDefined();
    expect(ce._protocolRegistry['SP']._declOrigin?.batch).toBeDefined();
    expect(ce._typeRegistry['S']._declOrigin!.batch).toBe(
      ce._protocolRegistry['SP']._declOrigin!.batch
    );
  });

  test('the error message names WHERE the first declaration is', () => {
    // `firstRange` — the first declaring statement's name operand — is what
    // makes the runtime message as informative as the static tier's two-range
    // diagnostic, which the runtime path cannot produce (it has the registry,
    // not the source).
    const ce = new ComputeEngine();
    const source = 'type Dup = integer\ntype Dup = string';
    const { value } = executeEpsil(ce, source);
    expect(value.toString()).toContain('at characters 5-8');
    expect(source.slice(5, 8)).toBe('Dup');
  });

  test('…and degrades gracefully when the first declaration has no source', () => {
    // A hand-built MathJSON operand carries no `sourceOffsets`, so there is no
    // site to name: a MathJSON program declares the name twice.
    const ce = new ComputeEngine();
    const value = ce
      .box([
        'Program',
        ['DeclareType', 'NoRange', "'integer'"],
        ['DeclareType', 'NoRange', "'string'"],
      ])
      .evaluate();
    expect(ce._typeRegistry['NoRange']._declOrigin).toBeDefined();
    expect(ce._typeRegistry['NoRange']._declOrigin?.firstRange).toBeUndefined();
    expect(value.toString()).toContain('type-redefinition');
    expect(value.toString()).toContain('already declared earlier');
    expect(value.toString()).not.toContain('characters');
  });

  test('PROTOCOL reject before mutate — the first declaration survives intact', () => {
    // The protocol path does materially more than the type path on a
    // replacement: it revalidates every conformance against the new
    // requirements, re-syncs the member dispatchers, and rolls back on a
    // widening violation. None of that may run for a refused duplicate.
    const ce = new ComputeEngine();
    const declaration = [
      'protocol Shown {',
      '  function show(self: Self) -> string',
      '}',
    ].join('\n');
    executeEpsil(ce, declaration);
    const record = ce._protocolRegistry['Shown'];
    expect(Object.keys(record.members)).toEqual(['show']);

    // The second unit runs in a scope of its own, where its first
    // declaration shadows the outer protocol and its second is refused.
    ce.pushScope();
    const { diagnostics } = executeEpsil(
      ce,
      [
        declaration,
        'protocol Shown {',
        '  function render(self: Self) -> number',
        '}',
        '1',
      ].join('\n')
    );
    expect(codes(diagnostics)).toContain('protocol-redefinition');
    ce.popScope();

    // The record is the SAME object, with its ORIGINAL requirement set…
    expect(Object.keys(record.members)).toEqual(['show']);
    // …and the dispatchers still describe the original protocol: `show` is
    // installed, and the refused declaration's `render` never was.
    expect(ce.lookupDefinition('show')).toBeDefined();
    expect(ce.lookupDefinition('render')).toBeUndefined();
  });
});

describe('REDEFINITION — stamp hygiene', () => {
  test('checking a program twice on one engine gives the identical result', () => {
    const ce = new ComputeEngine();
    const source = 'type H = tuple<a: integer>\nprotocol HP {}\n1';
    expect(codes(staticCheck(ce, source))).toEqual([]);
    expect(codes(staticCheck(ce, source))).toEqual([]);
    // The pre-pass rolls its registrations back, stamp included.
    expect(ce._typeRegistry['H']).toBeUndefined();
    expect(ce._protocolRegistry['HP']).toBeUndefined();
  });

  test('`epsil check` twice over the same source agrees', () => {
    const source = 'type Dup = integer\ntype Dup = string';
    const first = checkSource(source).diagnostics;
    const second = checkSource(source).diagnostics;
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  test('CHECK THEN EXECUTE — a checked program still runs clean', () => {
    // The hazard the rollback schema exists for: a stamp left behind by the
    // pre-pass would make the evaluation loop's registration of that very
    // statement (a fresh boxing, hence a different statement identity) look
    // like a second declaration of the same unit.
    const ce = new ComputeEngine();
    const source = 'type H = tuple<a: integer>\nprotocol HP {}\n1';
    expect(codes(staticCheck(ce, source))).toEqual([]);
    expect(codes(executeEpsil(ce, source).diagnostics)).toEqual([]);
    // …and re-running it as a LATER unit in the same scope is a
    // redeclaration (R2), reported when the statement runs.
    const rerun = JSON.stringify(executeEpsil(ce, source).diagnostics);
    expect(rerun).toContain('type-redefinition');
    expect(rerun).toContain('protocol-redefinition');
    expect(typeToString(ce._typeRegistry['H'].def!)).toBe('tuple<a: integer>');
  });
});

describe('REDEFINITION — sum sugar (the generated-name rule)', () => {
  test('a PARTIAL within-unit collision is ONE diagnostic, and nothing is registered', () => {
    const ce = new ComputeEngine();
    const { diagnostics } = executeEpsil(
      ce,
      [
        'type res = ok(v: number) | err(m: string)',
        'type res = ok(v: number) | oops(m: string)',
        '1',
      ].join('\n')
    );
    // ONE diagnostic, anchored on the statement — never one per colliding name
    // (`ok` and `res` both collide here).
    const redefinitions = diagnostics.filter(
      (d) => codes([d])[0] === 'type-redefinition'
    );
    expect(redefinitions).toHaveLength(1);
    expect(redefinitions[0].message).toEqual(['type-redefinition', 'res']);

    // ATOMIC: the rejected statement registered none of its N+1 names, and the
    // first statement's names are all intact.
    expect(ce._typeRegistry['oops']).toBeUndefined();
    expect(ce._typeRegistry['ok']).toBeDefined();
    expect(ce._typeRegistry['err']).toBeDefined();
    expect(ce._typeRegistry['res']._sumVariants?.map((v) => v.name)).toEqual([
      'ok',
      'err',
    ]);
  });

  test('a variant name reused by a DIFFERENT sum in one unit is the same one diagnostic', () => {
    const ce = new ComputeEngine();
    const { diagnostics } = executeEpsil(
      ce,
      [
        'type a = ok(v: number) | err(m: string)',
        'type b = ok(v: number) | nope(m: string)',
        '1',
      ].join('\n')
    );
    const redefinitions = diagnostics.filter(
      (d) => codes([d])[0] === 'type-redefinition'
    );
    expect(redefinitions).toHaveLength(1);
    expect(ce._typeRegistry['b']).toBeUndefined();
    expect(ce._typeRegistry['nope']).toBeUndefined();
  });

  test('a sum in a scope of its own shadows wholesale; the outer sum is back after pop', () => {
    const ce = new ComputeEngine();
    expect(
      codes(
        executeEpsil(ce, 'type res = ok(v: number) | err(m: string)')
          .diagnostics
      )
    ).toEqual([]);
    ce.pushScope();
    expect(
      codes(
        executeEpsil(ce, 'type res = ok(v: number) | oops(m: string)')
          .diagnostics
      )
    ).toEqual([]);
    expect(
      ce._typeResolver.resolve('res')!._sumVariants?.map((v) => v.name)
    ).toEqual(['ok', 'oops']);
    ce.popScope();

    expect(
      ce._typeResolver.resolve('res')!._sumVariants?.map((v) => v.name)
    ).toEqual(['ok', 'err']);
    expect(ce._typeResolver.resolve('err')!._sumOf).toBe('res');
    expect(ce._typeResolver.resolve('oops')).toBeUndefined();
  });

  test('ACROSS units in one scope a sum is refused: type-redefinition', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'type res = ok(v: number) | err(m: string)');
    const { value } = executeEpsil(
      ce,
      'type res = ok(v: number) | oops(m: string)'
    );
    expect(value.toString()).toContain('type-redefinition');
    expect(ce._typeRegistry['res']._sumVariants?.map((v) => v.name)).toEqual([
      'ok',
      'err',
    ]);
    expect(ce._typeRegistry['oops']).toBeUndefined();
  });
});

describe('REDEFINITION — the route/origin matrix', () => {
  test('statement vs statement, SAME unit: error', () => {
    const ce = new ComputeEngine();
    expect(
      codes(
        executeEpsil(ce, 'type R = integer\ntype R = string\n1').diagnostics
      )
    ).toContain('type-redefinition');
  });

  test('statement vs statement, LATER unit in the same scope: refused (R2)', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'type R = tuple<a: integer>');
    expect(
      executeEpsil(ce, 'type R = tuple<b: string>').value.toString()
    ).toContain('type-redefinition');
    expect(typeToString(ce._typeRegistry['R'].def!)).toBe('tuple<a: integer>');

    executeEpsil(ce, 'protocol RP {}');
    expect(
      executeEpsil(ce, 'protocol RP { readonly n: number }').value.toString()
    ).toContain('protocol-redefinition');
    expect(Object.keys(ce._protocolRegistry['RP'].members)).toEqual([]);
  });

  test('a BOX-ROUTE declaration is refused, so a later statement declares the name', () => {
    const ce = new ComputeEngine();
    // Only a program declares: a box-route `Declare*` is an error.
    const refused = ce.box(['DeclareType', 'B', "'integer'"]).evaluate();
    expect(refused.toString()).toContain('declaration-outside-program');
    expect(ce._typeRegistry['B']).toBeUndefined();
    expect(
      codes(executeEpsil(ce, 'type B = tuple<a: integer>').diagnostics)
    ).toEqual([]);
    expect(typeToString(ce._typeRegistry['B'].def!)).toBe('tuple<a: integer>');
  });

  test('a RE-ENTRANT box-route declaration is refused while the batch is live', () => {
    // The host's raw `Declare*` calls are not statements of this Program,
    // even while its batch is live: they are refused, and the type the
    // program declared keeps its definition.
    const ce = new ComputeEngine();
    const seenInsideHandler: string[] = [];
    ce.declare('BoxDeclare', {
      signature: '() -> nothing',
      evaluate: () => {
        seenInsideHandler.push(
          ce.box(['DeclareType', 'BT', "'integer'"]).evaluate().toString(),
          ce.box(['DeclareProtocol', 'BTP2']).evaluate().toString()
        );
        return ce.Nothing;
      },
    });
    const { diagnostics, value } = executeEpsil(
      ce,
      'BoxDeclare()\ntype BT = tuple<a: integer>\nprotocol BTP {}\n1'
    );
    expect(seenInsideHandler).toHaveLength(2);
    for (const refused of seenInsideHandler)
      expect(refused).toContain('declaration-outside-program');
    expect(ce._protocolRegistry['BTP']).toBeDefined();
    expect(ce._protocolRegistry['BTP2']).toBeUndefined();
    expect(codes(diagnostics)).toEqual([]);
    expect(value.toString()).toBe('1');
    expect(typeToString(ce._typeRegistry['BT'].def!)).toBe('tuple<a: integer>');
  });

  test('Epsil statement vs BOX-ROUTE incoming: refused, the record unchanged', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'type E1 = tuple<a: integer>');
    const stamp = ce._typeRegistry['E1']._declOrigin;
    expect(stamp).toBeDefined();
    const value = ce.box(['DeclareType', 'E1', "'integer'"]).evaluate();
    expect(value.toString()).toContain('declaration-outside-program');
    expect(typeToString(ce._typeRegistry['E1'].def!)).toBe('tuple<a: integer>');
    expect(ce._typeRegistry['E1']._declOrigin).toBe(stamp);
  });

  test('Epsil statement vs HOST API incoming: throws (unchanged)', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'type E2 = tuple<a: integer>');
    expect(() => ce.declareType('E2', 'integer')).toThrow(/already defined/);
    expect(typeToString(ce._typeRegistry['E2'].def!)).toBe('tuple<a: integer>');

    executeEpsil(ce, 'protocol E2P {}');
    expect(() => ce.declareProtocol('E2P', {})).toThrow(/already declared/);
  });

  test('MathJSON program vs a later one in the same scope: refused, the first stamp stays', () => {
    const ce = new ComputeEngine();
    ce.box(['Program', ['DeclareType', 'BB', "'integer'"]]).evaluate();
    const first = ce._typeRegistry['BB']._declOrigin!.batch;
    const value = ce
      .box(['Program', ['DeclareType', 'BB', "'string'"]])
      .evaluate();
    expect(value.toString()).toContain('type-redefinition');
    expect(typeToString(ce._typeRegistry['BB'].def!)).toBe('integer');
    expect(ce._typeRegistry['BB']._declOrigin!.batch).toBe(first);

    ce.box(['Program', ['DeclareProtocol', 'BBP']]).evaluate();
    const protocolValue = ce
      .box(['Program', ['DeclareProtocol', 'BBP']])
      .evaluate();
    expect(protocolValue.toString()).toContain('protocol-redefinition');
    expect(ce._protocolRegistry['BBP']._declOrigin).toBeDefined();
  });

  test('HOST declaration vs a MathJSON program: error (unchanged, not the new code)', () => {
    const ce = new ComputeEngine();
    ce.declareType('HB2', 'integer');
    const value = ce
      .box(['Program', ['DeclareType', 'HB2', "'string'"]])
      .evaluate();
    expect(value.toString()).toContain('invalid-type-declaration');
    expect(value.toString()).not.toContain('type-redefinition');
    expect(typeToString(ce._typeRegistry['HB2'].def!)).toBe('integer');

    ce.declareProtocol('HB2P', {});
    const protocolValue = ce
      .box(['Program', ['DeclareProtocol', 'HB2P']])
      .evaluate();
    expect(protocolValue.toString()).toContain('invalid-protocol-declaration');
    expect(protocolValue.toString()).not.toContain('protocol-redefinition');
  });

  test('HOST declaration vs statement: error (unchanged, not the new code)', () => {
    const ce = new ComputeEngine();
    ce.declareType('HostT', 'integer');
    const { diagnostics } = executeEpsil(ce, 'type HostT = string\n1');
    const reported = codes(diagnostics);
    expect(reported).not.toContain('type-redefinition');
    // The pre-existing `declaredByStatement` guard still refuses it.
    expect(JSON.stringify(diagnostics)).toContain('already defined');
    expect(typeToString(ce._typeRegistry['HostT'].def!)).toBe('integer');
  });

  test('the HOST API throws on redeclaration; each call is a unit of its own', () => {
    const ce = new ComputeEngine();
    ce.declareType('HostU', 'integer');
    const stamp = ce._typeRegistry['HostU']._declOrigin;
    expect(stamp).toBeDefined();
    expect(() => ce.declareType('HostU', 'string')).toThrow(/already defined/);
    expect(ce._typeRegistry['HostU']._declOrigin).toBe(stamp);

    ce.declareProtocol('HostP', {});
    const protocolStamp = ce._protocolRegistry['HostP']._declOrigin;
    expect(protocolStamp).toBeDefined();
    expect(protocolStamp!.batch).not.toBe(stamp!.batch);
    expect(() => ce.declareProtocol('HostP', {})).toThrow(/already declared/);
    expect(ce._protocolRegistry['HostP']._declOrigin).toBe(protocolStamp);
  });

  test('the host API is a ROUTE: re-entrant mid-batch calls still throw, in a unit of their own', () => {
    // `ce._epsilBatchId` is ambient engine state for the whole `executeEpsil`
    // extent, so "a batch is live" does not mean "the statement route". A host
    // `declareType()` called from an operator's evaluate handler is still the
    // host API, with a batch of its own.
    const ce = new ComputeEngine();
    let thrown: unknown;
    let programBatch: number | undefined;
    ce.declare('HostDeclare', {
      signature: '() -> nothing',
      evaluate: () => {
        programBatch = ce._epsilBatchId;
        ce.declareType('HB', 'integer');
        try {
          ce.declareType('HB', 'string');
        } catch (e) {
          thrown = e;
        }
        return ce.Nothing;
      },
    });
    executeEpsil(ce, 'HostDeclare()\n1');
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toMatch(/already defined/);
    expect(programBatch).toBeDefined();
    expect(ce._typeRegistry['HB']._declOrigin!.batch).not.toBe(programBatch);
    expect(typeToString(ce._typeRegistry['HB'].def!)).toBe('integer');
  });
});

describe('REDEFINITION — nested runs are separate units', () => {
  /** Install an operator that re-enters the interpreter with `inner`. */
  function withReentry(ce: ComputeEngine, inner: string): ParsingDiagnostic[] {
    const innerDiagnostics: ParsingDiagnostic[] = [];
    ce.declare('Reenter', {
      signature: '() -> nothing',
      evaluate: () => {
        innerDiagnostics.push(...executeEpsil(ce, inner).diagnostics);
        return ce.Nothing;
      },
    });
    return innerDiagnostics;
  }

  test('an inner run is a unit of its own, and the outer continues', () => {
    const ce = new ComputeEngine();
    const inner = withReentry(ce, 'type Inner = tuple<b: string>\n1');
    const { diagnostics, value } = executeEpsil(
      ce,
      'type Inner = tuple<a: integer>\nReenter()\n7'
    );
    // The inner declaration is a DIFFERENT program in the same scope: a
    // redeclaration (R2), reported by the inner run; the outer program runs
    // to completion and keeps its record.
    expect(JSON.stringify(inner)).toContain('type-redefinition');
    expect(codes(diagnostics)).toEqual([]);
    expect(value.toString()).toBe('7');
    expect(typeToString(ce._typeRegistry['Inner'].def!)).toBe(
      'tuple<a: integer>'
    );
  });

  test('the outer unit is intact after an inner run FAILS', () => {
    const ce = new ComputeEngine();
    const inner = withReentry(
      ce,
      'type Nested = integer\ntype Nested = string\n1'
    );
    const { diagnostics, value } = executeEpsil(
      ce,
      'type Outer = tuple<a: integer>\nReenter()\ntype Outer2 = tuple<b: string>\n7'
    );
    expect(codes(inner)).toContain('type-redefinition');
    // The inner failure is the inner unit's; the outer one is unaffected and
    // its own later declaration still lands.
    expect(codes(diagnostics)).toEqual([]);
    expect(value.toString()).toBe('7');
    expect(typeToString(ce._typeRegistry['Outer'].def!)).toBe(
      'tuple<a: integer>'
    );
    expect(typeToString(ce._typeRegistry['Outer2'].def!)).toBe(
      'tuple<b: string>'
    );
    // The inner unit's rejected duplicate left the first inner declaration.
    expect(typeToString(ce._typeRegistry['Nested'].def!)).toBe('integer');
  });
});

//
// FUNCTION CLAUSES — the borderline the discipline's v1 left silent, closed by
// user ruling 2026-08-14.
//
// Only a REPLACEMENT is refused: a clause whose parameter domain coincides with
// one already defined in this program, which would silently discard it. Clause
// ADDITION at a distinct parameter list is the whole point of multi-clause
// functions and is never affected. Across units it stays last-wins, and the
// host routes (`ce.parse`/`ce.evaluate`/`ce.declare`) are unstamped, so the
// rule never reaches them.
//
describe('the discipline over function clauses', () => {
  /** The error codes an Epsil run reports, from either tier. */
  function runCodes(ce: ComputeEngine, source: string): string[] {
    const { diagnostics } = executeEpsil(ce, source);
    return diagnostics
      .filter((d) => d.severity === 'error')
      .map((d) => JSON.stringify(d.message));
  }

  describe('clause ADDITION is untouched', () => {
    test('the fibonacci idiom accumulates across three statements', () => {
      const ce = new ComputeEngine();
      const { diagnostics, value } = executeEpsil(
        ce,
        'f(0)=1\nf(1)=1\nf(n)=f(n-1)+f(n-2)\nf(10)'
      );
      expect(diagnostics).toEqual([]);
      expect(value.toString()).toBe('89');
    });

    test('clauses of different ARITY are different clauses', () => {
      const ce = new ComputeEngine();
      const { diagnostics, value } = executeEpsil(
        ce,
        'h(0)=1\nh(n)=n\nh(a,b)=a+b\nh(3,4)'
      );
      expect(diagnostics).toEqual([]);
      expect(value.toString()).toBe('7');
    });

    test('distinct literal patterns dispatch, and the catch-all still lands', () => {
      const ce = new ComputeEngine();
      const { diagnostics, value } = executeEpsil(
        ce,
        'mode("fast")=1\nmode("slow")=2\nmode(s: string)=0\nmode("slow")'
      );
      expect(diagnostics).toEqual([]);
      expect(value.toString()).toBe('2');
    });
  });

  describe('clause REPLACEMENT within one program is refused', () => {
    test('the same parameter list twice', () => {
      const ce = new ComputeEngine();
      expect(runCodes(ce, 'g(n)=1\ng(n)=2\ng(5)').join()).toContain(
        'function-redefinition'
      );
    });

    test('renaming the parameter does not make it a different clause', () => {
      // Dispatch keys on the parameter DOMAIN, not on parameter names, so
      // `g(m)` would overwrite `g(n)` just as silently.
      const ce = new ComputeEngine();
      expect(runCodes(ce, 'g(n)=1\ng(m)=2\ng(5)').join()).toContain(
        'function-redefinition'
      );
    });

    test('a duplicated LITERAL clause', () => {
      const ce = new ComputeEngine();
      expect(runCodes(ce, 'k(0)=1\nk(0)=2\nk(0)').join()).toContain(
        'function-redefinition'
      );
    });

    test('the refusal names the function and points at the first definition', () => {
      const ce = new ComputeEngine();
      const { diagnostics } = executeEpsil(ce, 'g(n)=1\ng(n)=2\ng(5)');
      // The human-readable half of the runtime-tier error value.
      const message = diagnostics
        .flatMap((d) => (Array.isArray(d.message) ? d.message : [d.message]))
        .map(String)
        .join(' ');
      expect(message).toContain('A clause of `g`');
      expect(message).toContain('already defined');
      // The first definition's site, so the report points at both ends.
      expect(message).toMatch(/at characters \d+-\d+/);
    });
  });

  describe('ACROSS units it stays last-wins (the notebook gesture)', () => {
    test('a re-run clause replaces, with no diagnostic', () => {
      const ce = new ComputeEngine();
      executeEpsil(ce, 'q(n)=1');
      const edited = executeEpsil(ce, 'q(n)=n+100');
      expect(edited.diagnostics).toEqual([]);
      expect(executeEpsil(ce, 'q(5)').value.toString()).toBe('105');
    });

    test('a re-run replaces only its OWN clause, leaving the others', () => {
      const ce = new ComputeEngine();
      executeEpsil(ce, 'w(0)=1\nw(n)=n+1');
      const edited = executeEpsil(ce, 'w(0)=999');
      expect(edited.diagnostics).toEqual([]);
      expect(executeEpsil(ce, 'w(0)').value.toString()).toBe('999');
      expect(executeEpsil(ce, 'w(5)').value.toString()).toBe('6');
    });

    test('a clause ADDED by a later program still appends', () => {
      const ce = new ComputeEngine();
      executeEpsil(ce, 'p(0)=1');
      const added = executeEpsil(ce, 'p(n)=n+100');
      expect(added.diagnostics).toEqual([]);
      expect(executeEpsil(ce, 'p(0)').value.toString()).toBe('1');
      expect(executeEpsil(ce, 'p(5)').value.toString()).toBe('105');
    });
  });

  describe('the STATIC tier reports it before anything runs', () => {
    // `epsil check` never evaluates, so the runtime tier's batch stamp cannot
    // reach it (`checkSource` runs with no batch at all). The static tier is a
    // pass-local collector of the clauses the unit defines, keyed by parameter
    // DOMAIN — computed from the canonicalized literal, because an unannotated
    // parameter has no type in the source to read.
    test('`epsil check` flags a duplicated clause', () => {
      const source = 'g(n) = 1\ng(n) = 2\ng(5)';
      const { diagnostics } = checkSource(source);
      expect(codes(diagnostics)).toEqual(['function-redefinition']);

      const [d] = diagnostics;
      expect(d.message).toEqual([
        'function-redefinition',
        'g',
        expect.stringContaining(
          'A clause of `g` with this parameter list is already defined'
        ),
      ]);
      // The PRIMARY range is the second definition…
      expect(source.slice(d.range[0], d.range[1])).toBe('g(n) = 2');
      // …and the note points at the first.
      expect(d.notes).toHaveLength(1);
      expect(d.notes![0].message).toContain('first defined here');
      expect(source.slice(d.notes![0].range![0], d.notes![0].range![1])).toBe(
        'g(n) = 1'
      );
    });

    test('renaming the parameter is still the same clause statically', () => {
      // The domain test is TYPE-level, not syntactic — which is why this tier
      // needs the canonicalized literal rather than the raw AST.
      expect(
        codes(checkSource('g(n) = 1\ng(m) = 2\ng(5)').diagnostics)
      ).toEqual(['function-redefinition']);
    });

    test('an annotated duplicate, and a distinct annotation that is not one', () => {
      expect(
        codes(checkSource('p(n: integer)=1\np(m: integer)=2\np(1)').diagnostics)
      ).toEqual(['function-redefinition']);
      expect(
        codes(checkSource('p(n: integer)=1\np(s: string)=2\np(1)').diagnostics)
      ).toEqual([]);
    });

    test('clause ADDITION passes the static tier clean', () => {
      expect(
        codes(
          checkSource('f(0)=1\nf(1)=1\nf(n)=f(n-1)+f(n-2)\nf(10)').diagnostics
        )
      ).toEqual([]);
      expect(
        codes(checkSource('h(0)=1\nh(n)=n\nh(a,b)=a+b\nh(3,4)').diagnostics)
      ).toEqual([]);
      expect(
        codes(
          checkSource(
            'mode("fast")=1\nmode("slow")=2\nmode(s: string)=0\nmode("slow")'
          ).diagnostics
        )
      ).toEqual([]);
    });

    test('the collector is pass-local: two separate programs are not a redefinition', () => {
      expect(codes(checkSource('q(n) = 1').diagnostics)).toEqual([]);
      expect(codes(checkSource('q(n) = 2').diagnostics)).toEqual([]);
    });

    test('three definitions of one clause report twice, both against the first', () => {
      const source = 'g(n)=1\ng(n)=2\ng(n)=3\ng(5)';
      const { diagnostics } = checkSource(source);
      expect(codes(diagnostics)).toEqual([
        'function-redefinition',
        'function-redefinition',
      ]);
      // A refused clause never becomes a "first definition", so both reports
      // point at the one statement that did define the clause.
      for (const d of diagnostics)
        expect(source.slice(d.notes![0].range![0], d.notes![0].range![1])).toBe(
          'g(n)=1'
        );
    });

    test('a GENERIC function is left to the single-clause rule', () => {
      // Rule G2 refuses a second clause on a generic definition as
      // `generic-clause-unsupported`, and the static tier reports it with that
      // code, not as a redefinition, which names a different problem.
      const source =
        'function id<T>(x: T) -> T { x }\nfunction id<T>(y: T) -> T { y }\nid(1)';
      const { diagnostics } = checkSource(source);
      expect(diagnostics.map((d) => d.code)).toEqual([
        'generic-clause-unsupported',
      ]);
    });

    test('the SAME diagnostic arrives through the `executeEpsil` pre-pass', () => {
      const ce = new ComputeEngine();
      const { diagnostics } = executeEpsil(ce, 'g(n)=1\ng(n)=2\ng(5)');
      expect(
        diagnostics.filter((d) => codes([d])[0] === 'function-redefinition')
      ).toHaveLength(1);
    });

    test('the static pass leaves no residue: a second check reports the same', () => {
      const ce = new ComputeEngine();
      const source = 'g(n)=1\ng(n)=2\ng(5)';
      expect(codes(staticCheck(ce, source))).toEqual(['function-redefinition']);
      expect(codes(staticCheck(ce, source))).toEqual(['function-redefinition']);
    });
  });

  describe('clause provenance follows canonical Program order', () => {
    test('an assignment runs after a refused duplicate clause', () => {
      // Both function declarations precede the ordinary assignment. The second
      // clause is refused; the assignment then installs the final function value.
      const source = 'f(n) = 1\nf = (x => 42)\nf(m) = 2\nf(0)';
      const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
      expect(codes(diagnostics)).toEqual(['function-redefinition']);
      expect(value.toString()).toBe('42');
      expect(
        source.slice(diagnostics[0].range[0], diagnostics[0].range[1])
      ).toBe('f(m) = 2');
      const firstSite = diagnostics[0].notes![0].range!;
      expect(source.slice(firstSite[0], firstSite[1])).toBe('f(n) = 1');
      expect(codes(checkSource(source).diagnostics)).toEqual([
        'function-redefinition',
      ]);
    });

    test('a textually later duplicate does not overwrite the ordinary assignment', () => {
      const source = 'g(n) = 1\ng = x => 2\ng(n) = 3\ng(9)';
      const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
      expect(codes(diagnostics)).toEqual(['function-redefinition']);
      expect(
        source.slice(diagnostics[0].range[0], diagnostics[0].range[1])
      ).toBe('g(n) = 3');
      expect(value.toString()).toBe('2');
    });

    test('a refused duplicate does not disable the static tier for later units', () => {
      // The canonicalization-time "install skipped" marker is sticky for the
      // life of the definition record, and the static collector consults it. A
      // redefinition refusal must NOT set it: the earlier clause is still
      // installed and valid, so there is no divergence to protect against.
      // Marking made one duplicate poison the name forever — the next cell
      // silently lost the diagnostic it was promised.
      const ce = new ComputeEngine();
      executeEpsil(ce, 'g(n)=1\ng(m)=2');
      const later = executeEpsil(ce, 'g(a)=10\ng(b)=20\ng(1)');
      expect(codes(later.diagnostics)).toContain('function-redefinition');
    });
  });

  describe('in a function body or a block', () => {
    // In a body or a block, a function statement declares a local, a
    // variable that holds the function. A second definition of the name is
    // a second declaration, `variable-redeclaration`, whatever its parameter
    // domain: the block refuses it when it is canonicalized, the static pass
    // reports it before the program runs, and a function whose body has it
    // is not defined.
    const run = (source: string) => {
      const r = executeEpsil(new ComputeEngine(), source);
      return { value: r.value.json, codes: codes(r.diagnostics) };
    };
    const staticCodes = (source: string) =>
      checkSource(source).diagnostics.map((d) =>
        Array.isArray(d.message) && d.message[0] === 'static-type-error'
          ? d.message[3]
          : codes([d])[0]
      );

    test('a second clause with the same parameters in a body is reported', () => {
      const source =
        'function g(a) {\n  f(y) := y + 1\n  f(x) := x + 3\n  f(a)\n}\n[g(5), g(6)]';
      expect(staticCodes(source)).toEqual(['variable-redeclaration']);
      const r = run(source);
      // The canonical refusal is reported once, before execution.
      expect(r.codes).toEqual(['static-type-error']);
      // `g` is not defined, so each call stays unevaluated.
      expect(r.value).toEqual(['List', ['g', 5], ['g', 6]]);
    });

    test('the same parameter types under other names, and a declared signature', () => {
      expect(
        staticCodes(
          'function g() {\n  f(n: integer) = 1\n  f(m: integer) = 2\n  f(0)\n}\ng()'
        )
      ).toEqual(['variable-redeclaration']);
      expect(
        staticCodes(
          'function g() {\n  let f: (integer) -> integer\n  f(n) = 1\n  f(m) = 2\n  f(0)\n}\ng()'
        )
      ).toContain('variable-redeclaration');
    });

    test('in a block of a conditional, the block is the error', () => {
      const source =
        'if (true) {\n  f(y) := y + 1\n  f(x) := x + 3\n  f(5)\n} else { 0 }';
      expect(staticCodes(source)).toEqual(['variable-redeclaration']);
      expect((run(source).value as unknown[]).slice(0, 2)).toEqual([
        'Error',
        ['ErrorCode', "'variable-redeclaration'", "'f'"],
      ]);
    });

    test('clauses with distinct parameter domains are two declarations too', () => {
      const sources: [string, unknown][] = [
        [
          'function g() {\n  f(x) = 1\n  f(x, y) = 2\n  f(0) + f(0, 0)\n}\ng()',
          3,
        ],
        [
          'function g() {\n  f(x: integer) = 1\n  f(x: string) = 2\n  f(0) + f("a")\n}\ng()',
          3,
        ],
        [
          'function fib(n) {\n  function f(0) { 0 }\n  function f(1) { 1 }\n  function f(k) { f(k - 1) + f(k - 2) }\n  f(n)\n}\nfib(10)',
          55,
        ],
      ];
      for (const [source] of sources)
        expect(staticCodes(source)).toContain('variable-redeclaration');
    });

    test('a statement that runs more than once is not a redefinition', () => {
      const source =
        'function g() {\n  let s = 0\n  for i in 1..3 {\n    h(x) = x + i\n    s += h(0)\n  }\n  s\n}\ng()';
      expect(staticCodes(source)).toEqual([]);
      expect(run(source)).toEqual({ value: 6, codes: [] });
    });

    test('an assignment between the clauses does not make the second one valid', () => {
      const source =
        'function g() {\n  f(n) = 1\n  f = (x) => 42\n  f(m) = 2\n  f(0)\n}\ng()';
      expect(staticCodes(source)).toEqual(['variable-redeclaration']);
    });

    test('a nested block and an outer function shadow, and are not redefinitions', () => {
      const nested =
        'function g() {\n  f(n) = 1\n  if (true) {\n    f(m) = 2\n    f(0)\n  } else { f(0) }\n}\ng()';
      expect(staticCodes(nested)).toEqual([]);
      expect(run(nested)).toEqual({ value: 2, codes: [] });
      const outer =
        'f(x) = 1\nfunction g() {\n  f(x) = 2\n  f(0)\n}\n[g(), f(0)]';
      expect(staticCodes(outer)).toEqual([]);
      expect(run(outer)).toEqual({ value: ['List', 2, 1], codes: [] });
    });

    test('a declaration without a value between the clauses keeps them', () => {
      // `let f: …` states a signature and replaces no clause.
      const source =
        'function g() {\n  f(n: integer) = 1\n  let f: (integer) -> integer\n  f(m: integer) = 2\n  f(0)\n}\ng()';
      expect(staticCodes(source)).toContain('variable-redeclaration');
    });

    test('on the host route, a second clause in a nested block is a second declaration', () => {
      const ce = new ComputeEngine();
      const nested = ce.box([
        'Block',
        [
          'If',
          'True',
          [
            'Block',
            ['DefineFunction', 'f', ['Function', 1, 'x']],
            ['DefineFunction', 'f', ['Function', 2, 'y']],
            ['f', 0],
          ],
          0,
        ],
      ] as never);
      expect(JSON.stringify(nested.evaluate().json)).toContain(
        'variable-redeclaration'
      );
    });
  });

  describe('the host route is exempt', () => {
    test('a box-route definition replaces freely, with no batch to collide in', () => {
      const ce = new ComputeEngine();
      const clause = (body: unknown, param: unknown) =>
        ['Function', body, param] as never;
      ce.box(['DefineFunction', 'z', clause(1, 'n')] as never).evaluate();
      ce.box([
        'DefineFunction',
        'z',
        clause(['Add', 'n', 100], 'n'),
      ] as never).evaluate();
      expect(
        ce
          .box(['z', 5] as never)
          .evaluate()
          .toString()
      ).toBe('105');
    });
  });
});

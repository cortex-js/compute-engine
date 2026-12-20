import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

describe.each([false, true])('text membership, folding %s', (constantFold) => {
  const options = { fallback: false, constantFold };
  const ce = new ComputeEngine();
  ce.jit = 'off';
  ce.declare('s', 'string');
  ce.declare('needle', 'string');
  ce.declare('names', 'list<string>');

  test.each(['Element', 'Contains'])('%s compares whole clusters', (op) => {
    const expr = (s: string, needle: string) =>
      ce.expr(op === 'Element' ? [op, needle, s] : [op, s, needle]);
    const f = compile(expr('s', 'needle'), options);
    for (const [s, needle, expected] of [
      ['ab', 'ab', false],
      ['ab', 'a', true],
      ['', '', false],
      ['👩‍🔬', '👩', false],
      ['👩‍🔬', '👩‍🔬', true],
      ['café', 'e\u0301', true],
      ['🇺🇸', '🇺', false],
    ] as const) {
      expect(expr(`'${s}'`, `'${needle}'`).evaluate().symbol).toBe(
        expected ? 'True' : 'False'
      );
      expect(f.run!({ s, needle })).toBe(expected);
    }
  });

  test('a list can contain a multi-cluster string or an empty string', () => {
    const f = compile(ce.expr(['Element', 'needle', 'names']), options);
    const names = ['alpha', '', 'cafe\u0301'];
    for (const needle of ['alpha', '', 'café', 'a']) {
      const call = ce.expr([
        'Element',
        { str: needle },
        ['List', ...names.map((str) => ({ str }))],
      ]);
      expect(f.run!({ names, needle })).toBe(call.evaluate().symbol === 'True');
    }
  });

  test('characters and strings share equality for search', () => {
    const chars = ['Characters', 's'] as [string, string];
    const member = compile(ce.expr(['Element', 'needle', chars]), options);
    const index = compile(ce.expr(['IndexOf', chars, 'needle']), options);
    const cases = [['é', 2], ['aé', 0], ['a', 1]] as const;
    for (const [needle, position] of cases) {
      const args = { s: 'ae\u0301é', needle };
      expect(member.run!(args)).toBe(position !== 0);
      expect(index.run!(args)).toBe(position);
    }
  });

  test('the Monkey lexer returns the complete token stream', () => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    const app = readFileSync('test/epsil/applications/monkey-interpreter.epsil', 'utf8');
    const { diagnostics } = executeEpsil(
      engine,
      app.slice(app.indexOf('type token'), app.indexOf('type node ='))
    );
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    engine.declare('input', 'string');
    const lexer = compile(engine.function('tokenize', [engine.symbol('input')]), options);
    for (const input of [
      '', 'abc2', 'let a_2 = 42;\nif(a_2!=0){return "👨‍👧";}',
      '==!_9 🦊', '"', '"abc', '""', '==\t != >= +::[]', 'a9Z_\r\nb',
      'let f = fn(a) { fn(b) {a+b} }; f(3)(4);',
    ]) {
      const expected = engine.function('tokenize', [engine.string(input)]).evaluate();
      const tokens = lexer.run!({ input });
      expect(['List', ...tokens.map(({ kind, text }: { kind: string; text: string }) =>
        engine.function('token', [engine.string(kind), engine.string(text)]).json
      )]).toEqual(expected.json);
    }
  });

  test('literal characters keep their positions and grapheme boundaries', () => {
    const accent = ce.character('é');
    const list = ce.function('List', [ce.character('👨‍👧'), accent, accent]);
    const find = compile(ce.function('IndexOf', [list, ce.symbol('needle')]), options);
    expect(find.run!({ needle: 'e\u0301' })).toBe(2);
    expect(find.run!({ needle: '👨' })).toBe(0);
    const member = compile(ce.function('Element', [accent, ce.symbol('s')]), options);
    expect(member.run!({ s: 'cafe\u0301' })).toBe(true);
    expect(() => compile(accent, options)).toThrow();
  });

  test('a local character can be rendered and searched in a saved alphabet', () => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    const { diagnostics } = executeEpsil(engine, `
      const alphabet = characters("ab")
      function label(s: string, i: integer) {
        let c = characters(s)[i]
        (String(c), indexOf(alphabet, c))
      }
    `);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    engine.declare('source', 'string');
    engine.declare('pos', 'integer');
    const code = compile(
      engine.function('label', [engine.symbol('source'), engine.symbol('pos')]),
      options
    );
    expect(code.run!({ source: 'ab', pos: -1 })).toEqual(['b', 2]);
    expect(code.run!({ source: 'ab', pos: 3 })).toEqual(['missing', 0]);
  });

  test('rendering an indexed character handles an absent position', () => {
    const engine = new ComputeEngine();
    engine.declare('source', 'string');
    engine.declare('i', 'integer');
    const c = engine.expr(['At', ['Characters', 'source'], 'i']);
    for (const suffix of [[], [engine.string('=')]]) {
      const f = compile(engine.function('String', [c, ...suffix]), options);
      for (const i of [0, 1, 2, -1]) {
        const call = engine.function('String', [
          engine.expr(['At', ['Characters', "'👨‍👧'"], i]), ...suffix,
        ]);
        expect(f.run!({ source: '👨‍👧', i })).toBe(call.evaluate().string);
      }
    }
  });

  test('join a range in order and normalize across element boundaries', () => {
    const engine = new ComputeEngine();
    engine.declare('xs', 'list<string>');
    engine.declare('i', 'integer');
    engine.declare('j', 'integer');
    const join = engine.expr(['StringJoin', ['At', 'xs', ['Range', 'i', 'j', 1]]]);
    const code = compile(join, options);
    // The fused read uses machine indexes and is specific to default JavaScript.
    expect(() => compile(join, { ...options, mode: 'bigint' })).toThrow();
    expect(() => compile(join, { ...options, to: 'interval-js' })).toThrow();
    const xs = ['A', 'e', '\u0301'];
    expect(code.run!({ xs, i: -2, j: -1 })).toBe('é');
    expect(code.run!({ xs, i: 2, j: 1 })).toBe('');
    expect(() => code.run!({ xs, i: 1, j: 4 })).toThrow(RangeError);
  });

  test('the application cursor stops at a non-space or the end', () => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    const source = readFileSync(
      'test/epsil/applications/text-and-data.epsil',
      'utf8'
    );
    const start = source.indexOf('type Cursor');
    const end = source.indexOf('function expect(', start);
    const { diagnostics } = executeEpsil(
      engine,
      source.slice(start, end) + `
        function cursor(s: string) { Cursor(cs: characters(s), pos: 1) }
        function position(c: Cursor) { c.pos }
      `
    );
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    for (const [text, expected] of [
      ['', 1],
      ['x', 1],
      [' \t\nx', 4],
      ['\r ', 3],
      ['  👩‍🔬', 3],
    ] as const) {
      const cursor = () =>
        engine.function('cursor', [engine.string(text)]).evaluate();
      const actual = cursor();
      const ref = cursor();
      const f = compile(engine.function('skipSpace', [actual]), options);
      expect(f.freeSymbols).toEqual([]);
      for (let i = 0; i < 2; i++) {
        const result = engine.function('skipSpace', [ref]).evaluate();
        expect(result.symbol).toBe('Nothing');
        expect(f.run!({})).toBeNaN();
        expect(engine.function('position', [ref]).evaluate().re).toBe(expected);
        const pos = engine.function('position', [actual]).evaluate();
        expect(pos.re).toBe(expected);
      }
    }
  });

  test('an effectful list search declines without writing the object', () => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    const { value, diagnostics } = executeEpsil(engine, `
      type Counter = object{n: integer}
      function pick(c: Counter) { c.n = c.n + 1; "x" }
      function findName(c: Counter) { "x" in ["x", pick(c)] }
      Counter(n: 0)
    `);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const call = engine.function('findName', [value]);
    expect(() => compile(call, options)).toThrow(/string search with an effect/);
    expect(value.toString()).toBe('Counter(n: 0)');
  });
});

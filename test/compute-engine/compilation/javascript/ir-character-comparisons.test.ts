import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

describe.each([false, true])('character arguments, folding %s', (constantFold) => {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const options = { fallback: false, constantFold };

  test('the pattern matcher compares an indexed character in a loop', () => {
    const source = readFileSync(
      'test/epsil/applications/search-and-puzzles.epsil',
      'utf8'
    );
    const start = source.indexOf('function matchHere(');
    const end = source.indexOf('// The answers of Python', start);
    const { diagnostics } = executeEpsil(ce, source.slice(start, end));
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    ce.declare('pattern', 'string');
    ce.declare('subject', 'string');
    const f = compile(ce.expr(['regexMatch', 'pattern', 'subject']), options);
    for (const [pattern, subject] of [
      ['ab*c', 'abbbc'],
      ['^a*$', 'aab'],
      ['^a*$', ''],
      ['a.*z', 'xxa👩‍🔬z'],
      ['^é*$', 'e\u0301é'],
    ]) {
      const call = ce.function('regexMatch', [
        ce.string(pattern),
        ce.string(subject),
      ]);
      expect(f.run!({ pattern, subject })).toBe(call.evaluate().symbol === 'True');
    }
    const star = ce.function('matchStar', [
      ce.character('b'),
      ce.string('ab*c'),
      ce.number(4),
      ce.string('abbbc'),
      ce.number(2),
    ]);
    expect(star.evaluate().symbol).toBe('True');
    expect(compile(star, options).run!({})).toBe(true);
  });

  test('inequality can read a character, but a second use can expose its type', () => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    engine.declare('isCharHost', {
      signature: '(any) -> boolean',
      pure: false,
      evaluate: ([x]) => x._kind === 'character' ? engine.True : engine.False,
    });
    const { diagnostics } = executeEpsil(engine, `
      function different(c) { c != "é" }
      function plain(c) { c }
      function both(c) { c != "x" and isCharHost(c) }
      function echoChar(c) { c if c != "x" else "x" }
      function sizeIf(c) { length(c) if c != "x" else 0 }
    `);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    engine.declare('s', 'string');
    const indexed = engine.expr(['At', 's', 1]);
    const compare = compile(engine.function('different', [indexed]), options);
    expect(compare.run!({ s: 'e\u0301' })).toBe(false);
    expect(compare.run!({ s: '👩‍🔬' })).toBe(true);
    for (const name of ['plain', 'both', 'echoChar', 'sizeIf']) {
      for (const arg of [indexed, engine.character('y')])
        expect(() => compile(engine.function(name, [arg]), options))
          .toThrow(/Could not compile/);
    }
  });
});

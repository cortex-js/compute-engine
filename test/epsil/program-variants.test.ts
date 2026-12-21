import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileCell } from '../../src/epsil/compile-cell.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { ProgramFrame } from '../../src/epsil/program-frame.js';

const reading = `type reading = fixedV(v: real) | shiftV(v: real) | emptyV
function readValue(s: reading) -> real {
  match s {
    fixedV(k) => k
    shiftV(k) => 2*k
    emptyV() => 0
  }
}
`;
const factory = `function makeValue(v: real) -> reading {
  if v > 0 { fixedV(v) } else { shiftV(v) }
}
`;
const inputs = { offset: 'real' } as const;

function program(source: string) {
  const result = compileEpsil(source, { inputs });
  if (result.kind !== 'compiled') throw Error(result.message);
  return result.program;
}

describe('Standalone sum types', () => {
  test('the Huffman weight helper handles both constructors', () => {
    const file = readFileSync(
      join(__dirname, 'applications/compression-codecs.epsil'),
      'utf8'
    );
    const definition = file.match(/^type htree = [^]*?^}/m)?.[0];
    if (!definition) throw Error('Expected htree and weight');
    const compiled = program(`${definition}
let a = leaf(1, 2)
let b = leaf(2, 5)
weight(a) + weight(branch(a, b, 7))`);
    expect(compiled.services).toEqual([]);
    expect(compiled.link().run({ offset: 0 })).toBe(9);
  });

  test('identical payload shapes retain their tags across calls', () => {
    const compiled = program(
      reading +
        factory +
        `let p: reading = makeValue(offset)
print(readValue(p))
readValue(emptyV()) + readValue(makeValue(-offset))`
    );
    expect(compiled.code).not.toMatch(/DeclareSumType|reading/);
    expect(compiled.code).toContain('_tag');
    const print = jest.fn();
    const entry = compiled.link({ print });
    expect(print).not.toHaveBeenCalled();
    expect(entry.run({ offset: 3 })).toBe(-6);
    expect(entry.run({ offset: -4 })).toBe(4);
    expect(print.mock.calls).toEqual([[3], [-8]]);
  });

  test('a guard sees the matched payload and can fall through', () => {
    const entry = program(
      reading +
        `match fixedV(offset) {
      fixedV(k) if k > 0 => k
      _ => 0
    }`
    ).link();
    expect(entry.run({ offset: 3 })).toBe(3);
    expect(entry.run({ offset: -4 })).toBe(0);
  });

  test.each([
    'readValue(fixedV())',
    'readValue(fixedV("text"))',
    'readValue(offset)',
    'let bad = fixedV("text")\n4',
  ])('rejects a static error before entry in %s', (body) => {
    expect(compileEpsil(reading + body, { inputs }).kind).toBe('invalid');
  });

  test.each([
    reading + 'readValue(unknownV(offset))',
    reading + 'let constructor = fixedV\n4',
    reading + 'fixedV(offset)',
    reading.replace('fixedV(k)', 'fixedV(k,m)') + 'readValue(emptyV())',
    reading.replace('2*k', 'tan(k)') + 'readValue(emptyV())',
    reading.replace('2*k', 'offset') + 'readValue(emptyV())',
  ])('declines an unsupported use in %s', (source) => {
    expect(compileEpsil(source, { inputs }).kind).toBe('declined');
  });

  test('a host input cannot become a constructor', () => {
    const result = compileEpsil(reading + 'readValue(emptyV())', {
      inputs: { fixedV: 'real' },
    });
    expect(result.kind).not.toBe('compiled');
  });

  test('cell publication still declines a sum declaration', () => {
    const result = compileCell(
      reading + 'readValue(emptyV())',
      new ProgramFrame()
    );
    expect(result.kind).toBe('declined');
  });
});

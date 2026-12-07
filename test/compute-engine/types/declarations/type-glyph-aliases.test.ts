import { ComputeEngine } from '../../../../src/compute-engine';

// The double-struck letters are input spellings of the primitive number
// types: `ℝ` is `real`, `ℤ` `integer`, `ℚ` `rational`, `ℂ` `complex`, and `ℕ`
// the ranged `integer<0..>`. They are normalized in the type parser, so a
// glyph never reaches a `Type` node and serializes back as the ASCII name.

describe('DOUBLE-STRUCK TYPE GLYPHS', () => {
  test('a declaration accepts a glyph type string', () => {
    const ce = new ComputeEngine();
    ce.declare('r', 'ℝ');
    ce.declare('n', 'ℕ');
    expect(ce.box('r').type.toString()).toBe('real');
    expect(ce.box('n').type.toString()).toBe('integer<0..>');
  });
});

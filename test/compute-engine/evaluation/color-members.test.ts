import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import { parseType } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';
import {
  COLOR_FIELD_NAMES,
  COLOR_MEMBERS,
  colorFunctionMemberSignature,
} from '../../../src/compute-engine/library/colors';
import { epsilCompletions } from '../../../src/epsil/completion';
import { checkEpsil } from '../../../src/epsil/check-epsil';
import { BUILT_IN_FUNCTION_MEMBERS } from '../../../src/compute-engine/boxed-expression/definition-guards';
import {
  executeEpsil,
  executeEpsilAsync,
} from '../../../src/epsil/execute-epsil';
import { expectTypeBetween } from '../../utils';

//
// The built-in members of the type `color` (CE-1952, stage 1 of
// `docs/plans/2026-11-28-ce1952-color-fields-and-cell.md`): the fields
// `r`, `g`, `b` (sRGB), `l`, `c`, `h` (OKLCh), `alpha` and `hex`, the
// functions `matches` and `update`, the equality of two colors, the
// constructor `Rgb255`, and `Color` of a string in the space of the string.
//

/** The value of the Epsil program `source` on a new engine. */
function value(source: string): Expression {
  const ce = new ComputeEngine();
  const result = executeEpsil(ce, source);
  if (result.value === undefined) throw new Error(`no value: ${source}`);
  return result.value;
}

/** The value of `source`, as a string. */
function run(source: string): string {
  return value(source).toString();
}

/** The Boolean that `source` evaluates to: `True` or `False`. */
function truth(source: string): string {
  const result = value(source);
  if (result.json !== 'True' && result.json !== 'False')
    throw new Error(`${source} is ${result.toString()}`);
  return result.json;
}

/** The number that `source` evaluates to. */
function num(source: string): number {
  return value(source).re;
}

/** The codes of the static diagnostics of `source`. */
function staticCodes(source: string): (string | undefined)[] {
  return checkEpsil(new ComputeEngine(), source).diagnostics.map((d) => d.code);
}

describe('THE FIELDS OF A COLOR', () => {
  test('r, g, b are the sRGB channels, from 0 to 1', () => {
    expect(run('rgb(1, 0.5, 0).r')).toBe('1');
    expect(run('rgb(1, 0.5, 0).g')).toBe('0.5');
    expect(run('rgb(1, 0.5, 0).b')).toBe('0');
    expect(num('hsl(0, 1, 0.5).r')).toBeCloseTo(1, 12);
    expect(num('hsv(120, 1, 1).g')).toBeCloseTo(1, 12);
    expect(
      num(
        'oklab(0.6279553606145516, 0.22486306106597398, 0.1258462985307351).r'
      )
    ).toBeCloseTo(1, 9);
  });

  test('l, c, h are the OKLCh channels', () => {
    expect(run('oklch(0.7, 0.15, 30).l')).toBe('0.7');
    expect(run('oklch(0.7, 0.15, 30).c')).toBe('0.15');
    expect(run('oklch(0.7, 0.15, 30).h')).toBe('30');
    expect(num('rgb(1, 0, 0).l')).toBeCloseTo(0.6279553606, 9);
    expect(num('rgb(1, 0, 0).c')).toBeCloseTo(0.2576833077, 9);
    expect(num('hsl(0, 1, 0.5).h')).toBeCloseTo(29.2338852, 6);
    // The lightness of an OKLab color is its OKLCh lightness.
    expect(run('oklab(0.5, 0.1, 0.1).l')).toBe('0.5');
    expect(num('oklab(0.5, 0.1, 0.1).c')).toBeCloseTo(Math.hypot(0.1, 0.1), 12);
    expect(num('oklab(0.5, 0.1, 0.1).h')).toBeCloseTo(45, 9);
  });

  test('alpha is 1 for a color with no alpha', () => {
    expect(run('rgb(1, 0, 0).alpha')).toBe('1');
    expect(run('rgb(1, 0, 0, 0.5).alpha')).toBe('0.5');
    expect(run('oklch(0.7, 0.15, 30, 1/4).alpha')).toBe('1/4');
  });

  test('hex is the string of colorToString', () => {
    expect(run('rgb(1, 0.5, 0).hex')).toBe('"#ff8000"');
    expect(run('rgb(1, 0, 0, 0.5).hex')).toBe('"#ff000080"');
    expect(run('oklch(0.7, 0.15, 30).hex')).toBe(
      run('colorToString(oklch(0.7, 0.15, 30))')
    );
  });

  test('a field of the space of the color is the channel as written', () => {
    expect(run('rgb(1/3, 0, 0).r')).toBe('1/3');
    expect(run('rgb(sqrt(2)/2, 0, 0).r')).toBe(run('sqrt(2)/2'));
    expect(run('oklch(1/2, 1/8, 30).c')).toBe('1/8');
    // A field of another space is a machine number.
    expect(value('rgb(1/3, 0, 0).l').json).toEqual(expect.any(Number));
  });

  test('a color outside the sRGB gamut gives its channels as they are', () => {
    expect(num('oklch(0.7, 0.4, 30).r')).toBeCloseTo(1.3196469238, 9);
    expect(num('oklch(0.7, 0.4, 30).g')).toBeLessThan(0);
    expect(run('rgb(2, -1, 0).r')).toBe('2');
  });

  test('the hue of a gray is 0', () => {
    // The conversion gives the hue 89.88 of a chroma of 2e-8.
    expect(num('rgb(0.5, 0.5, 0.5).c')).toBeLessThan(1e-6);
    expect(run('rgb(0.5, 0.5, 0.5).h')).toBe('0');
    expect(run('color("#808080").h')).toBe('0');
    expect(run('oklch(0.5, 0, 77).h')).toBe('0');
    // A chroma at the threshold is not a gray.
    expect(run('oklch(0.5, 0.000001, 77).h')).toBe('77');
  });

  test('the hue is in [0, 360)', () => {
    expect(num('oklch(0.7, 0.1, 400).h')).toBe(40);
    expect(num('oklch(0.7, 0.1, -30).h')).toBe(330);
    expect(run('oklch(0.7, 0.1, 359).h')).toBe('359');
  });

  test('a field of a color with a channel that has no value stays unevaluated', () => {
    expect(run('rgb(x, 0, 0).r')).toBe('Field(Rgb(x, 0, 0), "r")');
    expect(run('rgb(x, 0, 0).g')).toBe('Field(Rgb(x, 0, 0), "g")');
    expect(run('rgb(1, 0, 0, x).l')).toBe('Field(Rgb(1, 0, 0, x), "l")');
    expect(run('let x = 0.25\nrgb(x, 0, 0).r')).toBe('0.25');
  });

  test('a NaN channel gives NaN in another space', () => {
    expect(num('rgb(NaN, 0, 0).r')).toBeNaN();
    expect(num('rgb(NaN, 0, 0).l')).toBeNaN();
    expect(num('oklch(NaN, 0.1, 30).g')).toBeNaN();
  });

  test('the static type of a field is real, and string for hex', () => {
    const ce = new ComputeEngine();
    ce.declare('k', 'color');
    for (const name of COLOR_FIELD_NAMES) {
      const field = ce.box(['Field', 'k', { str: name }]);
      expectTypeBetween(field, { atMost: name === 'hex' ? 'string' : 'real' });
      // A color with no value: the read stays unevaluated.
      expect(field.evaluate().operator).toBe('Field');
    }
    expect(
      staticCodes('let c: color = rgb(1, 0, 0)\nlet s: string = c.r')
    ).toEqual(['incompatible-type']);
    expect(
      staticCodes(
        'let c: color = rgb(1, 0, 0)\nlet x: real = c.l\nlet s: string = c.hex\nx'
      )
    ).toEqual([]);
  });

  test('a name known only at evaluation selects the field', () => {
    const ce = new ComputeEngine();
    ce.declare('k', 'color');
    ce.declare('s', 'string');
    const field = ce.box(['Field', 'k', 's']);
    // Which member is read is not known: the read has no error type.
    expect(field.isValid).toBe(true);
    expect(field.type.toString()).toBe('unknown');
    expect(run('let c: color = rgb(1, 0.5, 0)\nlet s = "g"\nField(c, s)')).toBe(
      '0.5'
    );
  });

  test('a name that is not a member is refused before the program runs', () => {
    expect(staticCodes('let c: color = rgb(1, 0, 0)\nc.zz')).toEqual([
      'unknown-field',
    ]);
    expect(run('rgb(1, 0, 0).zz')).toBe(
      'Error(ErrorCode("unknown-field", "zz", "r, g, b, l, c, h, alpha, hex"), "Rgb(1, 0, 0)")'
    );
    // The receiver has no static type: the read is refused when it runs.
    expect(run('let f = c => c.zz\nf(rgb(1, 0, 0))')).toBe(
      'Error(ErrorCode("unknown-field", "zz", "r, g, b, l, c, h, alpha, hex"), "Rgb(1, 0, 0)")'
    );
  });

  test('a field is read on a receiver with no static type', () => {
    expect(num('let f = c => c.r + c.l\nf(rgb(1, 0, 0))')).toBeCloseTo(
      1.6279553606,
      9
    );
    expect(run('function f(c: color) { c.g }\nf(rgb(0, 1/4, 0))')).toBe('1/4');
  });

  test('the MathJSON form is Field(color, name)', () => {
    const ce = new ComputeEngine();
    expect(
      ce.box(['Field', ['Rgb', 1, 0.5, 0], { str: 'g' }]).evaluate().json
    ).toBe(0.5);
    expect(
      ce.box(['Field', ['Hsl', 0, 1, 0.5], { str: 'hex' }]).evaluate().json
    ).toBe("'#ff0000'");
  });

  // The acceptance property of the plan: the fields are the channels of
  // `ColorToColorspace`. That operator scales an sRGB channel by 255 and
  // back, so the two agree to a rounding of the last digits, not bit for bit.
  test.each([
    ['Rgb', 0.1, 0.3, 0.7],
    ['Rgb', 1.2, -0.1, 0.5],
    ['Hsl', 200, 0.6, 0.4],
    ['Hsl', 30, 1, 0.5],
    ['Hsv', 310, 0.8, 0.9],
    ['Oklab', 0.6, 0.1, -0.12],
    ['Oklch', 0.7, 0.15, 30],
    ['Oklch', 0.7, 0.4, 30],
    ['Oklch', 0.4, 0.1, 250],
  ] as const)(
    'the fields of %s(%p, %p, %p) are its sRGB and OKLCh channels',
    (...color) => {
      const ce = new ComputeEngine();
      const field = (name: string): number =>
        ce.box(['Field', [...color], { str: name }]).evaluate().re;
      const channels = (space: string): number[] =>
        ce
          .box(['ColorToColorspace', [...color], { str: space }])
          .evaluate()
          .ops!.map((x) => x.re);
      const srgb = channels('rgb');
      expect(field('r')).toBeCloseTo(srgb[0], 12);
      expect(field('g')).toBeCloseTo(srgb[1], 12);
      expect(field('b')).toBeCloseTo(srgb[2], 12);
      const oklch = channels('oklch');
      expect(field('l')).toBe(oklch[0]);
      expect(field('c')).toBe(oklch[1]);
      expect(field('h')).toBe(oklch[2]);
    }
  );
});

describe('UPDATE OF A COLOR', () => {
  test('l, c, h give an Oklch color', () => {
    expect(value('rgb(1, 0, 0).update({l: 0.8})').json).toEqual([
      'Oklch',
      0.8,
      0.25768330773615683,
      29.2338851923426,
    ]);
    expect(num('rgb(1, 0, 0).update({l: 0.8}).l')).toBe(0.8);
    expect(run('oklch(0.7, 0.15, 30).update({h: 120, c: 1/10})')).toBe(
      'Oklch(0.7, 1/10, 120)'
    );
  });

  test('r, g, b give an Rgb color', () => {
    expect(run('rgb(1/3, 0, 0).update({g: 1/2})')).toBe('Rgb(1/3, 1/2, 0)');
    const updated = value('hsl(0, 1, 0.5).update({b: 1})');
    expect(updated.operator).toBe('Rgb');
    expect(updated.ops![0].re).toBeCloseTo(1, 12);
    expect(updated.ops![1].re).toBeCloseTo(0, 12);
    expect(updated.ops![2].re).toBe(1);
  });

  test('alpha alone keeps the space of the color', () => {
    expect(run('rgb(1, 0, 0).update({alpha: 0.5})')).toBe('Rgb(1, 0, 0, 0.5)');
    expect(run('hsl(0, 1, 0.5).update({alpha: 0.5})')).toBe(
      'Hsl(0, 1, 0.5, 0.5)'
    );
    expect(num('rgb(1, 0, 0).update({alpha: 0.5}).r')).toBe(1);
  });

  test('alpha goes with either model, and the alpha of the color is kept', () => {
    expect(run('rgb(1, 0, 0).update({g: 1, alpha: 0.25})')).toBe(
      'Rgb(1, 1, 0, 0.25)'
    );
    expect(run('rgb(1, 0, 0, 0.5).update({b: 1})')).toBe('Rgb(1, 0, 1, 0.5)');
    expect(run('oklch(0.7, 0.1, 30, 0.5).update({l: 0.2})')).toBe(
      'Oklch(0.2, 0.1, 30, 0.5)'
    );
  });

  test('an alpha of 1 is left out of the result', () => {
    expect(run('rgb(1, 0, 0, 0.5).update({alpha: 1})')).toBe('Rgb(1, 0, 0)');
  });

  test('a gray takes the hue 0', () => {
    expect(value('rgb(0.5, 0.5, 0.5).update({c: 0.1})').ops![2].re).toBe(0);
  });

  test('keys of two models are an error', () => {
    expect(value('rgb(1, 0, 0).update({l: 0.8, r: 1})').json).toEqual([
      'Error',
      [
        'ErrorCode',
        "'expected-value'",
        "'the keys of one model: `r`, `g`, `b`, or `l`, `c`, `h`'",
      ],
      expect.anything(),
    ]);
  });

  test('a key that is not a channel is an error', () => {
    expect(value('rgb(1, 0, 0).update({hex: "#fff"})').operator).toBe('Error');
    expect(value('rgb(1, 0, 0).update({zz: 0.8})').json).toEqual([
      'Error',
      ['ErrorCode', "'unknown-field'", "'zz'", "'r, g, b, l, c, h, alpha'"],
      expect.anything(),
    ]);
  });

  test('a value that is not a number is an error', () => {
    expect(run('rgb(1, 0, 0).update({l: "a"})')).toBe(
      'Error(ErrorCode("incompatible-type", "number", "string"), "a")'
    );
    // A value with no value yet is kept.
    expect(value('rgb(1, 0, 0).update({l: x})').ops![0].toString()).toBe('x');
    // An argument that is not a dictionary is refused before the program
    // runs.
    expect(staticCodes('rgb(1, 0, 0).update(3)')).toEqual([
      'incompatible-type',
    ]);
  });

  // The type of the dictionary need not state its values: a function that
  // passes on its own `opts: dictionary` calls the member.
  test('a dictionary of no stated value type is accepted', () => {
    expect(
      run(`function recolor(c: color, opts: dictionary) { c.update(opts) }
recolor(rgb(1, 0, 0), {g: 1})`)
    ).toBe('Rgb(1, 1, 0)');
  });

  test('the update of a color with no value stays unevaluated', () => {
    const ce = new ComputeEngine();
    ce.declare('k', 'color');
    const update = ce.box([
      'MemberCall',
      'k',
      { str: 'update' },
      { dict: { l: 0.8 } },
    ]);
    expect(update.operator).toBe('ColorUpdate');
    expectTypeBetween(update, { atMost: 'color' });
    expect(update.evaluate().operator).toBe('ColorUpdate');
    // A channel with no value: a key of the space of the color needs no
    // conversion, a key of another space does.
    expect(run('rgb(x, 0, 0).update({g: 1})')).toBe('Rgb(x, 1, 0)');
    expect(value('rgb(x, 0, 0).update({l: 0.5})').operator).toBe('ColorUpdate');
  });

  test('an empty dictionary gives the color', () => {
    const ce = new ComputeEngine();
    expect(
      ce.box(['ColorUpdate', ['Hsl', 0, 1, 0.5], { dict: {} }]).evaluate().json
    ).toEqual(['Hsl', 0, 1, 0.5]);
  });
});

describe('MATCHES AND THE EQUALITY OF TWO COLORS', () => {
  test('matches compares each sRGB channel and the alpha', () => {
    expect(truth('rgb(1, 0, 0).matches(hsl(0, 1, 0.5), 0.01)')).toBe('True');
    expect(truth('rgb(1, 0, 0).matches(rgb(0.96, 0, 0), 0.05)')).toBe('True');
    expect(truth('rgb(1, 0, 0).matches(rgb(0.9, 0, 0), 0.05)')).toBe('False');
    expect(truth('rgb(1, 0, 0).matches(rgb(1, 0, 0, 0.5), 0.05)')).toBe(
      'False'
    );
    expect(truth('rgb(1, 0, 0, 0.5).matches(rgb(1, 0, 0, 0.52), 0.05)')).toBe(
      'True'
    );
    // A difference equal to the tolerance matches.
    expect(truth('rgb(0.5, 0, 0).matches(rgb(0.75, 0, 0), 0.25)')).toBe('True');
  });

  test('== is matches with a tolerance of 1e-6, and != its negation', () => {
    expect(truth('rgb(1, 0, 0) == color("#ff0000")')).toBe('True');
    expect(truth('rgb(1, 0, 0) == hsl(0, 1, 0.5)')).toBe('True');
    expect(truth('rgb(1, 0, 0) == color("#00ff00")')).toBe('False');
    expect(truth('rgb(1, 0, 0) == rgb(0, 1, 0)')).toBe('False');
    expect(truth('rgb(1, 0, 0) != rgb(0, 1, 0)')).toBe('True');
    expect(truth('rgb(1, 0, 0) != hsl(0, 1, 0.5)')).toBe('False');
    expect(truth('rgb(1, 0, 0) == rgb(1, 0, 0)')).toBe('True');
    expect(truth('rgb(0.5, 0, 0) == rgb(0.5000005, 0, 0)')).toBe('True');
    expect(truth('rgb(0.5, 0, 0) == rgb(0.500002, 0, 0)')).toBe('False');
    // Two 8-bit colors one level apart are not equal.
    expect(truth('rgb255(128, 0, 0) == rgb255(129, 0, 0)')).toBe('False');
  });

  test('an if on the equality of two colors takes a branch', () => {
    expect(run('if rgb(1, 0, 0) == rgb(0, 1, 0) { 1 } else { 2 }')).toBe('2');
    expect(run('if rgb(1, 0, 0) == hsl(0, 1, 0.5) { 1 } else { 2 }')).toBe('1');
    expect(run('if rgb(1, 0, 0) == color("#ff0000") { 1 } else { 2 }')).toBe(
      '1'
    );
  });

  test('a color with no alpha has the alpha 1', () => {
    expect(truth('rgb(1, 0, 0) == rgb(1, 0, 0, 1)')).toBe('True');
    expect(truth('rgb(1, 0, 0) == rgb(1, 0, 0, 0.5)')).toBe('False');
  });

  test('the channels are compared as they are outside the sRGB gamut', () => {
    expect(
      truth(
        'oklch(0.7, 0.4, 30) == rgb(1.3196469238238062, -0.44982132849415674, -0.31008563348351)'
      )
    ).toBe('True');
    expect(truth('oklch(0.7, 0.4, 30) == gamutMap(oklch(0.7, 0.4, 30))')).toBe(
      'False'
    );
  });

  test('a color with a NaN channel matches no color', () => {
    expect(truth('rgb(NaN, 0, 0) == rgb(NaN, 0, 0)')).toBe('False');
    expect(truth('rgb(NaN, 0, 0) != rgb(NaN, 0, 0)')).toBe('True');
    expect(truth('rgb(NaN, 0, 0).matches(rgb(NaN, 0, 0), 1)')).toBe('False');
    expect(truth('rgb(1, 0, 0).matches(rgb(1, 0, 0), NaN)')).toBe('False');
  });

  test('a comparison with a channel that has no value is not decided', () => {
    expect(run('rgb(x, 0, 0) == rgb(1, 0, 0)')).toBe(
      'Rgb(x, 0, 0) == Rgb(1, 0, 0)'
    );
    expect(value('rgb(x, 0, 0).matches(rgb(1, 0, 0), 0.1)').operator).toBe(
      'ColorMatches'
    );
    expect(value('rgb(1, 0, 0).matches(rgb(1, 0, 0), t)').operator).toBe(
      'ColorMatches'
    );
    // One expression is equal to itself.
    expect(truth('rgb(x, 0, 0) == rgb(x, 0, 0)')).toBe('True');
  });

  test('a color and a number have no rule', () => {
    expect(run('rgb(1, 0, 0) == 3')).toBe('Rgb(1, 0, 0) == 3');
  });

  test('a color and a string are not equal, also a string that names the color (CE-2084)', () => {
    expect(run('rgb(1, 0, 0) == "#ff0000"')).toBe('False');
    expect(truth('"red" == color("red")')).toBe('False');
    expect(truth('hsl(0, 1, 0.5) != "solid"')).toBe('True');
    expect(run('if color("navy") == "solid" { 1 } else { 2 }')).toBe('2');
  });

  test('isEqual decides, and isSame stays structural', () => {
    const ce = new ComputeEngine();
    const red = ce.box(['Rgb', 1, 0, 0]);
    expect(red.isEqual(ce.box(['Hsl', 0, 1, 0.5]))).toBe(true);
    expect(red.isEqual(ce.box(['Rgb', 0, 1, 0]))).toBe(false);
    expect(red.isSame(ce.box(['Hsl', 0, 1, 0.5]))).toBe(false);
  });

  test('two lists of colors are compared color by color', () => {
    expect(
      truth(
        '[rgb(1, 0, 0), rgb(0, 0, 1)] == [hsl(0, 1, 0.5), hsl(240, 1, 0.5)]'
      )
    ).toBe('True');
    expect(truth('[rgb(1, 0, 0)] == [rgb(0, 1, 0)]')).toBe('False');
  });
});

describe('MEMBER CALLS ON A COLOR', () => {
  test('a member call on a color is the call of the library operator', () => {
    const ce = new ComputeEngine();
    const call = ce.box([
      'MemberCall',
      ['Rgb', 1, 0, 0],
      { str: 'matches' },
      ['Hsl', 0, 1, 0.5],
      0.01,
    ]);
    expect(call.json).toEqual([
      'ColorMatches',
      ['Rgb', 1, 0, 0],
      ['Hsl', 0, 1, 0.5],
      0.01,
    ]);
    expectTypeBetween(call, { atMost: 'boolean' });
    expect(call.evaluate().json).toBe('True');
  });

  test('the operators have a spelling with no dot', () => {
    expect(truth('colorMatches(rgb(1, 0, 0), hsl(0, 1, 0.5), 0.01)')).toBe(
      'True'
    );
    expect(run('colorUpdate(rgb(1, 0, 0), {g: 1})')).toBe('Rgb(1, 1, 0)');
  });

  test('a member adds no global function of its name', () => {
    const ce = new ComputeEngine();
    const result = executeEpsil(ce, 'matches(rgb(1, 0, 0), rgb(1, 0, 0), 0.1)');
    expect(result.value!.operator).toBe('matches');
    expect(result.diagnostics.map((d) => d.message[0])).toContain(
      'unknown-function'
    );
    expect(ce.lookupDefinition('update')).toBeUndefined();
  });

  test('a named argument reaches its parameter', () => {
    expect(
      truth('rgb(1, 0, 0).matches(rgb(0.96, 0, 0), tolerance: 0.05)')
    ).toBe('True');
  });

  test('a call with a missing or a wrong argument is refused before the program runs', () => {
    expect(staticCodes('rgb(1, 0, 0).matches(rgb(1, 0, 0))')).toEqual([
      'missing',
    ]);
    expect(staticCodes('rgb(1, 0, 0).matches("red", 0.1)')).toEqual([
      'incompatible-type',
    ]);
    expect(staticCodes('rgb(1, 0, 0).foo(2)')).toEqual(['unknown-field']);
  });

  test('a member call works on a receiver with no static type', () => {
    expect(
      truth('let f = c => c.matches(rgb(1, 0, 0), 0.1)\nf(hsl(0, 1, 0.5))')
    ).toBe('True');
    expect(run('let f = c => c.update({alpha: 0.5})\nf(hsl(0, 1, 0.5))')).toBe(
      'Hsl(0, 1, 0.5, 0.5)'
    );
  });

  test('a member call on a receiver with no static type keeps the symbols of the receiver', () => {
    // `other` and `channels` are the names of parameters of the members.
    expect(
      value('let f = c => c.matches(rgb(1, 0, 0), 0.5)\nf(rgb(other, 0, 0))')
        .json
    ).toEqual(['ColorMatches', ['Rgb', 'other', 0, 0], ['Rgb', 1, 0, 0], 0.5]);
    expect(
      value('let f = c => c.update({g: 1})\nf(rgb(channels, 0, 0))').json
    ).toEqual(['Rgb', 'channels', 1, 0]);
  });

  test('a member call is the library operator, also under a function of the program with its name', () => {
    expect(
      run(`function ColorMatches(a, b, t) { "mine" }
let f = c => c.matches(rgb(1, 0, 0), 0.5)
(f(rgb(1, 0, 0)), rgb(1, 0, 0).matches(rgb(1, 0, 0), 0.5), ColorMatches(1, 2, 3))`)
    ).toBe('(True, True, "mine")');
  });

  test('an alias of color has the members, and a nominal type defined as color has none', () => {
    expect(
      run(`type alias Paint = color
let c: Paint = rgb(1, 0, 0)
(c.r, c.update({alpha: 0.5}))`)
    ).toBe('(1, Rgb(1, 0, 0, 0.5))');
    // A value of the nominal type is not a color: it has no field.
    for (const read of ['p.r', 'p.update({alpha: 0.5})'])
      expect(
        run(`type Paint = color\nlet p = Paint(rgb(1, 0, 0))\n${read}`)
      ).toBe(
        'Error(ErrorCode("incompatible-type", "dictionary | object | record | tuple", "Paint"), Paint(Rgb(1, 0, 0)))'
      );
    const labels = (source: string): string[] =>
      epsilCompletions(new ComputeEngine(), source, source.length).items.map(
        (item) => item.label
      );
    expect(
      labels('type alias Paint = color\nlet c: Paint = rgb(1, 0, 0)\nc.').sort()
    ).toEqual([...COLOR_MEMBERS.keys()].sort());
    expect(
      labels('type Paint = color\nlet c: Paint = Paint(rgb(1, 0, 0))\nc.')
    ).toEqual([]);
  });

  // A program that declares a protocol with a member `update` on another
  // type keeps both spellings of its member, and a color keeps its built-in
  // member: the shape of a drawing prelude with figures and colors.
  test('a protocol member of the same name on another type', () => {
    expect(
      run(`protocol Drawable { function update(self: Self, opts: dictionary) -> string }
type Fig = tuple<n: integer> is Drawable {
  function update(self: Fig, opts: dictionary) -> string { "figure" }
}
let fig = Fig(1)
let c: color = rgb(1, 0, 0)
(update(fig, {a: 1}), fig.update({a: 1}), c.update({alpha: 0.5}), rgb(1, 0, 0).update({g: 1}))`)
    ).toBe('("figure", "figure", Rgb(1, 0, 0, 0.5), Rgb(1, 1, 0))');
  });

  // A member call on a receiver with no static type, of a name that is a
  // protocol function member and a built-in member of a color, is decided
  // when the receiver has a value: the built-in member for a color, the
  // protocol function for another value (CE-1956).
  describe('a receiver with no static type and a protocol member of the name', () => {
    const DRAWABLE = `protocol Drawable { function update(self: Self, opts: dictionary) -> Self }
type Fig = tuple<n: integer> is Drawable {
  function update(self: Fig, opts: dictionary) -> Fig { Fig(self.n + 1) }
}
`;
    test('update reaches a figure and a color', () => {
      expect(
        run(`${DRAWABLE}let f = v => v.update({alpha: 0.5})
(f(Fig(1)), f(rgb(1, 0, 0)))`)
      ).toBe('(Fig(2), Rgb(1, 0, 0, 0.5))');
      expect(
        run(
          `${DRAWABLE}map(v => v.update({alpha: 0.5}), [Fig(1), rgb(0, 1, 0)])`
        )
      ).toBe('[Fig(2),Rgb(0, 1, 0, 0.5)]');
      expect(
        run(`${DRAWABLE}let f = v => v.update({alpha: 0.5}).update({r: 0})
f(rgb(1, 0, 0))`)
      ).toBe('Rgb(0, 0, 0, 0.5)');
    });

    test('a receiver of a union type or of the type any', () => {
      for (const t of ['color | Fig', 'any'])
        expect(
          run(`${DRAWABLE}let f = (v: ${t}) => v.update({alpha: 0.5})
(f(Fig(1)), f(rgb(1, 0, 0)))`)
        ).toBe('(Fig(2), Rgb(1, 0, 0, 0.5))');
    });

    test('matches, with a protocol function of another arity', () => {
      const M = `protocol M { function matches(self: Self, other: string) -> boolean }
type W = tuple<s: string> is M {
  function matches(self: W, other: string) -> boolean { self.s == other }
}
`;
      expect(
        run(`${M}let g = v => v.matches(rgb(1, 0, 0), 0.1)
(g(rgb(1, 0, 0)), g(rgb(0, 1, 0)))`)
      ).toBe('(True, False)');
      expect(
        run(`${M}let g = v => v.matches("a")
(g(W("a")), g(W("b")))`)
      ).toBe('(True, False)');
    });

    test('another value is refused by the protocol function, as before', () => {
      expect(
        run(`${DRAWABLE}let f = v => v.update({alpha: 0.5})
f(3)`)
      ).toMatch(/protocol-implementation-missing.*`integer`/);
      // A value with a field of the name that holds a function: the
      // protocol function, as for any receiver with no static type.
      expect(
        run(
          `${DRAWABLE}let f = v => v.update({alpha: 0.5})\nf({"update": (k => 7)})`
        )
      ).toMatch(/protocol-implementation-missing/);
      // The call with no dot is the protocol function, which has no
      // implementation for a color.
      expect(run(`${DRAWABLE}update(rgb(1, 0, 0), {alpha: 0.5})`)).toMatch(
        /protocol-implementation-missing.*`color`/
      );
    });

    test('a receiver of a decided type keeps the call of the protocol function', () => {
      const ce = new ComputeEngine();
      executeEpsil(ce, DRAWABLE);
      const typed = executeEpsil(
        ce,
        'let f = (v: Fig) => v.update({alpha: 0.5})\nf'
      ).value!;
      expect(typed.toString()).toBe('(v) => update(v, {"alpha" -> 0.5})');
      expect(typeToString(typed.type.type)).toBe('(v: Fig) -> Fig');
      // With no type, the call waits for the value, and its type is unknown.
      const untyped = executeEpsil(
        ce,
        'let g = v => v.update({alpha: 0.5})\ng'
      ).value!;
      expect(JSON.stringify(untyped.json)).toContain(
        '["MemberCall","v","\'update\'"'
      );
      expect(typeToString(untyped.type.type)).toBe('(v: unknown) -> unknown');
      // A name with no value: the call stays as written.
      expect(run(`${DRAWABLE}x.update({alpha: 0.5})`)).toBe(
        'MemberCall(x, "update", {"alpha" -> 0.5})'
      );
    });

    test('the asynchronous route gives the same values', async () => {
      const ce = new ComputeEngine();
      // A global `k`: the argument of the call must read the parameter.
      executeEpsil(
        ce,
        `${DRAWABLE}let f = (v, k) => v.update({alpha: k})\nlet k = 0.9`
      );
      for (const [call, expected] of [
        ['f(rgb(1, 0, 0), 0.25)', 'Rgb(1, 0, 0, 0.25)'],
        ['f(Fig(1), 0.25)', 'Fig(2)'],
        [
          'map(v => f(v, 0.5), [Fig(1), rgb(0, 1, 0)])',
          '[Fig(2),Rgb(0, 1, 0, 0.5)]',
        ],
      ]) {
        const r = await executeEpsilAsync(ce, call);
        expect([call, r.value?.toString()]).toEqual([call, expected]);
      }
    });

    test('the names that wait are the function members of a color', () => {
      expect([...BUILT_IN_FUNCTION_MEMBERS].sort()).toEqual(
        [...COLOR_MEMBERS]
          .filter(([, member]) => member.kind === 'function')
          .map(([name]) => name)
          .sort()
      );
    });

    test('the call has the effects of the protocol function', () => {
      const WRITER = `let count = 0
protocol Drawable { function update(self: Self, opts: dictionary) scope -> Self }
type Fig = tuple<n: integer> is Drawable {
  function update(self: Fig, opts: dictionary) scope -> Fig { count = count + 1; Fig(self.n + 1) }
}
`;
      // A function that calls it must declare the effect `scope`.
      const ce = new ComputeEngine();
      const refused = executeEpsil(
        ce,
        `${WRITER}function f(v) { v.update({alpha: 0.5}) }
f(Fig(1))`
      );
      expect(
        refused.diagnostics.some((d) => /scope/.test(String(d.message)))
      ).toBe(true);
      expect(
        run(`${WRITER}function f(v) scope { v.update({alpha: 0.5}) }
let a = f(Fig(1))
let b = f(rgb(1, 0, 0))
(a, b, count)`)
      ).toBe('(Fig(2), Rgb(1, 0, 0, 0.5), 1)');
    });
  });

  // A host whose protocol declares `update` can also make `color` conform
  // with the library operator: the call with no dot then reaches a color.
  test('a protocol that color conforms to with the library operator', () => {
    expect(
      run(`protocol Drawable { function update(self: Self, opts: dictionary) -> Self }
type Fig = tuple<n: integer> is Drawable {
  function update(self: Fig, opts: dictionary) -> Fig { Fig(self.n + 1) }
}
type color is Drawable {
  function update(self: color, opts: dictionary) -> color { colorUpdate(self, opts) }
}
let f = v => v.update({alpha: 0.5})
(f(Fig(1)), f(rgb(1, 0, 0)), update(rgb(1, 0, 0), {g: 1}))`)
    ).toBe('(Fig(2), Rgb(1, 0, 0, 0.5), Rgb(1, 1, 0))');
  });

  test('a built-in member wins over a protocol member declared on color', () => {
    expect(
      run(`protocol P {
  function update(self: Self, k: dictionary) -> string
  readonly r: string
  readonly lum: number
}
type color is P {
  function update(self, k) -> string { "protocol" }
  get r(self) -> string { "protocol" }
  get lum(self) -> number { self.l }
}
let c: color = rgb(1, 0, 0)
(c.update({alpha: 0.5}), update(c, {alpha: 0.5}), c.r, c.lum > 0.6)`)
    ).toBe('(Rgb(1, 0, 0, 0.5), "protocol", 1, True)');
  });

  test('the signature of a member is that of its operator without the receiver', () => {
    const ce = new ComputeEngine();
    for (const [name, member] of COLOR_MEMBERS) {
      if (member.kind !== 'function') continue;
      const operator = ce.operatorInfo(member.operator)!.signature!.type;
      if (typeof operator !== 'object' || operator.kind !== 'signature')
        throw new Error(`${member.operator} has no signature`);
      expect(typeToString(colorFunctionMemberSignature(name)!)).toBe(
        typeToString({ ...operator, args: operator.args!.slice(1) })
      );
      expect(typeToString(operator.args![0].type)).toBe('color');
    }
    expect(typeToString(parseType('color'))).toBe('color');
  });

  test('completion after a dot on a color lists the members', () => {
    const source = 'let c: color = rgb(1, 0, 0)\nc.';
    const { items } = epsilCompletions(
      new ComputeEngine(),
      source,
      source.length
    );
    expect(items.map((item) => item.label).sort()).toEqual(
      [...COLOR_MEMBERS.keys()].sort()
    );
    expect(items.find((item) => item.label === 'matches')!.kind).toBe(
      'function'
    );
  });
});

describe('RGB255', () => {
  test('the channels are on the scale of 0 to 255, the alpha from 0 to 1', () => {
    expect(run('colorToString(rgb255(255, 128, 0))')).toBe('"#ff8000"');
    expect(run('colorToString(rgb255(255, 128, 0, 0.5))')).toBe('"#ff800080"');
    expect(run('rgb255(255, 128, 0, 0.5)')).toBe('Rgb(1, 128/255, 0, 0.5)');
    expect(num('colorToColorspace(rgb255(255, 0, 0), "rgb")[1]')).toBe(1);
  });

  test('exact operands stay exact, and N gives numbers', () => {
    expect(run('rgb255(128, 0, 0).r')).toBe('128/255');
    expect(run('rgb255(sqrt(2), 0, 0).r')).toBe(run('sqrt(2)/255'));
    expect(num('N(rgb255(128, 0, 0)).r')).toBeCloseTo(128 / 255, 15);
    expect(run('rgb255(127.5, 0, 0).r')).toBe('0.5');
  });

  test('a channel outside 0 to 255 is kept, and a NaN channel is what rgb gives', () => {
    expect(run('rgb255(510, -255, 0)')).toBe('Rgb(2, -1, 0)');
    expect(run('rgb255(NaN, 0, 0)')).toBe(run('rgb(NaN, 0, 0)'));
  });

  test('the result is a color', () => {
    const ce = new ComputeEngine();
    expectTypeBetween(ce.box(['Rgb255', 255, 128, 0]), { atMost: 'color' });
    expect(truth('asOklab(rgb255(255, 0, 0)) == rgb(1, 0, 0)')).toBe('True');
  });

  test('a channel with no value is divided when it has one', () => {
    expect(run('rgb255(x, 0, 0)')).toBe(run('rgb(x / 255, 0, 0)'));
    expect(run('let x = 51\nrgb255(x, 0, 0)')).toBe('Rgb(1/5, 0, 0)');
  });

  // A host that declares a name of its own keeps its definition. The
  // library operator is `Rgb255`, and `rgb255` is its Epsil spelling.
  test('a definition of the host of the same name wins', () => {
    const declare = (name: string): ComputeEngine => {
      const ce = new ComputeEngine();
      ce.declare(name, {
        signature: '(number, number, number) -> color',
        evaluate: (ops) => ce.function('Rgb', [ops[0], ops[1], ops[2]]),
      });
      return ce;
    };
    const epsil = (ce: ComputeEngine, source: string): string =>
      executeEpsil(ce, source).value!.toString();

    // The MathJSON name: the host's definition replaces the library's.
    const upper = declare('Rgb255');
    expect(upper.box(['Rgb255', 255, 0, 0]).evaluate().toString()).toBe(
      'Rgb(255, 0, 0)'
    );
    expect(epsil(upper, 'rgb255(255, 0, 0)')).toBe('Rgb(255, 0, 0)');

    // The Epsil spelling as a name of the host: Epsil reaches the host's
    // definition, and the MathJSON name stays the library's.
    const lower = declare('rgb255');
    expect(epsil(lower, 'rgb255(255, 0, 0)')).toBe('Rgb(255, 0, 0)');
    expect(lower.box(['Rgb255', 255, 0, 0]).evaluate().toString()).toBe(
      'Rgb(1, 0, 0)'
    );

    // Another name: both definitions are reached, each by its name.
    const other = declare('rgb_255');
    expect(epsil(other, 'rgb_255(255, 0, 0)')).toBe('Rgb(255, 0, 0)');
    expect(epsil(other, 'rgb255(255, 0, 0)')).toBe('Rgb(1, 0, 0)');
  });
});

describe('COLOR OF A STRING IS IN THE SPACE OF THE STRING', () => {
  test('a hex string has whole 8-bit levels', () => {
    expect(value('color("#ff8000")').json).toEqual(['Rgb', 1, 128 / 255, 0]);
    expect(num('color("#ff8000").g')).toBe(128 / 255);
    expect(num('colorToColorspace(color("#ff8000"), "rgb")[2]')).toBeCloseTo(
      128 / 255,
      15
    );
    expect(run('color("#ff8000").hex')).toBe('"#ff8000"');
  });

  test('each notation gives the head of its space', () => {
    expect(value('color("rgb(255 128 0)")').operator).toBe('Rgb');
    expect(value('color("hsl(0 100% 50%)")').json).toEqual(['Hsl', 0, 1, 0.5]);
    expect(value('color("oklch(50% 0.3 240)")').json).toEqual([
      'Oklch',
      0.5,
      0.3,
      240,
    ]);
    expect(value('color("oklab(0.5 0.1 0.1)")').json).toEqual([
      'Oklab',
      0.5,
      0.1,
      0.1,
    ]);
    expect(value('color("blue")').operator).toBe('Rgb');
    expect(value('color("blue-500")').operator).toBe('Rgb');
    expect(value('color("transparent")').json).toEqual(['Rgb', 0, 0, 0, 0]);
  });

  test('Color of a string is the color that the color operators read from the string', () => {
    for (const s of [
      '#3366cc',
      '#3366cc80',
      'rgb(10 200 30 / 0.5)',
      'hsl(30 100% 50%)',
      'hsl(200 40% 70% / 0.25)',
      'oklch(50% 0.3 240)',
      'red/50',
    ]) {
      expect(num(`colorDelta(color("${s}"), "${s}")`)).toBeCloseTo(0, 12);
      expect(truth(`color("${s}") == asRgb("${s}")`)).toBe('True');
      expect(run(`colorToString(color("${s}"))`)).toBe(
        run(`colorToString("${s}")`)
      );
    }
  });
});

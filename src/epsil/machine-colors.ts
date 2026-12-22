/** Unboxed colors for structured programs. Keep the source channels until
 * an operation asks for a different space, including outside the sRGB gamut. */
import { CATEGORICAL_PALETTES, type OklchColor } from '@arnog/colors';
import { colorHelpers } from '../compute-engine/compilation/javascript-runtime.js';
import type { CompiledColor } from '../compute-engine/compilation/types.js';
import { MAX_COLORMAP_SAMPLES } from '../compute-engine/numerics/value-scaled-caps.js';
import { parseColorString } from '../compute-engine/library/colors.js';
import {
  ACHROMATIC_CHROMA,
  COLOR_CHANNEL_SPACES,
  COLORMAP_PALETTES,
  type ColorChannelSpace,
  colormapColor,
  deltaEOK,
  lerpOklchColor,
  normalizeAlpha,
  parseOkColorString,
  readColorChannels,
} from '../compute-engine/numerics/color-conversion.js';
import { broadcast, tuple } from './machine-lists.js';

type Input = MachineColor | string | number[];
type Space = ColorChannelSpace;
type Channels = [number, number, number];

export class MachineColor implements CompiledColor {
  constructor(
    readonly space: Space,
    readonly c0: number,
    readonly c1: number,
    readonly c2: number,
    readonly opacity?: number
  ) {}

  toString() {
    const name = this.space[0].toUpperCase() + this.space.slice(1);
    const values = [...channels(this)];
    if (this.opacity !== undefined) values.push(this.alpha);
    return name + '(' + values.join(', ') + ')';
  }

  get alpha() {
    return this.opacity ?? 1;
  }
  get hex() {
    return colorString(this);
  }
  get r() {
    return convert(this, 'rgb').c0;
  }
  get g() {
    return convert(this, 'rgb').c1;
  }
  get b() {
    return convert(this, 'rgb').c2;
  }
  get l() {
    return this.space === 'oklab' ? this.c0 : convert(this, 'oklch').c0;
  }
  get c() {
    return convert(this, 'oklch').c1;
  }
  get h() {
    const { c1, c2 } = convert(this, 'oklch');
    if (c1 < ACHROMATIC_CHROMA) return 0;
    return c2 >= 0 && c2 < 360 ? c2 : ((c2 % 360) + 360) % 360;
  }
}

function channels(c: Pick<CompiledColor, 'c0' | 'c1' | 'c2'>): Channels {
  return [c.c0, c.c1, c.c2];
}

function color(x: Input): MachineColor {
  if (x instanceof MachineColor) return x;
  if (Array.isArray(x)) return new MachineColor('rgb', x[0], x[1], x[2], x[3]);
  const ok = parseOkColorString(x);
  if (ok) return new MachineColor(ok.space, ...channels(ok), ok.alpha);
  const p = parseColorString(x);
  if (p === null) throw new RangeError('Expected a color.');
  const rgb = new MachineColor(
    'rgb',
    (p >>> 24) / 255,
    ((p >>> 16) & 255) / 255,
    ((p >>> 8) & 255) / 255,
    normalizeAlpha((p & 255) / 255)
  );
  return /^hsla?\s*\(/i.test(x.trim()) ? convert(rgb, 'hsl') : rgb;
}

function spaceName(name: string): Space {
  const s = name.toLowerCase();
  if (s === 'lab') return 'oklab';
  if (!COLOR_CHANNEL_SPACES.includes(s as Space))
    throw new RangeError('Unknown color space.');
  return s as Space;
}

function convert(x: Input, space: Space, via = false): MachineColor {
  const c = color(x);
  if (c.space === space && !via) {
    const ch =
      readColorChannels(space, ...channels(c)) ?? ([NaN, NaN, NaN] as Channels);
    return new MachineColor(space, ...ch, normalizeAlpha(c.alpha));
  }
  const out =
    space === 'oklab'
      ? colorHelpers.colorAsOklab(c.space, c)
      : colorHelpers.colorTo(space, c.space, ...channels(c), via);
  return new MachineColor(space, ...channels(out), normalizeAlpha(c.alpha));
}

function colorString(x: Input, format = 'hex') {
  const c = color(x);
  return colorHelpers.colorToString(
    c.space,
    ...channels(c),
    c.alpha,
    format.toLowerCase()
  );
}

export function colorMatches(
  a: MachineColor,
  b: MachineColor,
  tolerance: number
) {
  const p = convert(a, 'rgb');
  const q = convert(b, 'rgb');
  return (
    Math.abs(a.alpha - b.alpha) <= tolerance &&
    channels(p).every((v, i) => Math.abs(v - channels(q)[i]) <= tolerance)
  );
}

function contrast(x: Input, y: Input) {
  const a = color(x);
  const b = color(y);
  return colorHelpers.colorContrast(
    a.space,
    b.space,
    ...channels(a),
    ...channels(b)
  );
}

function fromOklch(c: OklchColor) {
  return new MachineColor('oklch', c.L, c.C, c.H, c.alpha);
}

function toOklch(x: Input): OklchColor {
  const c = convert(x, 'oklch');
  return { L: c.c0, C: c.c1, H: c.c2, alpha: c.alpha };
}

function constructorFor(space: Space, scale = 1) {
  return broadcast(
    (a: number, b: number, c: number, alpha?: number) =>
      new MachineColor(space, a / scale, b / scale, c / scale, alpha)
  );
}

export const machineColors = {
  Color: color,
  Rgb: constructorFor('rgb'),
  Rgb255: constructorFor('rgb', 255),
  Hsl: constructorFor('hsl'),
  Hsv: constructorFor('hsv'),
  Oklab: constructorFor('oklab'),
  Oklch: constructorFor('oklch'),
  AsRgb: broadcast((x: Input) => convert(x, 'rgb')),
  AsHsl: broadcast((x: Input) => convert(x, 'hsl')),
  AsHsv: broadcast((x: Input) => convert(x, 'hsv')),
  AsOklab: broadcast((x: Input) => convert(x, 'oklab')),
  AsOklch: broadcast((x: Input) => convert(x, 'oklch')),
  ColorToString: colorString,
  ColorMatches: colorMatches,
  ColorToColorspace(x: Input, name: string) {
    const space = spaceName(name);
    const c = convert(x, space, space === 'hsv' || space === 'hsl');
    return normalizeAlpha(c.alpha) === undefined
      ? tuple(...channels(c))
      : tuple(...channels(c), c.alpha);
  },
  ColorFromColorspace(x: MachineColor | number[], name: string) {
    const space = spaceName(name);
    const c = color(x);
    const ch = readColorChannels(space, ...channels(c));
    if (!ch) throw new RangeError('Invalid color channels.');
    return new MachineColor(space, ...ch, normalizeAlpha(c.alpha));
  },
  GamutMap(x: Input) {
    const c = color(x);
    const mapped = colorHelpers.colorGamutMap('srgb', c.space, ...channels(c));
    return new MachineColor(
      'rgb',
      ...channels(mapped),
      normalizeAlpha(c.alpha)
    );
  },
  ColorUpdate(c: MachineColor, changes: Record<string, number>) {
    let space: Space | undefined;
    for (const [key, value] of Object.entries(changes)) {
      if (typeof value !== 'number')
        throw new TypeError('Expected a numeric channel.');
      if (key === 'alpha') continue;
      const next = ['r', 'g', 'b'].includes(key)
        ? 'rgb'
        : ['l', 'c', 'h'].includes(key)
          ? 'oklch'
          : undefined;
      if (!next || (space && space !== next))
        throw new RangeError('Expected channels of one color space.');
      space = next;
    }
    const alpha = normalizeAlpha(changes.alpha ?? c.alpha);
    if (space === 'rgb')
      return new MachineColor(
        space,
        changes.r ?? c.r,
        changes.g ?? c.g,
        changes.b ?? c.b,
        alpha
      );
    if (space === 'oklch')
      return new MachineColor(
        space,
        changes.l ?? c.l,
        changes.c ?? c.c,
        changes.h ?? (c.space === space ? c.c2 : c.h),
        alpha
      );
    return new MachineColor(c.space, ...channels(c), alpha);
  },
  ColorContrast: contrast,
  ContrastingColor(x: Input, a?: Input, b?: Input) {
    const first = color(a !== undefined && b !== undefined ? a : '#fff');
    const second = color(b ?? '#000');
    return Math.abs(contrast(first, x)) >= Math.abs(contrast(second, x))
      ? first
      : second;
  },
  ColorMix(a: Input, b: Input, t = 0.5) {
    return fromOklch(
      lerpOklchColor(toOklch(a), toOklch(b), Math.max(0, Math.min(1, t)))
    );
  },
  ColorDelta(a: Input, b: Input) {
    return deltaEOK(
      channels(convert(a, 'oklab')),
      channels(convert(b, 'oklab'))
    );
  },
  Colormap(name: string, t: number) {
    const sample = (v: number) => {
      const c = colormapColor(name, v);
      if (!c) throw new RangeError('Unknown palette.');
      return fromOklch(c);
    };
    if (!Number.isInteger(t) || t < 2) return sample(t);
    if (t > MAX_COLORMAP_SAMPLES)
      throw new RangeError('Too many palette samples.');
    const n = Object.hasOwn(CATEGORICAL_PALETTES, name)
      ? COLORMAP_PALETTES[name].length
      : 0;
    return Array.from({ length: t }, (_, i) =>
      sample(n ? (i % n) / Math.max(1, n - 1) : i / (t - 1))
    );
  },
};

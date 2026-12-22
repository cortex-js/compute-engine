import { Complex } from 'complex.js';
import {
  COMPLEX_FUNCTIONS,
  REAL_FUNCTIONS,
  SYS_HELPERS,
} from '../compute-engine/compilation/javascript-runtime.js';
import { linspaceSample } from '../compute-engine/library/collections.js';
import { broadcast, list } from './machine-lists.js';

function build(shape: number[], cell: () => unknown, axis = 0): unknown {
  if (axis === shape.length) return cell();
  return Array.from({ length: shape[axis] }, () =>
    build(shape, cell, axis + 1)
  );
}

function distance(x: unknown[], y: unknown[]): unknown {
  const left = !x.length || Array.isArray(x[0]);
  const right = !y.length || Array.isArray(y[0]);
  if (left && right && x.length !== y.length)
    throw new RangeError('Incompatible dimensions.');
  if (left)
    return x.map((p, i) =>
      distance(p as unknown[], right ? (y[i] as unknown[]) : y)
    );
  if (right) return y.map((q) => distance(x, q as unknown[]));
  if (x.length !== y.length) throw new RangeError('Incompatible dimensions.');
  let d = 0;
  for (let i = 0; i < x.length; ++i) {
    const p = x[i] as number | Complex;
    const q = y[i] as number | Complex;
    const delta =
      typeof p === 'number' && typeof q === 'number'
        ? p - q
        : new Complex(p).sub(q).abs();
    d = Math.hypot(d, delta);
  }
  return d;
}

export const machineRendering = {
  Fract: broadcast(REAL_FUNCTIONS.fract),
  Clamp: broadcast((x: number, lo: number, hi: number) =>
    Math.min(hi, Math.max(lo, x))
  ),
  Smoothstep: broadcast(SYS_HELPERS.smoothstep),
  Hypot: broadcast(Math.hypot),
  Distance: distance,
  Linspace(a: number, b: number, n: number) {
    const count = Math.floor(n);
    return Array.from({ length: count }, (_, i) =>
      count === 1 ? a : linspaceSample(a, b, i, count - 1)
    );
  },
  Fill: (x: unknown, ...shape: number[]) => build(shape, () => x),
  Reshape(x: unknown, shape: number[]) {
    const cells: unknown[] = [];
    function append(v: unknown) {
      if (list(v)) v.forEach(append);
      else cells.push(v);
    }
    append(x);
    let i = 0;
    if (!shape.length) return cells.length ? cells[0] : 0;
    return build(shape, () => {
      if (!cells.length) throw new RangeError('Cannot cycle an empty list.');
      return cells[i++ % cells.length];
    });
  },
  Mandelbrot: broadcast((c: number | Complex, n: number) =>
    COMPLEX_FUNCTIONS.mandelbrot(new Complex(c), n)
  ),
  Julia: broadcast((z: number | Complex, c: number | Complex, n: number) =>
    COMPLEX_FUNCTIONS.julia(new Complex(z), new Complex(c), n)
  ),
};

/**
 * The slice compiler, GLSL ES 3.00 printer.
 *
 * - Every IR operation of the operator table has a spelling in both
 *   printers, except those that GLSL declines and the integer rows that
 *   only the bigint syntax spells.
 * - Six snapshots, each guarding a rule (named at each).
 * - When a headless Chromium is installed for `playwright-core`, the
 *   shaders run in WebGL2 (SwiftShader): their `f32` values are compared
 *   with the JavaScript printer's values, and the values with the passes on
 *   and off with each other, within the float tolerance (GLSL gives no
 *   order of evaluation and no rounding, so no bits are compared); integer
 *   programs within 2^24 give the interpreter's value exactly. WebGL also compiles each shader, which
 *   checks the GLSL text. Without the browser, these tests are skipped.
 */

import { existsSync } from 'node:fs';
import {
  compileSlice,
  Decline,
  OPERATORS,
} from '../../../../src/compute-engine/compilation/ir/index.js';
import {
  JS,
  JS_BIGINT,
} from '../../../../src/compute-engine/compilation/ir/print-js.js';
import { GLSL } from '../../../../src/compute-engine/compilation/ir/print-glsl.js';
import { spellingOf } from '../../../../src/compute-engine/compilation/ir/print.js';
import {
  COLOR_SPACES,
  COMPLEX_FUNCTIONS,
  REAL_FUNCTIONS,
} from '../../../../src/compute-engine/compilation/ir/operators.js';
import {
  interpret,
  makeEngine,
  pointsFor,
  PROGRAMS,
  type Point,
} from '../../ir-slice-oracle.js';

const ce = makeEngine();

// prettier-ignore
const PINNED: [rule: string, program: unknown][] = [
  ['a loop counts with an int, each bound evaluated once', ['Sum', ['Multiply', 'k', 'x'], ['Limits', 'k', 1, ['Floor', 'y']]]],
  ['a conditional joins two locals, one result each', ['Block', ['Declare', 't', 'real', 0], ['Declare', 'u', 'real', 'y'],
    ['If', ['Less', 'x', 0], ['Assign', 't', 1], ['Assign', 'u', 5]], ['Add', 't', 'u']]],
  ['Round adds no 0.5 before floor', ['Round', 'x']],
  ['an integer Mod computes on ints', ['Mod', 'n', 'm']],
  ['parameter names are ASCII, with no __', ['Add', 'x', 'n']],
  ['an element-wise operation is one per element', ['Add', ['Sin', 'L'], 'x']],
];

describe('IR slice: GLSL text', () => {
  test('every IR operation has a spelling in both printers (GLSL declines a draw, a Range, a run-time index of a list of booleans, of points or of lists, a real function with no GLSL form, an integer row of reals, the Fibonacci number of an integer, a complex function with no GLSL form, a colour map, a sort, an ordering, a recursion that builds a list, a median and the other statistics of a list, the run-time test of a real count of a rotation, the length of a list that is not built, the rounding of a real count, the samples of a Linspace, the operations of a list local written in place, the matrix kernels, the Fourier transforms, the rows of Chunk and Partition, and the records other than a pixel)', () => {
    // prettier-ignore
    const jsOnly = new Set(['draw', 'shuffle', 'rangecount', 'colormap', 'atu', 'atp', 'atrow',
      'sort', 'sort.int', 'ordering', 'median',
      // `FromDigits` of a list (CE-233).
      'fromdigits',
      'mode', 'quartile1', 'quartile3', 'skewness', 'kurtosis', 'covariance', 'pcovariance', 'correlation',
      'rbinomial', 'fibonacci.int',
      // The write and the read of a variable of the engine around a call of
      // the host.
      ...OPERATORS.flatMap((r) => r.signatures.map(([, , op]) => op)).filter((op) => op.startsWith('state.')),
      // The store and the read of a slot of the record of compiled code
      // around a call of the host (CE-1988).
      ...OPERATORS.flatMap((r) => r.signatures.map(([, , op]) => op)).filter((op) => op.startsWith('slots.')),
      'isundef', 'present.int', 'present', 'cpresent', 'present.bool', 'count.int', 'tuple.int',
      'obj.new', 'obj.ref', 'obj.array', 'obj.integer', 'obj.real', 'obj.store', 'obj.store.real',
      'obj.emptyList', 'obj.emptyStrings', 'obj.emptyDictionary', 'obj.singleton',
      'obj.present', 'obj.take',
      'obj.append', 'records.element', 'records.box', 'records.at', 'records.append',
      'strings.length', 'strings.element', 'variants.element', 'variants.append',
      'integers.at', 'integers.box', 'integers.append', 'obj.store.boxedList',
      'obj.child', 'obj.store.child',
      'obj.boxedList', 'obj.at', 'obj.length', 'obj.absent',
      'obj.store.array', 'obj.list', 'obj.store.list',
      'obj.stringList', 'strings.append', 'obj.store.stringList',
      'obj.characterList', 'chars.length', 'chars.at', 'chars.join',
      'terminal.error',
      'record.missing', 'record.absent', 'dict.record', 'dict.put',
      'obj.boxedDictionary', 'dict.integer',
      'dict.replace', 'dict.delete', 'obj.store.boxedDictionary',
      'lookup.integer', 'lookup.real', 'lookup.string', 'lookup.nested', 'lookup.variant',
      // The length of a list that the pass `forward` does not build (CE-1806).
      'listlen',
      // The end of a pass of a recursion written as a loop (CE-5504).
      'recursion.next',
      'count.round', 'linspace.count', 'linspace',
      'copy', 'copy.int', 'copy.bool', 'wix', 'wixs', 'get', 'set', 'set.bool', 'getat', 'getatu',
      'mdet', 'minverse', 'mpower', 'mrowreduce',
      // The matrix exponential and the discrete Fourier transforms, and the
      // run-time checks of their dimensions.
      'mexp', 'mexp.complex', 'fft', 'fft.complex', 'fft2', 'fft2.complex',
      'transform.nonempty', 'transform.order',
      // The rows lane and the checks of its counts (CE-1549).
      'rows.chunk', 'rows.partition', 'rows.pair', 'rows.chunks', 'rows.size',
      // The element of an input or a parameter of the rows lane (CE-1607).
      'rows.at', 'rows.at.int',
      'copy.rows', 'getat.cell', 'getat.cell.int', 'set.cell',
      // The same input read row by row (#638).
      'rows.count', 'rows.len', 'rows.get', 'rows.get.int', 'rows.get.pair',
      // The length of the rows of a matrix input, and the run-time checks
      // of two lengths of the matrix operators.
      'span.count', 'rows.width', 'rows.agree', 'rows.square',
      // A matrix input of the entry, a list of rank 2, read as its rows.
      'rows.of',
      // A positional list of numeric rows read from a record (CE-3248).
      'rows.record',
      // The order of a matrix of run-time size, and the kernels of one.
      'rows.order', 'rows.product', 'rows.inverse', 'rows.power',
      'rows.adjugate', 'rows.cholesky', 'rows.lu', 'rows.qr', 'rows.svd',
      'rows.singular', 'rows.slice', 'rows.rank', 'rows.norm',
      'rows.frobenius', 'rows.rowreduce', 'rows.symmetric', 'rows.diagonal',
      // The checked first index of a sum of points.
      'range.first',
      // The exact functions of integers.
      'integersqrt', 'sigma1', 'nextprime', 'nextprimek', 'lucas', 'catalan',
      'subfactorial', 'bell', 'npartition', 'stirling', 'eulerian', 'jacobi',
      // The kernels of the operators of a data set.
      'quantile', 'rows.fit', 'rows.edges', 'rows.bins',
      // An extent of a constant matrix, checked at run time.
      'rows.extent',
      // The rows of two values of the lane, in order (CE-1736).
      'rows.join',
      // A row of it at an index known at run time.
      'rows.row', 'rows.rowlen', 'rows.rowlen.nan',
      // The `Nothing` field of a record (CE-1652); a `field` is spelled on
      // GLSL for the record of a pixel, a `vec4`.
      'nothing',
      // The read of a colour input (CE-1952): GLSL binds a `vec4` of sRGB.
      'color.in',
      // Only JavaScript converts a whole list to OKLab in one pass.
      ...COLOR_SPACES.map((from) => `color.oklab.${from}`),
      // A value of a type known only when the code runs (CE-2563): its
      // test and the value of an arm.
      ...OPERATORS.flatMap((r) => r.signatures.map(([, , op]) => op)).filter((op) => op.startsWith('sum.')),
      // A value of a declared sum type, which only JavaScript compiles
      // (CE-3236): the tests of its constructor and the reads of its fields.
      ...OPERATORS.flatMap((r) => r.signatures.map(([, , op]) => op)).filter((op) => op.startsWith('variant.')),
      // A folded recursive value and the length of its children.
      'tree.fold', 'tree.length',
      // The level of a channel of a colour stored in an array<color>, which
      // only JavaScript stores (CE-1952).
      'cbyte',
      // The array lane: the cells of a mutable array are written on
      // JavaScript only; GLSL reads a cell and the count of an input.
      ...OPERATORS.flatMap((r) => r.signatures.map(([, , op]) => op)).filter((op) => op.startsWith('arr.') &&
        !['arr.get', 'arr.get.int', 'arr.get.r', 'arr.get.int.r', 'arr.len', 'arr.get4', 'arr.getcolor'].includes(op)),
      // The test of a byte of a tuple cell, before its store (CE-3500).
      'icell', 'icell.ok',
      // The bitwise operators of a real operand (CE-3102); those of an
      // integer are functions of `REAL_FUNCTIONS`, below.
      'rbitand', 'rbitor', 'rbitxor', 'rbitnot', 'rbitshiftleft', 'rbitshiftright', 'rbitget', 'rbitlength', 'rbitcount',
      'rbitrotateleft', 'rbitrotateright',
      // `Mod` and `Remainder` with a check of an integer dividend (CE-3234).
      'safemod', 'safemod.int', 'saferemainder', 'saferemainder.int',
      // The throw of a final `If` arm that is a `RuntimeError` of a literal
      // string, which only the default JavaScript mode lowers.
      'terminal.error',
      // The string lane (CE-1530), and `ColorToString` (CE-1548).
      ...OPERATORS.flatMap((r) => r.signatures.map(([, , op]) => op)).filter((op) => op.startsWith('text.') || op.startsWith('colortostring.')),
      ...Object.keys(REAL_FUNCTIONS).filter((f) => !['fract', 'atan2', 'root', 'coth', 'gcd', 'fresnelc', 'fresnels', 'sinc', 'chop',
        'acot', 'asec', 'acsc', 'hav', 'acoth', 'asech', 'acsch', 'erf', 'erfc', 'gamma', 'gammaln', 'loggamma',
        'pochhammer', 'factorial',
        'factorial2', 'zeta', 'lcm', 'heaviside', 'remainder', 'smoothstep', 'invhav', 'erfinv', 'beta', 'digamma',
        'trigamma', 'besselj', 'polygamma', 'hurwitzzeta', 'zetagen', 'lerchphi', 'polylog', 'harmonic',
        'harmonic2', 'lambertw', 'chebyshevt', 'chebyshevu', 'legendrep', 'hermiteh', 'laguerrel', 'alegendrep',
        'poissonmass', 'binomialmass', 'nbinomialmass', 'chisquaredensity', 'gammadensity', 'betadensity',
        'fratiodensity'].includes(f)),
      ...Object.keys(COMPLEX_FUNCTIONS).filter((f) => !['cplx', 'cadd', 'csub', 'cneg', 'cmul', 'cdiv',
        'cpow', 'cexp', 'cln', 'csqrt', 'csin', 'ccos', 'ctan', 'ccot', 'csinh', 'ccosh', 'ctanh', 'cre', 'cim',
        'cconj', 'cabs', 'carg', 'ceq', 'cne', 'mandelbrot', 'julia', 'csec', 'ccsc', 'csech', 'ccsch', 'ccoth',
        'casin', 'cacos', 'catan', 'casinh', 'cacosh', 'catanh', 'cacsc', 'casec', 'casech', 'cacoth', 'clog10',
        'croot', 'csign', 'cgamma', 'czeta', 'churwitzzeta', 'cpolygamma', 'clerchphi', 'cpolylog', 'czetagen',
        'cdigamma', 'sphharmy'].includes(f))]);
    // The floor division, the checked exact division and the absent value
    // of integers, and the exact integer of a numeral, which only the bigint
    // mode makes.
    const bigintOnly = new Set<string>([
      'floordiv.int',
      'exactdiv.int',
      'absent.int',
      'text.numfrom.int',
      'matdet.int',
      'matpow.int',
    ]);
    // The read of a tuple cell of an array as one texel of four channels,
    // and of a colour cell (CE-1952).
    const glslOnly = new Set<string>(['arr.get4', 'arr.getcolor']);
    for (const row of OPERATORS)
      for (const [, , op] of row.signatures) {
        if (bigintOnly.has(op)) {
          expect(spellingOf(JS_BIGINT, op)).toBeDefined();
          expect(spellingOf(JS, op)).toBeUndefined();
          expect(spellingOf(GLSL, op)).toBeUndefined();
          continue;
        }
        if (glslOnly.has(op)) {
          expect(spellingOf(GLSL, op)).toBeDefined();
          expect(spellingOf(JS, op)).toBeUndefined();
          continue;
        }
        expect(spellingOf(JS, op)).toBeDefined();
        if (!jsOnly.has(op)) expect(spellingOf(GLSL, op)).toBeDefined();
        else expect(spellingOf(GLSL, op)).toBeUndefined();
      }
  });
  test.each(PINNED)('%s', (_, json) => {
    expect(
      compileSlice(ce.box(json as never), { target: 'glsl' }).code
    ).toMatchSnapshot();
  });
});

//
// Running the shaders
//

function chromiumAvailable(): boolean {
  try {
    const { chromium } = require('playwright-core');
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
}

/** The fragment shader that writes the value of the function `f` at its
 *  uniforms to the first pixel. */
function shader(
  code: string,
  parameters: { name: string; type: string }[],
  returnType: string
): string {
  const uniforms = parameters.map((p) => {
    const [base, count] = p.type.split('[');
    return count === undefined
      ? `uniform ${base} ${p.name};`
      : `uniform ${base} ${p.name}[${count};`;
  });
  const call = `f(${parameters.map((p) => p.name).join(', ')})`;
  const pack: Record<string, string> = {
    float: `vec4(${call}, 0.0, 0.0, 0.0)`,
    bool: `vec4(${call} ? 1.0 : 0.0, 0.0, 0.0, 0.0)`,
  };
  // A list of 2 to 4 elements is a vector (`vec3`, `bvec2`).
  for (const n of [2, 3, 4])
    for (const b of ['', 'b'])
      pack[`${b}vec${n}`] = `vec4(vec${n}(${call})${', 0.0'.repeat(4 - n)})`;
  return [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    ...uniforms,
    'out vec4 color;',
    code,
    `void main() {\n  color = ${pack[returnType]};\n}`,
  ].join('\n');
}

type Job = {
  source: string;
  points: {
    name: string;
    type: string;
    value: number | boolean | number[];
  }[][];
};

/** The job of the GLSL compilation of `json` at `points`. */
function job(json: unknown, points: Point[], passes = true): Job {
  const g = compileSlice(ce.box(json as never), {
    target: 'glsl',
    passes: passes ? undefined : false,
  });
  return {
    source: shader(g.code, g.parameters, g.returnType),
    points: points.map((p) =>
      g.parameters.map((q) => ({
        name: q.name,
        type: q.type,
        value: p[q.input],
      }))
    ),
  };
}

/** Runs in the page: compile each shader, draw one pixel per point, and
 *  read it back as four floats. */
function runJobs(jobs: Job[]): ({ error: string } | { values: number[][] })[] {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2')!;
  gl.getExtension('EXT_color_buffer_float');
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, null);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    texture,
    0
  );
  gl.viewport(0, 0, 1, 1);
  const vs = gl.createShader(gl.VERTEX_SHADER)!;
  gl.shaderSource(
    vs,
    '#version 300 es\nvoid main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }'
  );
  gl.compileShader(vs);
  return jobs.map((job) => {
    const fs = gl.createShader(gl.FRAGMENT_SHADER)!;
    gl.shaderSource(fs, job.source);
    gl.compileShader(fs);
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS))
      return { error: gl.getShaderInfoLog(fs) ?? '?' };
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      return { error: gl.getProgramInfoLog(program) ?? '?' };
    gl.useProgram(program);
    const values = job.points.map((point) => {
      for (const u of point) {
        const at = gl.getUniformLocation(program, u.name);
        if (at === null) continue;
        const vector = /^vec([234])$/.exec(u.type);
        if (vector !== null)
          gl[`uniform${vector[1] as '2' | '3' | '4'}fv`](
            at,
            u.value as number[]
          );
        else if (Array.isArray(u.value)) gl.uniform1fv(at, u.value);
        else if (typeof u.value === 'boolean')
          gl.uniform1i(at, u.value ? 1 : 0);
        else gl.uniform1f(at, u.value);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const out = new Float32Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, out);
      return [...out];
    });
    return { values };
  });
}

/** Whether the `f32` value `g` of the shader agrees with the double `v` of
 *  the JavaScript printer: within `tolerance` relative, with an absolute
 *  floor of `tolerance` (the precision of the target, the first caveat of
 *  compiled code). */
function close(g: number, v: number | boolean, tolerance: number): boolean {
  if (typeof v === 'boolean') return g === (v ? 1 : 0);
  return Math.abs(g - v) <= tolerance * Math.max(1, Math.abs(v));
}

/** The tolerance of a program: 1e-5 (`f32` arithmetic), or 1e-3 when it
 *  calls `sin`, `cos` or `tan`, which SwiftShader computes to about 1e-4
 *  (GLSL ES 3.00 states no precision for them). */
function tolerance(source: string): number {
  return /\b(sin|cos|tan)\(/.test(source) ? 1e-3 : 1e-5;
}

// prettier-ignore
const INTEGER_PROGRAMS: [unknown, Point[]][] = [
  [['Mod', 'n', 7], [{ n: 16777215 }, { n: -16777215 }, { n: 12345 }]],
  [['Mod', 'n', 'm'], [{ n: 16777215, m: 3 }, { n: 16777214, m: -5 }, { n: -7, m: 3 }, { n: -15000000, m: 6000001 }]],
  [['Floor', ['Divide', 'n', 'm']], [{ n: 16777215, m: 3 }, { n: -7, m: 2 }, { n: 16777213, m: 4096 }]],
  [['Add', 'n', 'm'], [{ n: 16777214, m: 1 }, { n: -16777215, m: 16777215 }]],
  [['Multiply', 'n', 'm'], [{ n: 4095, m: 4097 }, { n: -4096, m: 4096 }]],
  [['Sum', 'k', ['Limits', 'k', 1, 'n']], [{ n: 5000 }, { n: 0 }, { n: -3 }]],
  [['Product', 'k', ['Limits', 'k', 1, 'n']], [{ n: 10 }, { n: 0 }]],
  [['Round', 'x'], [{ x: 2.5 }, { x: -2.5 }, { x: 0.49999997 }, { x: 4194304.5 }, { x: -0.5 }]],
  [['Equal', 'n', 'm'], [{ n: 16777215, m: 16777214 }, { n: 16777215, m: 16777215 }]],
  [['Mod', ['Negate', 'n'], 4], [{ n: 7 }, { n: 16777215 }]],
];

(chromiumAvailable() ? describe : describe.skip)(
  'IR slice: GLSL run in WebGL2',
  () => {
    let browser: {
      newPage(): Promise<{
        evaluate: (f: unknown, a: unknown) => Promise<unknown>;
      }>;
      close(): Promise<void>;
    };
    let run: (
      jobs: Job[]
    ) => Promise<{ error?: string; values?: number[][] }[]>;
    beforeAll(async () => {
      const { chromium } = require('playwright-core');
      browser = await chromium.launch({
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
      });
      const page = await browser.newPage();
      run = (jobs) => page.evaluate(runJobs, jobs) as never;
    }, 60_000);
    afterAll(async () => browser?.close());

    test('the shaders give the JavaScript values, with the passes on and off', async () => {
      // The programs whose JavaScript values at every point are finite: a
      // shader's NaN and infinity are not specified by GLSL ES 3.00.
      const cases = PROGRAMS.flatMap((json) => {
        const expr = ce.box(json as never);
        // A list of run-time length, a Map, a recursion: GLSL declines.
        try {
          compileSlice(expr, { target: 'glsl' });
        } catch (e) {
          if (e instanceof Decline) return [];
          throw e;
        }
        // GLSL gives NaN for the root of a negative radicand of an index
        // that is not an odd integer (`_gpu_ir_root`; README, the real
        // functions), where JavaScript gives the real root of an odd
        // denominator: its points with x < 0 are not compared.
        const points = pointsFor(expr).filter(
          (p) =>
            !(
              JSON.stringify(json) === '["Root","x",2.5]' && (p.x as number) < 0
            )
        );
        const { run: js } = compileSlice(expr, { target: 'javascript' });
        const expected = points.map(
          (p) => [js(p)].flat(2) as (number | boolean)[]
        );
        if (
          expected
            .flat()
            .some((v) => typeof v === 'number' && !Number.isFinite(v))
        )
          return [];
        return [
          {
            json,
            points,
            expected,
            on: job(json, points),
            off: job(json, points, false),
          },
        ];
      });
      const on = await run(cases.map((c) => c.on));
      const off = await run(cases.map((c) => c.off));
      const failures: string[] = [];
      cases.forEach((c, i) => {
        const r = on[i];
        if (r.error !== undefined)
          return failures.push(`${JSON.stringify(c.json)}: ${r.error}`);
        const t = tolerance(c.on.source);
        if (
          !r.values!.every((row, j) =>
            row.every((g, k) => close(g, off[i].values![j][k], t))
          )
        )
          failures.push(
            `${JSON.stringify(c.json)}: passes on ${JSON.stringify(r.values)}, off ${JSON.stringify(off[i].values)}`
          );
        c.expected.forEach((e, j) => {
          const got = r.values![j].slice(0, e.length);
          if (!e.every((v, k) => close(got[k], v, t)))
            failures.push(
              `${JSON.stringify(c.json)} at ${JSON.stringify(c.points[j])}: ${got} vs ${e}`
            );
        });
      });
      const points = cases.reduce((n, c) => n + c.points.length, 0);
      // Statistics for a reader of the run, printed on request only.
      if (process.env.CE_TEST_REPORT)
        console.log(
          `GLSL: ${cases.length} programs at ${points} points, ${failures.length} failures`
        );
      expect(cases.length).toBeGreaterThanOrEqual(30);
      expect(failures).toEqual([]);
    }, 180_000);

    test('integer programs within 2^24 give the interpreter value exactly', async () => {
      const results = await run(
        INTEGER_PROGRAMS.map(([json, points]) => job(json, points))
      );
      const failures: string[] = [];
      INTEGER_PROGRAMS.forEach(([json, points], i) => {
        const r = results[i];
        if (r.error !== undefined)
          return failures.push(`${JSON.stringify(json)}: ${r.error}`);
        points.forEach((p, j) => {
          const expected = interpret(ce, ce.box(json as never), p);
          const got = r.values![j][0];
          if (
            got !==
            (typeof expected === 'boolean' ? Number(expected) : expected)
          )
            failures.push(
              `${JSON.stringify(json)} at ${JSON.stringify(p)}: ${got} vs ${String(expected)}`
            );
        });
      });
      expect(failures).toEqual([]);
    }, 60_000);
  }
);

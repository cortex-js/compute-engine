import { ComputeEngine, compile } from '../../src/compute-engine.ts';
import { executeEpsil } from '../../src/epsil.ts';
import { runtimeOf } from '../../src/compute-engine/compilation/ir/print-js.ts';
import { snapshots } from '../frame/fields.mjs';
import { check, compileAll, sample, sources } from './measure.mjs';

function equal(a, b, label) {
  if (Array.isArray(a)) {
    check(Array.isArray(b), label);
    check(a.length === b.length, label);
    for (let i = 0; i < a.length; i++) equal(a[i], b[i], label);
  } else if (typeof a === 'number')
    check(Object.is(a, b), label + ' ' + a + ' / ' + b);
  else check(Object.is(a.re, b.re) && Object.is(a.im, b.im), label);
}

const log = (x) => console.log(JSON.stringify(x));

function bench(methods, rounds = 16) {
  const keys = Object.keys(methods);
  let checksum = 0;
  const times = sample(
    keys,
    (k, i) => {
      checksum += methods[k](i);
    },
    8,
    rounds
  );
  check(Number.isFinite(checksum), 'checksum');
  return times;
}

function controls(source, timed) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const result = executeEpsil(ce, source);
  check(!result.diagnostics?.some((d) => d.severity === 'error'), 'PDE setup');
  for (const [name, type] of Object.entries({
    x: 'real',
    t: 'real',
    n: 'integer',
    m: 'integer',
    L: 'list<real>',
  }))
    ce.declare(name, type);
  const sum = (term, hi = 'n', k = 'k') => ['Sum', term, ['Limits', k, 1, hi]];
  ce.declare('projectWave', 'function');
  ce.assign(
    'projectWave',
    ce.box([
      'Function',
      ['Add', ['Multiply', 'u', ['Sin', 's']], ['Cos', 's']],
      'u',
      's',
    ])
  );
  let h = 'u';
  for (let i = 0; i < 26; i++)
    h = ['Abs', ['Subtract', ['Multiply', 0.93, h], 0.37]];
  ce.declare('waveScore', 'function');
  ce.assign(
    'waveScore',
    ce.box([
      'Function',
      ['Add', ['Multiply', h, ['Sin', 's']], ['Cos', 's']],
      'u',
      's',
    ])
  );
  function score(u, s) {
    for (let i = 0; i < 26; i++) u = Math.abs(0.93 * u - 0.37);
    return u * Math.sin(s) + Math.cos(s);
  }
  function scalar(label, json, inputs, term, repeats = 2048) {
    // Keep short cases above the JSC clock resolution.
    if (label === 'helper' || label === 'varying') repeats = 128;
    const expr = ce.box(json);
    const { variants, compileMs, stats } = compileAll(
      () => compile(expr, { fallback: false }),
      timed
    );
    const { unique, shape } = sources(variants);
    for (const point of inputs) {
      const count = point.L ? point.L.length : point.n;
      let ref = 0;
      for (let k = 1; k <= count; k++) ref += term(k, point);
      const base = variants.stock.run(point);
      check(
        Math.abs(base - ref) <= 1e-11 * Math.max(1, Math.abs(ref)),
        label + ' oracle: ' + base + '/' + ref
      );
      for (const [policy, v] of Object.entries(variants))
        equal(base, v.run(point), label + policy);
    }
    if (label === 'fixed')
      check(
        stats.guaranteed.moves > 0 && shape.guaranteed.alias === 'stock',
        'fixed trip count'
      );
    if (label === 'scalar')
      check(Object.keys(unique).length === 1, 'scalar source');
    if (label === 'distinct') check(stats.summary.roots === 2, 'distinct');
    if (label === 'helper')
      check(
        stats.summary.roots === 2 && !shape.summary.alias,
        'helper not split'
      );
    if (label === 'varying' || label === 'mixed' || label === 'small')
      check(stats.summary.roots === 0, 'varying recipe');
    if (label === 'taken') check(stats.arms.roots === 1, 'arm not lifted');
    if (label === 'collection')
      check(!shape.off.alias, 'LICM switch did not fire');
    if (label === 'nested') check(!shape.off.alias, 'nested not sensitive');
    const calls = {};
    if (
      !timed &&
      [
        'helper',
        'two-sites',
        'varying',
        'mixed',
        'small',
        'taken',
        'skipped',
      ].includes(label)
    ) {
      const sin = Math.sin,
        cos = Math.cos;
      for (const [k, v] of Object.entries(variants)) {
        let count = 0;
        try {
          Math.sin = (x) => {
            count++;
            return sin(x);
          };
          Math.cos = (x) => {
            count++;
            return cos(x);
          };
          v.run(inputs[0]);
          calls[k] = count;
        } finally {
          Math.sin = sin;
          Math.cos = cos;
        }
      }
      if (label === 'helper')
        check(calls.stock === 1024 && calls.summary === 2, 'helper count');
      if (label === 'taken' || label === 'skipped')
        check(
          calls.stock === (label === 'taken' ? 512 : 0) && calls.arms === 1,
          'arm count'
        );
      if (label === 'two-sites')
        check(calls.stock === 2048 && calls.summary === 4, 'two call sites');
    }
    const methods = {};
    for (const [k, v] of Object.entries(unique))
      methods[k] = () => {
        let s = 0;
        for (let j = 0; j < repeats; j++) s += v.run(inputs[j % 2]);
        return s;
      };
    log({
      label,
      shape,
      stats,
      calls,
      compileMs,
      repeats,
      times: timed ? bench(methods) : {},
    });
  }
  const points = [
    { n: 512, x: 900, t: 0.2 },
    { n: 512, x: 800, t: -1.1 },
    { n: 0, x: 0, t: -0 },
    { n: 1, x: 1, t: 0.5 },
  ];
  scalar(
    'scalar',
    ['Add', ['Sin', 't'], ['Multiply', 'x', 'x']],
    points.slice(0, 2).map((p) => ({ ...p, n: 1 })),
    (_, p) => Math.sin(p.t) + p.x * p.x,
    16384
  );
  scalar(
    'fixed',
    sum(['Multiply', 'k', ['Sin', 't']], 512),
    points.slice(0, 2),
    (k, p) => k * Math.sin(p.t)
  );
  const arm = sum(['If', ['Less', 'k', 'x'], ['Sin', 't'], 0]);
  for (const [label, input] of [
    ['taken', points],
    ['skipped', points.map((p) => ({ ...p, x: -1 }))],
  ])
    scalar(label, arm, input, (k, p) => (k < p.x ? Math.sin(p.t) : 0));
  scalar(
    'cheap',
    sum(['Multiply', 'k', ['Add', 'x', 't']]),
    points,
    (k, p) => k * (p.x + p.t)
  );
  scalar(
    'nested',
    sum(sum(['Multiply', ['Sin', ['Multiply', 'k', 't']], 'j'], 'm', 'j')),
    points.map((p) => ({ ...p, m: 32 })),
    (k, p) => Math.sin(k * p.t) * 528,
    128
  );
  scalar(
    'collection',
    sum(['Multiply', ['Max', 'L'], ['At', 'L', 'k']], ['Length', 'L']),
    [0, 1].map((j) => ({
      L: Array.from({ length: 256 }, (_, k) => Math.sin(k + j)),
    })),
    (k, p) => Math.max(...p.L) * p.L[k - 1],
    512
  );
  scalar(
    'small',
    sum(['projectWave', 'k', 't']),
    points,
    (k, p) => k * Math.sin(p.t) + Math.cos(p.t)
  );
  scalar('helper', sum(['waveScore', 'k', 't']), points, (k, p) =>
    score(k, p.t)
  );
  scalar(
    'two-sites',
    sum(['Add', ['waveScore', 'k', 't'], ['waveScore', 'k', 'x']]),
    points,
    (k, p) => score(k, p.t) + score(k, p.x),
    128
  );
  scalar(
    'distinct',
    sum(['Add', ['waveScore', 'k', 't'], ['waveScore', ['Add', 'k', 1], 'x']]),
    points,
    (k, p) => score(k, p.t) + score(k + 1, p.x),
    128
  );
  scalar(
    'mixed',
    sum([
      'Add',
      ['waveScore', 'k', 't'],
      ['waveScore', 'k', ['Multiply', 'k', 't']],
    ]),
    points,
    (k, p) => score(k, p.t) + score(k, k * p.t),
    128
  );
  scalar(
    'varying',
    sum(['waveScore', 'k', ['Multiply', 'k', 't']]),
    points,
    (k, p) => score(k, k * p.t)
  );
  for (const [label, types] of Object.entries({
    thomas: ['real', 'real', 'real', 'list<real>'],
    thetaMethod: ['list<real>', 'real', 'integer', 'real'],
  })) {
    const args = types.map((_, i) => 'arg_' + (i + 1));
    const expr = ce.box([
      'Function',
      [label, ...args],
      ...args.map((x, i) => ['Typed', x, "'" + types[i] + "'"]),
    ]);
    const { variants, compileMs, stats } = compileAll(
      () => compile(expr, { fallback: false }),
      timed
    );
    const { shape, unique } = sources(variants);
    const heat = label === 'thetaMethod',
      n = 256;
    const input = Array.from({ length: n }, (_, i) =>
      heat
        ? i === n - 1
          ? 0
          : Math.sin((Math.PI * i) / (n - 1))
        : Math.sin(i * 0.04) + Math.cos(i * 0.73)
    );
    const call = (v) =>
      heat ? v.run(input, 4, 10, 0.5) : v.run(-1, 4, -1, input);
    const base = call(variants.stock);
    const s = 8 * Math.sin(Math.PI / (2 * (n - 1))) ** 2;
    for (let i = 0; i < n; i++) {
      const got = heat
        ? base[i]
        : 4 * base[i] - (base[i - 1] ?? 0) - (base[i + 1] ?? 0);
      const want = heat ? input[i] * ((1 - s) / (1 + s)) ** 10 : input[i];
      check(Math.abs(got - want) < 2e-11, label + ' residual');
    }
    for (const v of Object.values(variants)) equal(base, call(v), label);
    const methods = {};
    for (const [k, v] of Object.entries(unique))
      methods[k] = () => {
        let checksum = 0;
        for (let i = 0; i < 128; i++) checksum += call(v)[i];
        return checksum;
      };
    log({
      label,
      shape,
      stats,
      compileMs,
      repeats: 128,
      times: timed ? bench(methods) : {},
    });
  }
}

function reader(
  { key, field, variants, prepared, compileMs, stats },
  timed,
  only
) {
  const { shape, unique } = sources(variants);
  if (!field) return log({ key, shape, stats });
  const [doc, , left, right, bottom, top] = field;
  const n = 16384,
    width = top === bottom ? n : 128;
  const frames = snapshots();
  const xs = Float64Array.from(
    { length: n },
    (_, i) => left + (right - left) * (((i % width) + 0.5) / width)
  );
  const ys = Float64Array.from(
    xs,
    (_, i) =>
      bottom + (top - bottom) * (((Math.floor(i / width) + 0.5) * width) / n)
  );
  const candidates = { ...unique };
  for (const [k, v] of Object.entries(prepared))
    if (
      v.size &&
      !Object.values(candidates).some(
        (a) =>
          a.setup === v.setup && a.code === v.code && a.preamble === v.preamble
      )
    )
      candidates['frame_' + k] = v;
  const preparedShape = sources(
    Object.fromEntries(
      Object.entries(prepared).map(([k, v]) => [
        k,
        { ...v, preamble: v.preamble + v.setup },
      ])
    )
  ).shape;
  const methods = {},
    ref = new Float64Array(n),
    imag = new Float64Array(n);
  for (const [k, v] of Object.entries(candidates)) {
    if (only && only !== k) continue;
    const frame = new Float64Array(v.size ?? 0),
      sys = runtimeOf();
    const evaluate = Function(
      '_SYS',
      '_frame',
      v.preamble + '\nreturn function(_){return (' + v.code + ')}'
    )(sys, frame);
    const refresh = Function('_SYS', '_frame', '_', v.setup ?? '').bind(
      null,
      sys,
      frame
    );
    methods[k] = (index, compare = false) => {
      const row = frames[index % 4];
      if (v.size) refresh(row);
      let total = 0;
      for (let j = 0; j < n; j++) {
        row.x = xs[j];
        row.y = ys[j];
        const value = evaluate(row);
        const x = doc === 'exoplanet-transit' ? value.re : value;
        const y = doc === 'exoplanet-transit' ? value.im : 0;
        if (compare && k !== 'stock') {
          if (!Object.is(x, ref[j]) || !Object.is(y, imag[j]))
            throw Error(key + ' ' + k + ' ' + j);
        } else if (compare) {
          ref[j] = x;
          imag[j] = y;
        }
        total += (Number.isFinite(x) ? x : 0) + (Number.isFinite(y) ? y : 0);
      }
      return total;
    };
  }
  if (only) {
    check(methods[only], 'Missing isolated variant ' + only);
    return log({ key, only, times: bench(methods, 32) });
  }
  for (let i = 0; i < 4; i++) {
    for (const fn of Object.values(methods)) fn(i, true);
    check(new Set(ref).size >= 10 && ref.some(Number.isFinite), key + ' flat');
  }
  log({
    key,
    stats,
    shape,
    preparedShape,
    compileMs,
    times: timed ? bench(methods) : {},
  });
}

export function run(engine, source, cases, timed, only) {
  log({ engine });
  if (!only) controls(source, timed);
  for (const c of cases) reader(c, timed, only);
}

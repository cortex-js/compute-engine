// CE_IR_CHECKS=1 node --import tsx scripts/probe-matrix-results.mjs
// Add --webgl to render every accepted GLSL result, --why for declines.
// Each cell reports JavaScript (J) and GLSL (G). A dot means a decline.
// Skip inapplicable combinations (--), including trace of nonsquare matrices.
import assert from 'node:assert/strict';
import { ComputeEngine } from '../src/compute-engine.ts';
import { compile } from '../src/compile.ts';
import { executeEpsil } from '../src/epsil.ts';
import { isCompileDeclineError } from '../src/compute-engine/compilation/diagnostics.ts';

const rows = {
  Column: '[[n],[n+1]]',
  Pair: '[[n,n+1],[n+2,n+3]]',
  Triple: '[[n,2,3],[4,n,6]]',
  Four: '[[n,2,3,4],[5,6,n,8]]',
  Wide: '[[n,2,3,4,5],[1,2,3,4,n]]',
  Fixed: 'map(i => [i,n], 1..3)',
  Dynamic: 'map(i => [i,n], 1..n)',
  Uniform: 'map(i => 1..n, 1..n)',
  Ragged: 'map(i => 1..i, 1..n)',
  Uneven: '[[n],[n,n+1]]',
  Cube: '[[[n],[n+1]]]',
};
const contexts = {
  Inferred: ['', 'X'],
  Local: ['', 'let t = X; t'],
  Nested: ['list<list<integer>>', 'X'],
  Matrix: ['matrix<integer>', 'X'],
  FixedType: ['matrix<integer^2x2>', 'X'],
  At: ['', 'make(n)[1][1]'],
  Length: ['', 'length(make(n))'],
  Transpose: ['', 'transpose(make(n))'],
  InlineTranspose: ['', 'transpose(X)'],
  InlineTrace: ['', 'trace(X)'],
  Trace: ['', 'trace(make(n))'],
};
function plain(x) {
  if (x.operator === 'Tuple') return x.ops.map(plain);
  if (x.isCollection) return [...x.each()].map(plain);
  if (x.numericValue != null && Number.isFinite(x.re)) return x.re;
  throw Error(JSON.stringify(x.json).slice(0, 80));
}

function applicable(key, k) {
  if (key === 'Cube') return ['Inferred', 'Local'].includes(k);
  if (k === 'FixedType') return key === 'Pair';
  if (k.endsWith('Trace')) return ['Pair', 'Uniform'].includes(key);
  if (k.startsWith('Inline')) return key === 'Uniform';
  if (['Uneven', 'Ragged'].includes(key))
    return !['Transpose', 'Matrix'].includes(k);
  return true;
}
const shaders = [],
  values = [];
function checkShader(name, c, n, expected) {
  const matrix = Array.isArray(expected);
  const type = matrix
    ? `vec${expected[0].length}[${expected.length}]`
    : 'float';
  const body = c.code.includes(';') ? c.code : 'return ' + c.code + ';';
  // Read each cell independently so a transposition cannot hide in a sum.
  for (const [i, row] of (matrix ? expected : [[expected]]).entries()) {
    for (const [j, value] of row.entries()) {
      const index = matrix ? `[${i}][${j}]` : '';
      shaders.push({
        name: `${name}(${n})${index}`,
        uniforms: { u_n: n },
        source: `#version 300 es
precision highp float;
uniform float u_n;
out vec4 fragColor;
${c.preamble ?? ''}
${type} probeResult(float n) { ${body} }
void main(){ fragColor=vec4(probeResult(u_n)${index},0.0,0.0,1.0); }`,
      });
      values.push(value);
    }
  }
}
let total = 0,
  js = 0,
  glsl = 0;
const inputs = [1, 2, 3];
const webgl = process.argv.includes('--webgl');
console.log('Columns', Object.keys(contexts).join(' '));
for (const [key, x] of Object.entries(rows)) {
  const report = [];
  for (const [k, [t, b]] of Object.entries(contexts)) {
    if (!applicable(key, k)) {
      report.push('--');
      continue;
    }
    total++;
    const name = key + '.' + k;
    const ce = new ComputeEngine();
    ce.declare('n', 'integer');
    const src =
      (b.includes('make') ? 'function make(n:integer){ ' + x + ' }\n' : '') +
      'function sample(n:integer) ' +
      (t ? '-> ' + t : '') +
      ' { ' +
      b.replace('X', x) +
      ' }';
    const errors = executeEpsil(ce, src).diagnostics.filter(
      (x) => x.severity === 'error'
    );
    assert.deepEqual(errors, [], src);
    const call = ce.expr(['sample', 'n']);
    const exp = inputs.map((n) => plain(ce.expr(['sample', n]).evaluate()));
    let result = '';
    for (const to of ['javascript', 'glsl']) {
      let c;
      try {
        c = compile(call, { to, fallback: false });
      } catch (e) {
        if (!isCompileDeclineError(e)) throw e;
        if (process.argv.includes('--why'))
          console.error(name, to, String(call.type), e.message);
        result += '.';
        continue;
      }
      if (to === 'javascript') {
        assert.deepEqual(
          inputs.map((n) => c.run({ n })),
          exp,
          name
        );
        js++;
        result += 'J';
      } else {
        if (webgl) inputs.forEach((n, i) => checkShader(name, c, n, exp[i]));
        glsl++;
        result += 'G';
      }
    }
    report.push(result);
  }
  console.log(key, report.join(' '));
}
console.log(`JavaScript ${js}/${total}, GLSL ${glsl}/${total}`);
if (webgl) {
  const { GlslDriver } = await import('./glsl-check/glsl-driver.ts');
  const driver = await GlslDriver.start();
  try {
    const results = await driver.evaluate(shaders);
    assert.equal(results.length, values.length);
    results.forEach((r, i) => {
      assert.ok(r.ok, r.name + ' ' + r.log);
      assert.equal(r.value, values[i], r.name);
    });
    console.log(values.length, 'WebGL values matched');
  } finally {
    await driver.stop();
  }
}

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileEpsil } from '../../src/epsil/compile-program.js';

function extract(file: string, pattern: RegExp) {
  const source = readFileSync(
    join(__dirname, 'applications', file + '.epsil'),
    'utf8'
  );
  const match = source.match(pattern);
  if (!match) throw Error('Missing declaration in ' + file);
  return match[0];
}

const inputs = { offset: 'real' } as const;
function program(source: string) {
  const result = compileEpsil(source, { inputs });
  if (result.kind !== 'compiled') throw Error(result.message);
  return result.program;
}

const tuple = 'type node = tuple<x: real, y: real>';
const record = `type Point = record{x: real, y: real}
function Point(x: real, y: real) { {x:y, y:x} }`;

describe('Standalone nominal tuples and records', () => {
  test('the quaternion conjugate returns a named tuple', () => {
    const file = 'computational-geometry';
    const compiled = program(
      [
        extract(file, /^type Quat = .*$/m),
        extract(file, /^conj\(q: Quat\).*$/m),
        'let r: Quat = conj(Quat(1,offset,3,4))',
        'r.w + r.x',
      ].join('\n')
    );
    expect(compiled.services).toEqual([]);
    expect(compiled.code).not.toMatch(/Quat|DeclareType|_tag/);
    const entry = compiled.link();
    expect(entry.run({ offset: 2 })).toBe(-1);
    expect(entry.run({ offset: -7 })).toBe(8);
  });

  test('documentation on a graph edge does not change its type', () => {
    const type = extract(
      'graph-algorithms',
      /^\/\/\/ A weighted edge.*\ntype Edge = .*$/m
    );
    const entry = program(
      type + '\nlet e = Edge(1, 2, offset)\ne.w + e.v'
    ).link();
    expect(entry.run({ offset: 3 })).toBe(5);
  });

  test('the robot tool keeps its single field', () => {
    const type = extract('robot-kinematics/main', /^type Tool = .*$/m);
    expect(
      program(type + '\nlet t = Tool(offset)\nt.length')
        .link()
        .run({ offset: 0.12 })
    ).toBe(0.12);
  });

  test('the quadrature constructor keeps list fields and drops degree', () => {
    const source = extract(
      'interpolation-quadrature',
      /^type rule = .*\nfunction rule\(.*$/m
    );
    const entry = program(
      source +
        `
let r = rule([offset,2], [3,4], 1)
r.nodes[1] * r.weights[1]`
    ).link();
    expect(entry.run({ offset: 2 })).toBe(6);
    expect(entry.run({ offset: -7 })).toBe(-21);
  });

  test('record construction runs the declared body before a typed call', () => {
    const entry = program(
      record +
        `
function score(p: Point) -> real { p.x + 2*p.y }
let q: Point = Point(offset,4)
score(q)`
    ).link();
    expect(entry.run({ offset: 2 })).toBe(8);
    expect(entry.run({ offset: -7 })).toBe(-10);
  });

  test.each([
    tuple +
      '\ntype other = tuple<x: real, y: real>\nfunction get(p: node) { p.x }\nget(other(offset,4))',
    record +
      '\ntype Other = record{x: real, y: real}\nfunction Other(x: real, y: real) { {x,y} }\nfunction get(p: Point) { p.x }\nget(Other(offset,4))',
    tuple + '\nnode(offset,"text").x',
    record + '\nfunction get(p: Point) { p.x }\nget({x:offset,y:4})',
  ])('rejects an incompatible nominal argument in %s', (source) => {
    expect(compileEpsil(source, { inputs }).kind).toBe('invalid');
  });

  test.each([
    tuple + '\nfunction node(x: real, y: real) { {x:y,y:x} }\nnode(offset,4).x',
    record.replace('{x:y, y:x}', '{x}') + '\nPoint(offset,4).x',
    record.replace('{x:y, y:x}', '{x:offset,y:y}') + '\nPoint(1,4).x',
    'type Point = record{x: real, y: real}\nPoint(offset,4).x',
    'type Point = record{x: real, y: real}\nfunction Point(p) { {x:p,y:p} }\n4',
    'type Pair<T> = tuple<x: T, y: T>\n1',
    'type counter = object{n: real}\ncounter(n: offset)',
    tuple + '\nnode(offset,4)',
  ])('declines unsupported construction or escape in %s', (source) => {
    expect(compileEpsil(source, { inputs }).kind).toBe('declined');
  });
});

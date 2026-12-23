import { parseType } from '../../src/common/type/parse.js';
import { ComputeEngine, isFunction, isNumber } from '../../src/compute-engine.js';
import {
  boxValue,
  readValue,
  valueCodec,
  type MachineValue,
  type ValueCodec,
} from '../../src/epsil/machine-value-codec.js';

const ce = new ComputeEngine({ precision: 'machine' });

const fixtures: [ValueCodec, MachineValue][] = [
  ['boolean', false],
  ['string', "a'\n👩‍🔬"],
  ['real', -0],
  ['list<boolean>', [true, false]],
  ['list<string>', ['', 'é', '👩‍🔬']],
  ['list<real>', [0, -0, 2, Number.MIN_VALUE, Number.MAX_VALUE]],
  ['list<real>', []],
];

test.each(fixtures)('round trip %s through machine Core', (codec, input) => {
  expect(valueCodec(parseType(codec))).toBe(codec);
  const value = boxValue(ce, codec, input);
  const output = readValue(ce, codec, value);
  expect(output).toStrictEqual(input);
  if (Array.isArray(input)) {
    expect(output).not.toBe(input);
    expect(readValue(ce, codec, value)).not.toBe(output);
  }
});

test.each([
  'integer',
  'character',
  'real | boolean',
  'list<integer>',
  'list<character>',
  'list<list<real>>',
  'vector<real>',
  'matrix<real>',
  'tensor<real>',
  'real<0..>',
])('no implicit representation for %s', (type) => {
  expect(valueCodec(parseType(type))).toBeUndefined();
});

test('machine list atoms retain inexactness, initial values and order', () => {
  const xs = [-0, 2];
  const value = boxValue(ce, 'list<real>', xs);
  xs[0] = 12;
  if (!isFunction(value, 'List')) throw Error('Expected Core List.');
  expect(value.ops.every((x) => isNumber(x) && !x.isExact)).toBe(true);
  expect(readValue(ce, 'list<real>', value)).toEqual([-0, 2]);
});

test('decline inputs that Core would change', () => {
  for (const text of ['e\u0301', '\ud800', '\udfff']) {
    expect(() => boxValue(ce, 'string', text)).toThrow(TypeError);
    expect(() => boxValue(ce, 'list<string>', [text])).toThrow(TypeError);
  }
  for (const x of [NaN, Infinity, -Infinity]) {
    expect(() => boxValue(ce, 'list<real>', [x])).toThrow(TypeError);
    expect(readValue(ce, 'real', ce.number(x))).toBe(x);
  }
});

test('reject holes, Epsil tags and mixed representations', () => {
  for (const tag of ['_tuple', '_array', '_set']) {
    const tagged = Object.defineProperty([1], tag, { value: true });
    expect(() => boxValue(ce, 'list<real>', tagged)).toThrow(TypeError);
  }
  for (const bad of [new Array(1), [false, 1], [[1]], new Uint8Array([1])])
    expect(() => boxValue(ce, 'list<real>', bad)).toThrow(TypeError);
  expect(() => boxValue(ce, 'boolean', 1)).toThrow(TypeError);
  expect(() => readValue(ce, 'string', ce.character('x'))).toThrow(TypeError);
  for (const bad of [
    ce._fn('Tuple', [ce.True]),
    ce._fn('List', [ce.True, ce.Zero]),
    ce._fn('List', [ce.Nothing]),
    ce._fn('List', new Array(1)),
  ])
    expect(() => readValue(ce, 'list<boolean>', bad)).toThrow(TypeError);
});

test('reject a foreign engine, even inside the result', () => {
  const other = new ComputeEngine({ precision: 'machine' });
  expect(() => readValue(ce, 'boolean', other.True)).toThrow(TypeError);
  expect(() => readValue(ce, 'list<real>', other._fn('List', []))).toThrow(
    TypeError
  );
  const mixed = ce._fn('List', [other.Zero]);
  expect(() => readValue(ce, 'list<real>', mixed)).toThrow(TypeError);
  other.precision = 50;
  expect(() => boxValue(other, 'string', 'a')).toThrow(TypeError);
  expect(() => readValue(other, 'string', other.string('a'))).toThrow(TypeError);
});

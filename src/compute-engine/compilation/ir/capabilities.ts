/**
 * What the lowering can use in each configuration of the compiler: a target
 * and a mode. The lowering (`lower*.ts`) reads this record (`cx.can`) and
 * tests no name of a target or of a mode, so that each test says what it
 * needs, and a new mode is a new row of `CAPABILITIES`.
 *
 * Several fields have the same value in every configuration of today. Each
 * one is a reason of its own: use the field that names the reason, or add one.
 *
 * What a target can print is in `TARGETS` of `index.ts`.
 */

export type Capabilities = {
  /** How a number is held: a machine number, a `bigint` (integers only), or
   *  an interval that encloses the value. */
  readonly numbers: 'double' | 'bigint' | 'interval';
  /** A number of no declared type can be complex. */
  readonly complex: boolean;
  /** A list of a length known only at run time. */
  readonly runtimeLengths: boolean;
  /** The operations on lists of a run-time length that test it: rows of a
   *  run-time length, two lengths compared by the code, an endless list, an
   *  empty list whose elements get their type later. */
  readonly dynamicLists: boolean;
  /** Strings, records and dictionaries. */
  readonly records: boolean;
  /** What only a program of statements has: a list local that the block
   *  writes, a loop with no bound, a parallel loop, the numeric derivative
   *  of a function, a colour object of the host. */
  readonly hostProgram: boolean;
  /** Values whose type is known only at run time (README, "Sum values"). */
  readonly sumValues: boolean;
  /** Mutable arrays and objects of the engine. */
  readonly objects: boolean;
  /** The program is the text of a shader, whose inputs the host binds. */
  readonly shader: boolean;
  /** Arrays, and records of numbers, that are inputs of a shader. */
  readonly shaderInputs: boolean;
  /** The closed form of a definite integral, in place of the quadrature. */
  readonly closedIntegrals: boolean;
  /** A quadrature at run time: it runs where the closed form of an integral
   *  is NaN. Without it, the closed form is the value alone. */
  readonly quadrature: boolean;
  /** The whole JavaScript runtime, on doubles: what the `bigint` mode does not
   *  have, for reasons of each test (README, "The `bigint` mode"). A new test
   *  that needs a part of it that has a name should have a field of its own. */
  readonly fullRuntime: boolean;
  /** The name of the target that a compile handler of the host receives. It
   *  is not a test of what the target can do. */
  readonly handlerTarget: 'javascript' | 'interval-javascript' | 'glsl';
};

const JAVASCRIPT: Capabilities = Object.freeze({
  numbers: 'double',
  complex: false,
  runtimeLengths: true,
  dynamicLists: true,
  records: true,
  hostProgram: true,
  sumValues: true,
  objects: true,
  shader: false,
  shaderInputs: false,
  closedIntegrals: true,
  quadrature: true,
  fullRuntime: true,
  handlerTarget: 'javascript',
});

const GLSL: Capabilities = Object.freeze({
  numbers: 'double',
  complex: false,
  runtimeLengths: false,
  dynamicLists: false,
  records: false,
  hostProgram: false,
  sumValues: false,
  objects: false,
  shader: true,
  shaderInputs: true,
  closedIntegrals: true,
  quadrature: false,
  fullRuntime: false,
  handlerTarget: 'glsl',
});

/** The configurations of the compiler. The modes `bigint` and `interval`
 *  exist on JavaScript only. */
export const CAPABILITIES = {
  javascript: {
    strict: JAVASCRIPT,
    complex: Object.freeze({ ...JAVASCRIPT, complex: true, objects: false }),
    bigint: Object.freeze({
      ...JAVASCRIPT,
      numbers: 'bigint',
      sumValues: false,
      objects: false,
      fullRuntime: false,
    }),
    interval: Object.freeze({
      ...JAVASCRIPT,
      numbers: 'interval',
      dynamicLists: false,
      records: false,
      hostProgram: false,
      sumValues: false,
      objects: false,
      closedIntegrals: false,
      fullRuntime: false,
      handlerTarget: 'interval-javascript',
    }),
  },
  glsl: {
    strict: GLSL,
    complex: Object.freeze({ ...GLSL, complex: true, shaderInputs: false }),
  },
} as const satisfies Record<string, Record<string, Capabilities>>;

/** The capabilities of a target in a mode, `undefined` where the target does
 *  not have the mode. */
export function capabilitiesOf(
  target: keyof typeof CAPABILITIES,
  mode: 'strict' | 'complex' | 'bigint' | 'interval' = 'strict'
): Capabilities | undefined {
  const modes: Partial<Record<typeof mode, Capabilities>> =
    CAPABILITIES[target];
  return modes[mode];
}

import { analyzers, binaryLogic, variadicLogic } from './machine-logic.js';
import { numericProvider } from './machine-numeric-service.js';
import {
  hasBinaryIR,
  machineAlternatives,
  numericService,
} from '../compute-engine/library/machine-alternatives.js';
import type { ListProviders } from '../compute-engine/compilation/javascript-list-providers.js';
import { isLibraryOperator } from '../compute-engine/library-shadowing.js';
import { basisRow } from './machine-basis.js';
import type { KernelFacts } from './machine-kernels.js';
import type { ScalarCatalog, ScalarSite } from './machine-catalog.js';
import type { Expression } from '../compute-engine.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  symbol,
} from '../math-json/utils.js';
import { mathHeads, scalarArities } from './machine-math.js';
import { tensors } from './machine-tensors.js';
import { UnsupportedProgram } from './machine-patterns.js';
import type { machineSelection } from './machine-selection.js';

// Epsil accepts overloads that the standalone runtime cannot implement.
// Describe the target here, including defaults and variadic families.
// Keep opaque runtime signatures opaque. A service that consumes a whole
// sample cannot safely be treated as an elementwise scalar operation.
const quantile = Object.freeze({
  arguments: Object.freeze(['sample-or-law', 'broadcast'] as const),
  result: 'shape-of-second',
} as const);
const integral = Object.freeze({
  arguments: Object.freeze([
    'repeated-pure-callback',
    'scalar',
    'scalar',
  ] as const),
  result: 'scalar',
} as const);

type Contract = {
  min: number;
  max: number;
  shape?: typeof integral | typeof quantile;
  activation?: boolean;
  failure?: 'value-or-throw';
  math?: string;
};
const signatures = new Map<string, Contract>();
function accepts(
  min: number,
  max: number,
  names: string,
  options: Omit<Contract, 'min' | 'max'> = {}
) {
  const contract = { min, max, ...options };
  for (const name of names.trim().split(/\s+/)) signatures.set(name, contract);
}

accepts(
  1,
  1,
  `ListFrom Length IsEmpty Rest Most Reverse Utf8 UnicodeScalars Characters
  ToUpperCase ToLowerCase Tally IdentityMatrix GraphemeClusters
  BitCount BitLength NthPrime ChiSquareDistribution _ScalarIndex DictionaryFrom
  Keys Values AssertPresent IsError Timing QuantityMagnitude
  Shape Trace Det Determinant Inverse ConjugateTranspose Re Im Simplify Conjugate Real Sinc Zeros IsTrue IsMissing Counts SetFrom
  PowerSet BellNumber Subfactorial
  Transpose Norm PopulationVariance ArgMax`
);
accepts(
  2,
  2,
  `ND Swap Take Drop DeleteAt Repeat IndexWhere Find MinBy
  DropWhile StartsWith StringCompare IsMatch StringMatch StringMatchAll
  StringRepeat DecimalString RowReduce Kernel BitShiftLeft BitShiftRight
  BitGet ModularInverse NotElement BinCounts CDF GroupBy CountIf Contains
  ContainsSequence UnitConvert Element BesselI Equal NotEqual Less Greater
  ApproxEqual NotApproxEqual LessEqual GreaterEqual IndexOf Intersection SetMinus Complement
  SymmetricDifference SubsetEqual Subset Combinations KroneckerDelta MatrixMultiply MatrixPower Dot Cross LinearSolve`
);
accepts(
  1,
  1,
  'CaseFold CharacterFrom Dedup InterquartileRange Kurtosis Median Quartiles Second Skewness'
);
accepts(
  2,
  2,
  'Append Chunk ChunkBy EndsWith FlatMap Histogram MaxBy TakeWhile'
);
accepts(1, 2, 'TrimStart TrimEnd Correlation');
accepts(1, 2, 'N Covariance');
accepts(1, Infinity, 'Variance StandardDeviation Mode');
accepts(
  2,
  2,
  'LinearRegression LegendreP ChebyshevT ChebyshevU HermiteH LaguerreL'
);
accepts(3, 3, 'PolynomialFit Insert');
accepts(2, 3, 'SlidingWindow Tabulate');
accepts(3, 3, '_IndexSpan Fold BitRotateLeft BitRotateRight');
accepts(1, 1, ['Boole', 'Not', 'Tail', ...analyzers].join(' '), {
  activation: true,
});
accepts(1, Infinity, 'Symbol', { activation: true });
accepts(2, 2, binaryLogic, { activation: true });
accepts(0, Infinity, variadicLogic, { activation: true });
accepts(0, 1, 'Random', { activation: true });
accepts(1, 1, 'RandomShuffle', { activation: true });
accepts(2, 2, 'RandomChoice RandomSample', { activation: true });
accepts(1, 1, 'RuntimeError', { failure: 'value-or-throw' });
accepts(1, 2, 'NumberFrom', { failure: 'value-or-throw' });
accepts(1, 1, 'Differences', { math: 'Subtract' });
accepts(1, 1, 'Sum', { math: 'Add' });
accepts(1, 1, 'Product', { math: 'Multiply' });
for (const [name, shape] of [
  ['NIntegrate', integral],
  ['Quantile', quantile],
] as const) {
  const arity = shape.arguments.length;
  accepts(arity, arity, name, { shape });
}
accepts(
  1,
  1,
  `ErfInv StudentTDistribution ExponentialDistribution
  GeometricDistribution PoissonDistribution`
);
accepts(
  2,
  2,
  `PDF GammaRegularized NormalDistribution
  UniformDistribution BetaDistribution GammaDistribution FRatioDistribution
  BinomialDistribution NegativeBinomialDistribution`
);
accepts(3, 3, 'HypergeometricDistribution BetaRegularized');
accepts(
  1,
  2,
  `Filter ArrayFrom First Last Ordering All Any ArgMin RotateLeft Sort
  StringSplit Trim Unique MatrixRank Permutations Flatten DigitsFrom
  StringJoin RegExp StringFrom ZeroMatrix FromDigits Count`
);
accepts(1, 3, 'IntegerString IntegerDigits Range');
accepts(2, 3, 'Slice Partition PadStart PadEnd Reduce Scan');
accepts(3, 4, 'StringReplace');
accepts(0, Infinity, 'Tuple Join String Set Union Max Min');
accepts(
  1,
  Infinity,
  'By Map Zip BitXor BitOr BitAnd Mean CartesianProduct ErrorCode'
);
accepts(1, 1, 'Fract Color AsHsl AsHsv AsRgb AsOklch AsOklab GamutMap');
accepts(1, 2, 'ColorToString');
accepts(1, 3, 'ContrastingColor');
accepts(
  2,
  2,
  'Distance Hypot Reshape Mandelbrot ColorFromColorspace ColorToColorspace ColorUpdate ColorDelta ColorContrast Colormap'
);
accepts(2, 3, 'ColorMix');
accepts(3, 3, 'Smoothstep Clamp Linspace Julia ColorMatches');
accepts(3, 4, 'Rgb Rgb255 Hsv Hsl Oklch Oklab');
accepts(2, Infinity, 'At Fill');
accepts(3, Infinity, 'ReplaceAt');

/** Whether the runtime has a function with this name that is not a scalar
 * function of `machineMath()`. */
export const isMachineService = (name: string) => signatures.has(name);

function acceptsArity(name: string, arity: number | 'dynamic') {
  if (mathHeads.has(name)) {
    if (arity !== 'dynamic' && scalarArities(name).includes(arity)) return true;
  } else {
    const bounds = signatures.get(name);
    if (
      bounds &&
      (arity === 'dynamic'
        ? (bounds.min === 0 || name === 'CartesianProduct') &&
          bounds.max === Infinity
        : arity >= bounds.min && arity <= bounds.max)
    )
      return true;
  }
  return false;
}

type Context = {
  engine?: Expression['engine'];
  scalar?: ReturnType<ScalarCatalog['planner']>;
  reversedArithmetic: ReadonlySet<Node>;
  checked: ReadonlyMap<Node, Expression>;
  /** Whether the source gives an exact integer exponent. */
  integerExponent: (x: Node) => boolean;
  listProviders?: ListProviders;
  kernels?: KernelFacts;
  references: ReadonlyMap<Node, number>;
  key: (node: Node, name: string) => string | number;
  derivatives: ReadonlyMap<Node, unknown>;
  standard: ReadonlyMap<Node, string>;
  callArity: (node: Node) => number | 'dynamic';
};

export type ServiceCall = Readonly<{
  name: string;
  implementation: string;
  scalar?: ScalarSite;
  numeric?: boolean;
  modular?: boolean;
  signature:
    NonNullable<Expression['operatorDefinition']>['signature'] | undefined;
  arity: number | 'dynamic';
  failure: 'value-or-throw' | 'throw';
  shape: typeof quantile | typeof integral | 'opaque';
  target:
    | { readonly kind: 'declined'; readonly reason: string }
    | { readonly kind: 'activation' }
    | { readonly kind: 'linked'; readonly slot: number };
  residue?: Readonly<{ product: Node; offset?: Node; width?: number }>;
  math?: string;
  tensor?: string;
}>;

// Check each occurrence independently. A specialized lowering may consume
// the occurrence without calling the runtime, so retain the reason until
// selection rather than rejecting an unused service overload.
function semanticRefusal(
  node: Node,
  name: string,
  { references, derivatives, key, checked, integerExponent }: Context
) {
  if (name === 'MatrixPower') {
    const exponent = operands(node)[1];
    if (
      !checked.has(node) ||
      exponent === undefined ||
      !integerExponent(exponent)
    )
      return 'Expected an integer matrix exponent.';
  }
  if (name === 'ND' && !derivatives.has(node))
    return 'Expected a checked derivative.';
  if (signatures.get(name)?.shape?.arguments[0] === 'repeated-pure-callback') {
    // Adaptive sampling may revisit any point. Only accept closed
    // arithmetic and distribution services, with no user calls or writes.
    const fn = operands(node)[0];
    if (!fn || operator(fn) !== 'Function' || operands(fn).length !== 2)
      return 'Expected a literal integrand.';
    const [body, param] = operands(fn);
    const binder = references.get(param);
    const real = (x: Node): boolean => {
      const op = operator(x);
      if (!op)
        return (
          machineValue(x) !== null ||
          (binder !== undefined && references.get(x) === binder)
        );
      if (key(x, op) !== op) return false;
      const args = operands(x);
      if (op === 'PDF' || op === 'CDF') {
        const [law, point] = args;
        const head = operator(law);
        return (
          args.length === 2 &&
          real(point) &&
          (!!symbol(law) ||
            (head.endsWith('Distribution') &&
              key(law, head) === head &&
              operands(law).every(real)))
        );
      }
      return (
        [
          'Add',
          'Subtract',
          'Multiply',
          'Negate',
          'Divide',
          'Exp',
          'Sin',
          'Cos',
        ].includes(op) && args.every(real)
      );
    };
    if (!real(body)) return 'Expected a pure real integrand.';
  }
}

// Keep low bits of an integer product until the consuming reduction.
// Reordering either operation could move a read across an effect.
function residue(
  node: Node,
  name: string,
  context: Context
): ServiceCall['residue'] {
  if (name !== 'Mod' && name !== 'BitRotateLeft' && name !== 'BitRotateRight')
    return;
  const [value, , bits] = operands(node);
  if (value === undefined) return;
  const binary = (x: Node, head: string) =>
    operator(x) === head &&
    operands(x).length === 2 &&
    context.key(x, head) === head &&
    !context.reversedArithmetic.has(x);
  if (name === 'Mod' && binary(value, 'Add')) {
    const [product, offset] = operands(value);
    if (binary(product, 'Multiply')) return Object.freeze({ product, offset });
  }
  if (!binary(value, 'Multiply')) return;
  if (name === 'Mod') return Object.freeze({ product: value });
  const width = machineValue(bits);
  if (width && width > 0 && width <= 32 && Number.isInteger(width))
    return Object.freeze({ product: value, width });
}

// Bare callbacks and pipe stages can have a known arity without any
// positional operand evidence. Only specialize a checked direct call.
function listAlternative(
  node: Node,
  arity: number | 'dynamic',
  context: Context
) {
  const { kernels } = context;
  if (!kernels || arity === 'dynamic') return;
  const call = context.checked.get(node);
  const definition = call?.operatorDefinition;
  if (!call || !definition) return;
  const alternatives = machineAlternatives(definition);
  if (!alternatives || !isLibraryOperator(call, operator(node))) return;
  const args = operands(node);
  if (args.length !== arity) return;
  return alternatives.find(
    (candidate) =>
      candidate.args.length === arity &&
      context.listProviders?.supports(candidate) &&
      candidate.args.every(
        (representation, i) =>
          representation === 'dense-real-list' &&
          kernels.realListArgument(node, i) &&
          kernels.numericList(args[i])
      )
  );
}

export function planServices(
  nodes: Iterable<Node>,
  context: Context
): ReadonlyMap<Node, ServiceCall> {
  const calls = new Map<Node, ServiceCall>();
  const slots = new Map<string, number>();
  // A nested producer must qualify independently, under the same lexical
  // binding and priority rules as the outer call.
  function eligible(node: Node, preferCore: boolean) {
    const name = operator(node);
    return (
      !!name &&
      !context.standard.has(node) &&
      context.key(node, name) === name &&
      (preferCore || !acceptsArity(name, context.callArity(node)))
    );
  }
  for (const node of nodes) {
    const module = context.standard.get(node);
    const head = operator(node) || symbol(node);
    if (!module && (!head || context.key(node, head) !== head)) continue;
    const name = module ?? (head === 'Choose' ? 'Binomial' : head);
    if (!name) continue;
    const general = signatures.get(name);
    const checked = context.checked.get(node);
    const binary =
      !module &&
      operands(node).length === 2 &&
      checked?.operatorDefinition &&
      hasBinaryIR(checked.operatorDefinition) &&
      isLibraryOperator(checked, name);
    const binding =
      !checked && context.references.has(node)
        ? context.engine?.lookupDefinition(name)
        : undefined;
    const definition =
      !module &&
      context.kernels?.library(node) &&
      (checked?.operatorDefinition ??
        (binding && 'operator' in binding && binding.operator));
    const bounds = definition && numericService(definition);
    const known = general || mathHeads.has(name) || binary || bounds;
    if (!known && !operator(node)) continue;
    const arity = module ? operands(node).length - 1 : context.callArity(node);
    // A semantic refusal applies to every route. A missing general service
    // or arity says nothing about a definition's registered alternatives.
    let reason = known ? semanticRefusal(node, name, context) : undefined;
    if (
      bounds &&
      bounds[2] === 'basis' &&
      (!context.kernels ||
        arity !== 1 ||
        !basisRow(operands(node)[0], context.kernels))
    )
      reason = 'Cannot prove a kernel basis row.';
    const alternative =
      reason || module ? undefined : listAlternative(node, arity, context);
    const scalar =
      alternative || reason || module
        ? undefined
        : context.scalar?.(node, context.checked, eligible, context.kernels);
    if (!scalar && !alternative && !known) continue;
    const legacy = !scalar && !alternative;
    const delegated =
      legacy &&
      !!bounds &&
      !acceptsArity(name, arity) &&
      (arity === 'dynamic'
        ? bounds[1] === Infinity
        : arity >= bounds[0] && arity <= bounds[1]);
    const reduction =
      (name === 'Sum' || name === 'Product') &&
      arity === 2 &&
      operator(operands(node)[1]) === 'Tuple';
    if (
      legacy &&
      !reduction &&
      !delegated &&
      !reason &&
      !(binary && arity === 2) &&
      !acceptsArity(name, arity)
    )
      reason = 'Unsupported machine signature for ' + name + '.';
    const contract = legacy ? general : undefined;
    // An integer and a decimal literal can have the same machine value.
    // Keep the operation of the source exponent even when the base is a
    // parameter whose rank becomes known only at the call.
    const exponent = name === 'Power' ? operands(node)[1] : undefined;
    const implementation =
      scalar?.implementation ??
      alternative?.id ??
      (delegated
        ? 'core.' + name
        : exponent !== undefined && context.integerExponent(exponent)
          ? 'IntegerPower'
          : exponent !== undefined && context.kernels?.decimalExponent(exponent)
            ? 'CellPower'
            : name);
    const target: ServiceCall['target'] = reason
      ? { kind: 'declined', reason }
      : contract?.activation
        ? { kind: 'activation' }
        : { kind: 'linked', slot: slots.get(implementation) ?? slots.size };
    if (target.kind === 'linked') slots.set(implementation, target.slot);
    calls.set(
      node,
      Object.freeze({
        name,
        implementation,
        scalar,
        numeric: delegated,
        modular: delegated && bounds[2] === 'mod',
        arity,
        target: Object.freeze(target),
        residue:
          !legacy || module || reason
            ? undefined
            : residue(node, name, context),
        signature: context.checked.get(node)?.operatorDefinition?.signature,
        shape: contract?.shape ?? 'opaque',
        failure: contract?.failure ?? 'throw',
        math:
          legacy && (binary || mathHeads.has(name))
            ? name === 'Log' && arity !== 'dynamic'
              ? name + '/' + arity
              : name
            : contract?.math,
        tensor: alternative || tensors.has(name) ? implementation : undefined,
      })
    );
  }
  return calls;
}

// The host's observation policy can inhibit fusion. Only materialize
// dependencies of the selected implementation. Slots are stable even if a
// fused operation leaves a hole, and different arities can share one slot.
export function serviceSelection(
  calls: ReadonlyMap<Node, ServiceCall>,
  selection?: ReturnType<typeof machineSelection>
) {
  const required = new Set<string>();
  const arithmetic = new Map<string, Node>();
  const tensorOps = new Set<string>();

  function requireKernel(node: Node, kernel: string, name = kernel) {
    required.add(kernel);
    if (!arithmetic.has(name)) arithmetic.set(name, node);
  }
  const retained = new Map<
    number,
    { node: Node; name: string; numeric?: string }
  >();
  const scalarSites: { node: Node; site: ScalarSite }[] = [];
  function reference(node: Node) {
    const call = calls.get(node);
    if (!call) throw new UnsupportedProgram(node);
    const { name, target } = call;
    if (target.kind === 'declined')
      throw new UnsupportedProgram(node, target.reason);
    if (target.kind === 'activation') {
      selection?.record(node, 'activation', { name, arity: call.arity });
      return 'R.' + name;
    }
    if (call.scalar) {
      const index = scalarSites.push({ node, site: call.scalar }) - 1;
      selection?.record(node, call.scalar.native ? 'native' : 'injected-core', {
        name,
        implementation: call.implementation,
        slot: target.slot,
        arity: call.arity,
      });
      return 'R.scalars[' + index + ']';
    }
    selection?.record(node, call.numeric ? 'injected-core' : 'linked', {
      name,
      implementation: call.implementation,
      arity: call.arity,
      slot: target.slot,
      math: call.math,
      tensor: call.tensor,
    });
    if (call.math)
      requireKernel(node, call.math, mathHeads.has(name) ? name : call.math);
    if (call.tensor) tensorOps.add(call.tensor);
    if (!retained.has(target.slot))
      retained.set(target.slot, {
        node,
        name: call.implementation,
        numeric: call.numeric ? name : undefined,
      });
    return 'R.ops[' + target.slot + ']';
  }
  function helper(node: Node, name: 'Add' | 'increment' | 'residue') {
    selection?.record(node, 'helper', { helper: name });
    requireKernel(node, 'Add');
    if (name === 'residue') {
      requireKernel(node, 'Multiply');
      requireKernel(node, 'Mod');
    }
  }
  function link(math: object, runtime: object, tensors: object) {
    function lookup(implementations: object, node: Node, name: string) {
      const operation: unknown = Reflect.get(implementations, name);
      if (
        !Object.hasOwn(implementations, name) ||
        typeof operation !== 'function'
      )
        throw new UnsupportedProgram(
          node,
          'Missing machine service `' + name + '`.'
        );
      return operation;
    }
    // Quantity-aware wrappers such as Add close over the arithmetic
    // table. Their presence does not establish that a kernel was linked.
    for (const [name, node] of arithmetic) lookup(math, node, name);
    const implementations = { ...math, ...runtime, ...tensors };
    const ops: unknown[] = [];
    let provider: ReturnType<typeof numericProvider> | undefined;
    for (const [slot, { node, name, numeric }] of retained)
      ops[slot] = numeric
        ? (provider ??= numericProvider())(numeric)
        : lookup(implementations, node, name);
    return Object.freeze(ops);
  }
  return {
    reference,
    scalarSites,
    helper,
    required: required as ReadonlySet<string>,
    tensorOps: tensorOps as ReadonlySet<string>,
    link,
  };
}

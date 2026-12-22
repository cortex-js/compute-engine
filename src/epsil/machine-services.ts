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

// Epsil accepts overloads that the standalone runtime cannot implement.
// Describe the target here, including defaults and variadic families.
const signatures = new Map<string, readonly [number, number]>();
function accepts(min: number, max: number, names: string) {
  for (const name of names.trim().split(/\s+/))
    signatures.set(name, [min, max]);
}
accepts(
  1,
  1,
  `ListFrom Length IsEmpty Rest Most Reverse Utf8 UnicodeScalars Characters
  ToUpperCase ToLowerCase Tally IdentityMatrix Eigenvalues GraphemeClusters
  BitCount BitLength NthPrime ChiSquareDistribution _ScalarIndex DictionaryFrom
  Keys Values AssertPresent RuntimeError IsError Timing QuantityMagnitude
  Shape Trace Det Determinant Inverse ConjugateTranspose Re Simplify Conjugate Real Sinc Zeros IsTrue IsMissing Not Counts SetFrom
  PowerSet BellNumber Subfactorial Boole IsSatisfiable IsTautology TruthTable
  Tail PrimeImplicants PrimeImplicates MinimalDNF MinimalCNF ToCNF ToDNF Sum
  Product Transpose Norm PopulationVariance ArgMax RandomShuffle`
);
accepts(
  2,
  2,
  `ND Swap Take Drop DeleteAt Repeat IndexWhere Find MinBy
  DropWhile StartsWith StringCompare IsMatch StringMatch StringMatchAll
  StringRepeat DecimalString RowReduce Kernel BitShiftLeft BitShiftRight
  BitGet ModularInverse NotElement BinCounts CDF GroupBy CountIf Contains
  ContainsSequence UnitConvert Element BesselI Equal NotEqual Less Greater
  LessEqual GreaterEqual IndexOf Intersection SetMinus Complement
  SymmetricDifference SubsetEqual Subset Combinations KroneckerDelta Implies
  Equivalent MatrixMultiply Dot Cross LinearSolve RandomChoice`
);
accepts(
  1,
  1,
  'CaseFold CharacterFrom Dedup Differences InterquartileRange Kurtosis Median Quartiles Second Skewness'
);
accepts(
  2,
  2,
  'Append Chunk ChunkBy EndsWith FlatMap Histogram MaxBy TakeWhile'
);
accepts(1, 2, 'TrimStart TrimEnd Correlation');
accepts(1, 2, 'N Covariance');
accepts(1, Infinity, 'Variance StandardDeviation Mode');
accepts(2, 2, 'LinearRegression LegendreP');
accepts(3, 3, 'PolynomialFit NIntegrate Insert');
accepts(2, 3, 'SlidingWindow Tabulate');
accepts(3, 3, '_IndexSpan Fold BitRotateLeft BitRotateRight');
accepts(0, 1, 'Random');
accepts(
  1,
  1,
  `ErfInv StudentTDistribution ExponentialDistribution
  GeometricDistribution PoissonDistribution`
);
accepts(
  2,
  2,
  `PDF Quantile RandomSample GammaRegularized NormalDistribution
  UniformDistribution BetaDistribution GammaDistribution FRatioDistribution
  BinomialDistribution NegativeBinomialDistribution`
);
accepts(3, 3, 'HypergeometricDistribution BetaRegularized');
accepts(
  1,
  2,
  `Filter ArrayFrom First Last Ordering All Any ArgMin RotateLeft Sort
  StringSplit Trim NumberFrom Unique MatrixRank Permutations Flatten DigitsFrom
  StringJoin RegExp StringFrom ZeroMatrix FromDigits Count`
);
accepts(1, 3, 'IntegerString IntegerDigits Range');
accepts(2, 3, 'Slice Partition PadStart PadEnd Reduce Scan');
accepts(3, 4, 'StringReplace');
accepts(0, Infinity, 'Tuple Join String Set Union Xor Nand Nor Max Min');
accepts(
  1,
  Infinity,
  'By Map Zip BitXor BitOr BitAnd Mean CartesianProduct ErrorCode Symbol'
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

function acceptsArity(name: string, arity: number | 'dynamic') {
  if (mathHeads.has(name)) {
    if (arity !== 'dynamic' && scalarArities(name).includes(arity)) return true;
  } else {
    const bounds = signatures.get(name);
    if (
      bounds &&
      (arity === 'dynamic'
        ? bounds[0] === 0 && bounds[1] === Infinity
        : arity >= bounds[0] && arity <= bounds[1])
    )
      return true;
  }
  return false;
}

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
const draws = new Set([
  'Random',
  'RandomChoice',
  'RandomSample',
  'RandomShuffle',
]);

type Context = {
  evaluation: ReadonlyMap<Node, 'forward' | 'reverse'>;
  checked: ReadonlyMap<Node, Expression>;
  references: ReadonlyMap<Node, number>;
  key: (node: Node, name: string) => string | number;
  derivatives: ReadonlyMap<Node, unknown>;
  standard: ReadonlyMap<Node, string>;
  callArity: (node: Node) => number | 'dynamic';
};

export type ServiceCall = Readonly<{
  name: string;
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
function refusal(
  node: Node,
  name: string,
  arity: number | 'dynamic',
  { references, derivatives, key }: Context
) {
  if (name === 'ND' && !derivatives.has(node))
    return 'Expected a checked derivative.';
  if (name === 'NIntegrate') {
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

  if (!acceptsArity(name, arity))
    return 'Unsupported machine signature for ' + name + '.';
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
    context.evaluation.get(x) !== 'reverse';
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

export function planServices(
  nodes: Iterable<Node>,
  context: Context
): ReadonlyMap<Node, ServiceCall> {
  const calls = new Map<Node, ServiceCall>();
  const slots = new Map<string, number>();
  for (const node of nodes) {
    const module = context.standard.get(node);
    const head = operator(node) || symbol(node);
    if (!module && (!head || context.key(node, head) !== head)) continue;
    const name = module ?? (head === 'Choose' ? 'Binomial' : head);
    if (!name || (!signatures.has(name) && !mathHeads.has(name))) continue;
    const arity = module ? operands(node).length - 1 : context.callArity(node);
    const reason = refusal(node, name, arity, context);
    const target: ServiceCall['target'] = reason
      ? { kind: 'declined', reason }
      : draws.has(name)
        ? { kind: 'activation' }
        : { kind: 'linked', slot: slots.get(name) ?? slots.size };
    if (target.kind === 'linked') slots.set(name, target.slot);
    calls.set(
      node,
      Object.freeze({
        name,
        arity,
        target: Object.freeze(target),
        residue: module || reason ? undefined : residue(node, name, context),
        signature: context.checked.get(node)?.operatorDefinition?.signature,
        shape:
          name === 'Quantile'
            ? quantile
            : name === 'NIntegrate'
              ? integral
              : 'opaque',
        failure:
          name === 'RuntimeError' || name === 'NumberFrom'
            ? 'value-or-throw'
            : 'throw',
        math: mathHeads.has(name)
          ? name === 'Log' && arity !== 'dynamic'
            ? name + '/' + arity
            : name
          : name === 'Differences'
            ? 'Subtract'
            : name === 'Sum'
              ? 'Add'
              : name === 'Product'
                ? 'Multiply'
                : undefined,
        tensor: tensors.has(name) ? name : undefined,
      })
    );
  }
  return calls;
}

// The host's observation policy can inhibit fusion. Only materialize
// dependencies of the selected implementation. Slots are stable even if a
// fused operation leaves a hole, and different arities can share one slot.
export function serviceSelection(calls: ReadonlyMap<Node, ServiceCall>) {
  const required = new Set<string>();
  const tensorOps = new Set<string>();
  const retained = new Map<number, { node: Node; name: string }>();
  function reference(node: Node) {
    const call = calls.get(node);
    if (!call) throw new UnsupportedProgram(node);
    const { name, target } = call;
    if (target.kind === 'declined')
      throw new UnsupportedProgram(node, target.reason);
    if (target.kind === 'activation') return 'R.' + name;
    if (call.math) required.add(call.math);
    if (call.tensor) tensorOps.add(call.tensor);
    if (!retained.has(target.slot)) retained.set(target.slot, { node, name });
    return 'R.ops[' + target.slot + ']';
  }
  function helper(name: 'increment' | 'residue') {
    required.add('Add');
    if (name === 'residue') required.add('Multiply').add('Mod');
  }
  function link(implementations: object) {
    const ops: unknown[] = [];
    for (const [slot, { node, name }] of retained) {
      const operation: unknown = Reflect.get(implementations, name);
      if (
        !Object.hasOwn(implementations, name) ||
        typeof operation !== 'function'
      )
        throw new UnsupportedProgram(
          node,
          'Missing machine service `' + name + '`.'
        );
      ops[slot] = operation;
    }
    return Object.freeze(ops);
  }
  return { reference, helper, required, tensorOps, link };
}

/**
 * The lowering of the operators of a data set (`README.md`, "Data"): the
 * differences, the quantiles, the least-squares fits and the bins. All but
 * the differences are kernels of the runtime, JavaScript only; a kernel
 * whose value is a list gives it as the one row of a matrix, so that its
 * length is stated or is a value of the program.
 */

import { isFunction } from '../../boxed-expression/type-guards.js';
import type { Expression } from '../../global-types.js';
import { MAX_FIT_DEGREE } from '../../numerics/polynomial-fit.js';
import { isSubLane, type Length, type V } from './ir.js';
import { rowOfOp } from './operators.js';
import { decline, type Fn, type Lowering } from './lower-context.js';
import type { listLowering } from './lower-lists.js';
import type { matrixLowering } from './lower-matrices.js';

/** The heads that `data()` lowers. */
export const DATA_HEADS: readonly string[] = Object.freeze([
  'Differences',
  'Quantile',
  'LinearRegression',
  'PolynomialFit',
  'BinCounts',
  'Histogram',
]);

export function dataLowering(
  cx: Lowering,
  lists: ReturnType<typeof listLowering>,
  kernelMatrix: ReturnType<typeof matrixLowering>['kernelMatrix']
) {
  const { b, type } = cx;
  const integer = (n: number) => b.constant(n, 'integer');
  const op = (name: string) => rowOfOp(cx.rows, name)!.row;
  const length = (n: Length): V => (typeof n === 'number' ? integer(n) : n.v);
  const at = (l: V, k: V): V => lists.listSource(l).at(k);
  const build = (e: Fn, n: V, f: (k: V) => V): V =>
    lists.over(e, { length: n, at: (k) => k }, '', (_x, k) => f(k), false, e);

  /** The list that the kernel `name` gives, of `n` elements. */
  const kernelList = (
    e: Fn,
    name: string,
    args: V[],
    n: V,
    lane: 'integer' | 'real' = 'real'
  ): V => at(kernelMatrix(e, name, args, integer(1), n, lane), integer(0));

  /** Require a list of real numbers. */
  const reals = (e: Fn, v: V): V => {
    if (
      cx.tuples.has(v) ||
      type(v).shape.length !== 1 ||
      !isSubLane(type(v).lane, 'real')
    )
      decline(e, `\`${e.operator}\` of other than a list of real numbers`);
    return v;
  };

  /** The operand `x`, an integer; a real is tested at run time, where the
   *  interpreter's value is an error or the call unevaluated. */
  const count = (x: Expression, v = cx.scalar(x)): V => {
    if (type(v).lane === 'integer') return v;
    if (type(v).lane !== 'real')
      decline(x, 'a count that is not a real number');
    return cx.apply(x, op('count.int'), [v]);
  };

  /** The abscissas and the ordinates of the points `xs`: two lists, or one
   *  list of pairs. */
  const points = (e: Fn, xs: readonly Expression[]): [V, V] => {
    if (xs.length === 2)
      return [reals(e, cx.value(xs[0])!), reals(e, cx.value(xs[1])!)];
    const l = cx.value(xs[0])!;
    const { lane, shape } = type(l);
    if (shape.length !== 2 || shape[1] !== 2 || !isSubLane(lane, 'real'))
      decline(e, `\`${e.operator}\` of other than a list of points`);
    const [x, y] = [0, 1].map((j) =>
      build(e, length(shape[0]), (k) => at(at(l, k), integer(j)))
    );
    return [x, y];
  };

  /** `LinearRegression(xs, ys)` and `PolynomialFit(xs, ys, degree)`, or of
   *  a list of points: the coefficients, the constant one first. The form
   *  with a variable is a polynomial of the symbol, which the interpreter
   *  refuses when the symbol has a value. */
  const fit = (e: Fn): V => {
    const line = e.operator === 'LinearRegression';
    const data = line ? e.ops : e.ops.slice(0, -1);
    const scalar = (x: Expression) => x.type.matches('number');
    if (data.length < 1 || data.length > 2 || scalar(data[data.length - 1]))
      decline(
        e,
        `\`${e.operator}\` of ${e.nops} operands, or with the variable of the polynomial`
      );
    const [xs, ys] = points(e, data);
    const degree = line ? integer(1) : count(e.ops[e.nops - 1]);
    const d = cx.constant(degree);
    const least = Math.min(
      ...[xs, ys].map((v) => cx.constant(length(type(v).shape[0])) ?? Infinity)
    );
    if (d !== undefined && !(d >= 0 && d <= MAX_FIT_DEGREE && d < least))
      decline(
        e,
        `\`${e.operator}\` of the degree ${d}${least < Infinity ? ` of ${least} points` : ''}`
      );
    const n = lists.int(e, 'Add', degree, integer(1));
    const c = kernelList(e, 'rows.fit', [xs, ys, degree], n);
    if (!line) return c;
    const v = cx.list(e, [at(c, integer(0)), at(c, integer(1))]);
    cx.tuples.set(v, 0);
    return v;
  };

  /** `BinCounts(l, bins)` and `Histogram(l, bins)`, for a number of bins or
   *  the list of their edges: the count of each bin, after its lower edge
   *  for `Histogram`. */
  const binned = (e: Fn): V => {
    const l = reals(e, cx.value(e.ops[0])!);
    const bins = e.ops[1];
    let edges: V;
    let n: V;
    const binValue = cx.value(bins)!;
    if (type(binValue).shape.length > 0) {
      edges = reals(e, binValue);
      n = lists.int(e, 'Subtract', length(type(edges).shape[0]), integer(1));
    } else {
      n = count(bins, binValue);
      const m = lists.int(e, 'Add', n, integer(1));
      edges = kernelList(e, 'rows.edges', [l, n], m);
    }
    const c = cx.constant(n);
    if (c !== undefined && c < 1)
      decline(e, `\`${e.operator}\` of ${c} bins (the interpreter has none)`);
    const counts = kernelList(e, 'rows.bins', [l, edges], n, 'integer');
    if (e.operator === 'BinCounts') return counts;
    const v = build(e, n, (k) => {
      const bin = cx.list(e, [at(edges, k), at(counts, k)]);
      cx.tuples.set(bin, 0);
      return bin;
    });
    cx.tuples.set(v, 1);
    return v;
  };

  /** Read the distribution parameters or sort the sample once, before
   *  reading the probability (a scalar or a list). */
  const quantileAt = (e: Fn): ((q: V) => V) => {
    const source = e.ops[0];
    if (
      isFunction(source, 'StudentTDistribution') &&
      source.nops === 1 &&
      cx.isLibrary(source)
    ) {
      const degrees = cx.scalar(source.op1);
      return (q) => cx.apply(e, op('studenttquantile'), [degrees, q]);
    }
    const l = reals(e, cx.value(source)!);
    const sort = op(type(l).lane === 'integer' ? 'sort.int' : 'sort');
    const sorted = cx.apply(e, sort, [l]);
    return (q) => cx.apply(e, op('quantile'), [sorted, q]);
  };

  const quantile = (e: Fn): V => {
    const one = quantileAt(e);
    const p = cx.value(e.ops[1])!;
    if (type(p).shape.length === 0) return one(p);
    const ps = reals(e, p);
    return build(e, length(type(ps).shape[0]), (k) => one(at(ps, k)));
  };

  /** The operators of `DATA_HEADS`. */
  return (e: Fn): V => {
    const h = e.operator;
    if (h === 'Differences') {
      if (e.nops !== 1) decline(e, `\`${h}\` of ${e.nops} operands`);
      const l = reals(e, cx.value(e.ops[0])!);
      const n = length(type(l).shape[0]);
      // No element, of no element: the interpreter's empty list.
      const last = lists.int(e, 'Subtract', n, integer(1));
      const m = lists.int(e, 'Max', integer(0), last);
      return build(e, m, (k) =>
        cx.apply(e, 'Subtract', [
          at(l, lists.int(e, 'Add', k, integer(1))),
          at(l, k),
        ])
      );
    }
    if (!cx.can.fullRuntime) decline(e, `\`${h}\` compiles only on JavaScript`);
    if (h === 'LinearRegression' || h === 'PolynomialFit') return fit(e);
    if (e.nops !== 2) decline(e, `\`${h}\` of ${e.nops} operands`);
    return h === 'Quantile' ? quantile(e) : binned(e);
  };
}

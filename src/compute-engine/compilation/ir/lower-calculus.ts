/** Integrals and numerical derivatives share a region of one real variable.
 *  Each lowering owns its quadrature state and element bindings. */
import type { Type } from '../../../common/type/types.js';
import type { Expression } from '../../global-types.js';
import {
  integralWithVariable,
  numericalCallOfFunction,
  OTHER_VARIABLE,
  isFunctionForm,
} from '../../boxed-expression/function-form.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../../boxed-expression/type-guards.js';
import { fixedListIntegrals } from '../../library/calculus.js';
import { trigProductOf } from '../../library/integrand-quadrature.js';
import {
  trigPlanFits,
  trigSumOfPlan,
  type TrigPlan,
} from '../../numerics/oscillatory-quadrature.js';
import {
  integralClosedForm,
  intervalQuadratureRefusal,
  intervalQuadratureSize,
} from '../interval-quadrature.js';
import { logSpaceProduct } from '../../symbolic/log-space-product.js';
import {
  isSubLane,
  scalarType,
  type Length,
  type Region,
  type V,
} from './ir.js';
import { rowOfHead, rowOfOp, type OperatorRow } from './operators.js';
import {
  decline,
  userBinding,
  type Fn,
  type Lowering,
  type LowerOptions,
} from './lower-context.js';
import { callMapsAt } from './lower-functions.js';
import { parameterName, type listLowering } from './lower-lists.js';

type CalculusContext = {
  facts(x: Expression): {
    names: ReadonlySet<string>;
    writes: ReadonlySet<string>;
    loop: boolean;
    slice: boolean;
  };
  trial(f: () => V | undefined, any?: boolean): Region | undefined;
  rowNode(x: Fn): OperatorRow | undefined;
  inputShape(t: Type): readonly (Length | 'run-time')[] | undefined;
  closedForm(e: Fn, ask: () => Expression | undefined): Expression | undefined;
  divisors(x: Expression, always?: boolean): Expression[];
  numbers(v: V): boolean;
  boundName(name: string): boolean;
  /** `boundName()`, and the name is not an input. */
  localName(name: string): boolean;
  libraryName(name: string): boolean;
};

export function calculusLowering(
  cx: Lowering,
  lists: ReturnType<typeof listLowering>,
  options: LowerOptions,
  context: CalculusContext
) {
  const {
    b,
    rows,
    scalar,
    type,
    value,
    region,
    withFrame,
    apply,
    branch,
    isLibrary,
  } = cx;
  const {
    facts,
    trial,
    rowNode,
    inputShape,
    closedForm,
    divisors,
    numbers,
    boundName,
    localName,
    libraryName,
  } = context;
  const ce = cx.root.engine;

  /** The list operands of an integrand integrated element by element, each
   *  read as its element at the index of the loop, while the loop is
   *  lowered (`elementIntegral()`). */
  const elementLeaves = new Map<Expression, V>();
  /** The integrals of a list integrand lowered as the integral of one
   *  element (`elementIntegral()`): their integrand is read with
   *  `elementLeaves`, so neither their closed form nor a split applies. */
  const elementIntegrals = new Set<Expression>();

  /** The interval mode: the pieces of the integral being lowered, and the
   *  function whose body holds it. */
  let quadrature: { n: number; fn?: string } | undefined;
  /** The region of the closed form that `ask()` gives for an integral, or
   *  `undefined` when there is none, when `ask()` or the lowering declines,
   *  when it is not real, and when it holds a loop or a call, whose function
   *  would stay defined after the region is discarded. Its only effects are
   *  reads of `vars` entries, which in the interval mode read the inputs
   *  object: they are not counted there; `effects` is the number of its
   *  effects and `reads` the number of those reads (`Builder.reads`). */
  const closedRegion = (ask: () => Expression | undefined) => {
    let [effects, reads] = [0, 0];
    const r = trial(() => {
      const c = ask();
      if (c === undefined || facts(c).loop || !facts(c).slice) return undefined;
      const [e0, r0] = b.mark();
      const v = scalar(c);
      [effects, reads] = [b.effects - e0, b.reads - r0];
      return v;
    }, true);
    return r && isSubLane(type(r.yields[0]).lane, 'real')
      ? Object.assign(r, { effects, reads })
      : undefined;
  };

  /** The interval mode: `x` is safe to compute before an integral whose
   *  integrand holds it (an invariant): every head is a pure row of the
   *  library, which lowers to operations only (no reduction, loop, call,
   *  conditional or integral, which can throw or run where the integrand
   *  would not). */
  const early = new WeakMap<Expression, boolean>();
  const speculatable = (x: Expression): boolean => {
    if (!isFunction(x)) return true;
    let known = early.get(x);
    if (known === undefined) {
      known = rowNode(x)?.effect === 'pure' && x.ops.every(speculatable);
      early.set(x, known);
    }
    return known;
  };
  /** The integrals lowered as their quadrature, the arm taken when their
   *  closed form is NaN. */
  const quadratureOnly = new WeakSet<Expression>();
  /** `Integrate(f, Limits(t, a, b))` or `NIntegrate(f, a, b)`, of real
   *  bounds and a real integrand (a function literal of one parameter, or
   *  a body in the name of the `Limits`): the region `integrate`, whose
   *  value is within the tolerance of the engine's quadrature. The
   *  integrand has no effectful operation: the routine chooses its
   *  samples. */
  const integralBounds = (bounds: readonly Expression[]): V[] =>
    bounds.map((x) => {
      const v = scalar(x);
      if (!isSubLane(type(v).lane, 'real'))
        decline(x, 'a bound that is not real');
      return v;
    });
  const integral = (e: Fn, suppliedBounds?: V[]): V => {
    if (e.operator === 'Integrate' && isFunctionForm('Integrate', e.ops)) {
      const formula = integralWithVariable(e.ops);
      if (formula === undefined)
        decline(e, 'an integral of a function that is not known here');
      return integral(formula, suppliedBounds);
    }
    if (e.operator === 'NIntegrate')
      e = numericalCallOfFunction(e) ?? decline(e, OTHER_VARIABLE);
    const [f, limits] = e.ops;
    // The interval mode: an indefinite integral (no bounds, or a bound
    // `Nothing`) is its closed form, as on the earlier interval target;
    // with none it is a function, not a number.
    if (
      cx.can.numbers === 'interval' &&
      e.operator === 'Integrate' &&
      (e.nops === 1 ||
        (e.nops === 2 &&
          isFunction(limits, 'Limits') &&
          (limits.nops < 3 ||
            limits.ops.slice(1).some((x) => isSymbol(x, 'Nothing')))))
    ) {
      // The engine would read a draw of the integrand once, at compile time.
      if (!e.isPure) decline(e, 'an integrand with an effect');
      const c = integralClosedForm(e.ops, options.varsTexts ?? {}, localName);
      if (c === undefined)
        decline(
          e,
          e.engine.angularUnit !== 'rad'
            ? 'an indefinite integral with an angular unit other than radians (its closed form is not used)'
            : 'an indefinite integral with no closed form (a function, not a number)'
        );
      // The closed form reads the variable of the integral through the
      // binding of its `Limits`; the code reads the input of that name, so
      // its occurrences are read with the binding of the scope of the
      // compilation (its declared type, or no type).
      const variable =
        isFunction(limits, 'Limits') && isSymbol(limits.ops[0])
          ? limits.ops[0].symbol
          : undefined;
      return scalar(
        variable === undefined
          ? c
          : c.subs({ [variable]: e.engine.symbol(variable) })
      );
    }
    const bounds =
      e.operator === 'NIntegrate'
        ? e.nops === 3
          ? e.ops.slice(1)
          : undefined
        : e.nops === 2 && isFunction(limits, 'Limits') && limits.nops === 3
          ? limits.ops.slice(1)
          : undefined;
    if (bounds === undefined)
      decline(e, 'an integral that is not of one variable and two bounds');
    const literal = isFunction(f, 'Function') ? f : undefined;
    const name = literal
      ? literal.nops === 2
        ? parameterName(literal.ops[1])
        : undefined
      : isFunction(limits, 'Limits') && isSymbol(limits.ops[0])
        ? limits.ops[0].symbol
        : undefined;
    if (name === undefined || name === 'Nothing')
      decline(e, 'an integrand that is not a function of one variable');
    // The routine binds the parameter of a literal, the interpreter the name
    // of the `Limits`.
    const variable = isFunction(limits, 'Limits') ? limits.ops[0] : undefined;
    if (
      literal &&
      isSymbol(variable) &&
      variable.symbol !== 'Nothing' &&
      variable.symbol !== name
    )
      decline(
        e,
        'an integrand whose parameter is not the variable of the integral'
      );
    // Read both bounds once. Each upper limit supplies one scalar
    // integral, whose body still sees the original bindings (CE-2868).
    if (
      suppliedBounds === undefined &&
      cx.can.fullRuntime &&
      e.operator === 'Integrate' &&
      variable !== undefined &&
      rankOf(bounds[1]) === 1
    ) {
      const [lo] = integralBounds([bounds[0]]);
      const hi = value(bounds[1]);
      if (hi === undefined || !numbers(hi) || !isSubLane(type(hi).lane, 'real'))
        decline(bounds[1], 'an upper bound that is not a list of reals');
      const source = lists.listSource(hi);
      const k = b.newValue(scalarType('integer'));
      return region(
        'build',
        [source.length],
        [k],
        () => {
          const upper = source.at(k);
          if (!cx.can.closedIntegrals || !e.isPure)
            return [integral(e, [lo, upper])];
          // Give the scalar closed-form search a name for this element.
          // Keep literal bounds (including infinity) visible to the solver.
          // Both the formula and its NaN fallback read the same IR values.
          return withFrame(false, (frame) => {
            const bind = (prefix: string, v: V) => {
              let n = prefix;
              while (
                n === name ||
                facts(e).names.has(n) ||
                boundName(n) ||
                ce.lookupDefinition(n)
              )
                n += '_';
              ce.declare(n, 'real');
              frame.names.set(n, { v, role: 'index' });
              return ce.symbol(n);
            };
            ce.pushScope();
            try {
              const a = isNumber(bounds[0])
                ? bounds[0]
                : bind('lowerBound', lo);
              const z = bind('upperBound', upper);
              const domain = ce._fn('Limits', [variable, a, z]);
              return [scalar(ce._fn('Integrate', [f, domain]))];
            } finally {
              ce.popScope();
            }
          });
        },
        e
      )[0];
    }
    if (
      suppliedBounds === undefined &&
      cx.can.fullRuntime &&
      e.operator === 'Integrate' &&
      literal !== undefined &&
      inputShape(e.type.type)?.length === 1
    ) {
      const parts = fixedListIntegrals(ce, e, literal, name, (leaf) => {
        const shape = inputShape(leaf.type.type);
        return shape?.length === 1 && typeof shape[0] === 'number'
          ? shape[0]
          : undefined;
      });
      if (parts !== undefined) {
        const domain = integralBounds(bounds);
        const values = parts.map((p) => {
          if (!isFunction(p, 'Integrate')) decline(e, 'a list integrand');
          return integral(p, domain);
        });
        return b.list(values, { lane: 'real', shape: [values.length] });
      }
    }
    // JavaScript and GLSL: the closed form that the engine gives at compile
    // time, with the guards of `closedForm()`; with none, a guard that
    // fails or a closed form that does not lower, the quadrature (which
    // GLSL declines). Not with a draw, which the engine would read once, and
    // not for an indefinite integral, a function of its variable. Not when
    // the closed form reads the variable that no bound reads (its value
    // outside), or divides by a name that no divisor of `e` reads: it is
    // NaN or loses its digits where the divisor is 0 or near it
    // (`∫₀ˣ cos(a·t) dt` is `sin(a·x)/a`).
    if (
      cx.can.closedIntegrals &&
      suppliedBounds === undefined &&
      !elementIntegrals.has(e) &&
      e.operator === 'Integrate' &&
      e.isPure &&
      !quadratureOnly.has(e) &&
      !bounds.some((x) => isSymbol(x, 'Nothing'))
    ) {
      const [vars, captures] = [options.varsTexts ?? {}, [...b.captures]];
      const c = closedRegion(() => {
        const c = closedForm(e, () =>
          integralClosedForm(e.ops, vars, localName)
        );
        const own = (x: Expression) => facts(x).names.has(name);
        const allowed = divisors(e, true);
        // A factor of a number in effect: its names are library constants.
        const fixed = (f: Expression) =>
          [...facts(f).names].every((n) => !boundName(n) && libraryName(n));
        const nan = (x: Expression): boolean =>
          isNumber(x) ? x.isNaN === true : isFunction(x) && x.ops.some(nan);
        return c === undefined ||
          nan(c) ||
          (own(c) && !bounds.some(own)) ||
          divisors(c).some(
            (f) => !fixed(f) && !allowed.some((g) => g.isSame(f))
          )
          ? undefined
          : c;
      });
      if (c !== undefined) {
        const [effects, reads] = b.mark();
        c.body.forEach((i) => b.emit(i));
        b.restore([effects + c.effects, reads + c.reads]);
        const v = c.yields[0];
        // The closed form is NaN at a bound where the integrand has an
        // integrable singularity (`∫ ln(t) dt` from `a` = 0 is
        // `a − a·ln(a) − …`): there the quadrature runs. An integral whose
        // quadrature does not lower, or a target with no quadrature (GLSL),
        // keeps the closed form alone, NaN there.
        // A list keeps its closed form: its elements need not all be NaN.
        if (!cx.can.quadrature || type(v).shape.length > 0) return v;
        quadratureOnly.add(e);
        try {
          if (trial(() => integral(e)) === undefined) return v;
          const nan = apply(e, rowOfOp(rows, 'isnan')!.row, [v]);
          return branch(
            e,
            nan,
            () => integral(e),
            () => v,
            true
          )!;
        } finally {
          quadratureOnly.delete(e);
        }
      }
      b.captures.clear();
      captures.forEach((n) => b.captures.add(n));
    }
    // JavaScript: a list integrand of a length known when the program
    // runs, one quadrature per element (CE-1910).
    if (
      suppliedBounds === undefined &&
      cx.can.fullRuntime &&
      e.operator === 'Integrate' &&
      literal !== undefined &&
      !elementIntegrals.has(e) &&
      rankOf(e) === 1
    )
      return elementIntegral(e, literal, name, bounds);
    // The interval mode: the pieces of the partition, measured by the
    // outermost integral of a body (`intervalQuadratureSize()`) and taken
    // by every integral in its bounds and its integrand.
    const outer = quadrature;
    if (
      cx.can.numbers === 'interval' &&
      (outer === undefined || outer.fn !== cx.inFunction)
    ) {
      const size = intervalQuadratureSize(e.ops, 1, true);
      const refusal = intervalQuadratureRefusal(size);
      if (refusal !== undefined) decline(e, refusal);
      quadrature = { n: size.n, fn: cx.inFunction };
    }
    try {
      const [lo, hi] = suppliedBounds ?? integralBounds(bounds);
      // A read of a `vars` name in the integrand is not an effect here: it
      // gives the same value at each sample, as the interpreter's one value
      // of the name (`Builder.changes()`), so a slider of a plot host can
      // set a frequency (CE-2922).
      const effects = b.changes();
      // The interval mode: a part of the integrand that does not read its
      // variable and is safe to compute early (`speculatable()`) is lowered
      // once before the region, and the memo of `value()` reads it there, as
      // the earlier interval target computed the invariants of an integrand
      // once. Only the operands of rows and of calls are searched: a part of
      // an arm or of a scope stays in place. Not with an infinite bound, where
      // the integrand never runs.
      const invariant = (x: Expression): void => {
        if (!isFunction(x)) return;
        const k = facts(x);
        if (!k.names.has(name) && k.writes.size === 0 && speculatable(x))
          value(x);
        else if (
          (x.operator === 'Block' && x.nops === 1) ||
          userBinding(x) !== undefined ||
          rowNode(x) !== undefined
        )
          x.ops.forEach(invariant);
      };
      if (
        cx.can.numbers === 'interval' &&
        !bounds.some((x) => isNumber(x) && x.isInfinity)
      )
        invariant(literal?.ops[0] ?? f);
      // The interval mode: the closed form, as on the earlier interval target,
      // which `_IA.integrateClosed` gives when its scan of the integrand
      // finds no pole (`print-interval.ts`); otherwise the enclosure. Not
      // with a draw in a bound: the engine would read one draw, at compile
      // time, where the bound encloses every draw.
      const closed =
        cx.can.numbers === 'interval' && e.operator === 'Integrate' && e.isPure
          ? closedRegion(() =>
              integralClosedForm(e.ops, options.varsTexts ?? {}, localName)
            )
          : undefined;
      const integrand = literal?.ops[0] ?? f;
      const product = trigProduct(e, bounds, name, integrand);
      const [out] =
        product === undefined
          ? region(
              'integrate',
              [lo, hi],
              ...realBody(e, name, integrand, 'an integrand', true),
              e,
              cx.can.numbers === 'interval' ? quadrature!.n : undefined,
              closed
            )
          : region(
              'integrate.trig',
              [lo, hi, ...product.values],
              ...realBody(
                e,
                name,
                integrand,
                'an integrand',
                true,
                product.envelope
              ),
              e,
              undefined,
              undefined,
              product.trig
            );
      if (b.changes() !== effects) decline(e, 'an integrand with an effect');
      return out;
    } finally {
      quadrature = outer;
    }
  };

  /** JavaScript: the integrand `body` of the variable `name` of `e` as
   *  `P(t)·g(t)` (`trigProductOf`, library/integrand-quadrature.ts), with `P` a
   *  product of sines and cosines of linear arguments, when a bound is a
   *  literal infinity (over `(−∞, ∞)`, each half), the engine reads angles in
   *  radians, and each coefficient, frequency and phase of `P` is pure and
   *  lowers to a real. The runtime then integrates each frequency of `P` on
   *  its own when the lobes of the integrand do not give its integral, as
   *  the interpreter does: `∫₀^∞ sin t·cos(√2·t)/t dt` was `NaN`
   *  (CE-2670). `trig` is the plan of `P`, and `values` are the values that
   *  it reads, lowered before the region: a frequency can read an input or
   *  a name bound in the program, `cos(a·t)` (CE-2912). */
  const trigProduct = (
    e: Fn,
    bounds: readonly Expression[],
    name: string,
    body: Expression
  ): { trig: TrigPlan; values: V[]; envelope: Expression } | undefined => {
    if (!cx.can.fullRuntime || !e.isPure) return;
    const infinite = (x: Expression) => isNumber(x) && x.isInfinity === true;
    if (!bounds.some(infinite) || ce.angularUnit !== 'rad') return;
    // The value of `x` at compile time: it reads no name other than a
    // constant of the library, and no draw.
    const real = (x: Expression): number | undefined => {
      if (
        !x.isPure ||
        [...facts(x).names].some(
          (n) =>
            boundName(n) ||
            !libraryName(n) ||
            // A constant of the library that the host maps to an input
            // (`vars: { Pi: … }`) is read when the code runs.
            options.vars?.includes(n) === true
        )
      )
        return undefined;
      const v = x.N();
      return isNumber(v) && v.im === 0 && Number.isFinite(v.re)
        ? v.re
        : undefined;
    };
    // A part of `P` that lowers to a real, which the code computes before
    // the region.
    const lowersReal = (x: Expression) =>
      trial(() => {
        const v = scalar(x);
        return isSubLane(type(v).lane, 'real') ? v : undefined;
      }) !== undefined;
    const product = trigProductOf(
      ce,
      body,
      name,
      real,
      (x) => (x.isPure && lowersReal(x) ? x : undefined),
      trigPlanFits
    );
    if (product === null) return;
    // With one frequency the lobes have a period, and the runtime would not
    // use the decomposition (`integrateTrigProduct`). Without the values,
    // only a plan of one sine or cosine is known to have one frequency.
    const constants = product.parts.map(real);
    const cosines = (p: TrigPlan): number =>
      'cos' in p
        ? 1
        : 'k' in p
          ? 0
          : 'neg' in p
            ? cosines(p.neg)
            : 'div' in p
              ? cosines(p.div[0])
              : ('add' in p ? p.add : p.mul).reduce(
                  (n, x) => n + cosines(x),
                  0
                );
    if (constants.every((c) => c !== undefined)) {
      const trig = trigSumOfPlan(product.plan, constants);
      if (trig === null || new Set(trig.map((t) => Math.abs(t.omega))).size < 2)
        return;
    } else if (cosines(product.plan) < 2) return;
    // The envelope is made of new nodes (`Divide(1, d)`, a `Multiply` of
    // the other factors): when it does not lower to a real, the integral
    // keeps the plain quadrature rather than declining.
    const lowers = trial(() =>
      withFrame(true, (frame) => {
        frame.names.set(name, {
          v: b.newValue(scalarType('real')),
          role: 'index',
        });
        const g = scalar(product.envelope);
        return isSubLane(type(g).lane, 'real') ? g : undefined;
      })
    );
    if (lowers === undefined) return;
    return {
      trig: product.plan,
      values: product.parts.map((x) => scalar(x)),
      envelope: product.envelope,
    };
  };

  /** The rank of the engine type of `x`: 0 for a scalar, 1 for a flat
   *  list, `undefined` for another type or one not settled. */
  const rankOf = (x: Expression): number | undefined => {
    const n = inputShape(x.type.type)?.length;
    return n === 0 || n === 1 ? n : undefined;
  };

  /** Whether the body `x` of an integrand, a list, is element by element
   *  in its list operands (CE-1910): each node of list type that reads a
   *  name of `vars` (the variables of the integrals around it) is a `Block`
   *  of one expression, an `If` or a `Which` of scalar conditions, an
   *  `Integrate` of a function literal of one parameter (added to
   *  `integrals`), a row of the library that threads over its operands, or
   *  a call of a user function that maps over each of its list arguments
   *  (`callMapsAt()`).
   *  A list that reads none of `vars` is a list operand (`leaves`); a
   *  scalar is kept (`scalars`); an `If` or a `Which` sets
   *  `arms.conditional`. */
  const elementPlan = (
    x: Expression,
    vars: ReadonlySet<string>,
    leaves: Expression[],
    integrals: Fn[],
    scalars: Expression[],
    arms: { conditional: boolean }
  ): boolean => {
    const rank = rankOf(x);
    // A variable of an integral is a real number, whatever type the engine
    // inferred for it from its uses (`broadcastable<number>` as the
    // argument of a parameter of that type, CE-3038).
    const variable = (y: Expression) => isSymbol(y) && vars.has(y.symbol);
    if (rank === 0 || variable(x)) {
      scalars.push(x);
      return true;
    }
    if (![...facts(x).names].some((n) => vars.has(n))) {
      if (rank !== 1) return false;
      leaves.push(x);
      return true;
    }
    // A node that reads a variable and has no settled rank (`tensor`, the
    // type of `y·c(y, E)` when `y` is a `broadcastable<number>`) is settled
    // by the cases below: each of its operands is a scalar, a list operand
    // or a list element by element in them.
    if (!isFunction(x)) return false;
    const each = (ys: readonly Expression[], within = vars) =>
      ys.every((y) => elementPlan(y, within, leaves, integrals, scalars, arms));
    if (!isLibrary(x)) {
      // A call of a user function of list type that the interpreter maps
      // over each list argument, one call per element (CE-3038): its
      // element is the call with the element of each list, whatever its
      // body.
      const binding = userBinding(x);
      if (rank === undefined || binding === undefined) return false;
      const maps = callMapsAt(x, binding.literal);
      return x.ops.every(
        (y, i) => (rankOf(y) === 0 || variable(y) || maps(i)) && each([y])
      );
    }
    const scalar = (y: Expression) => {
      if (rankOf(y) !== 0) return false;
      scalars.push(y);
      return true;
    };
    switch (x.operator) {
      case 'Block':
        return x.nops === 1 && each(x.ops);
      case 'If':
        arms.conditional = true;
        return x.nops >= 2 && scalar(x.ops[0]) && each(x.ops.slice(1));
      case 'Which':
        arms.conditional = true;
        return (
          x.nops % 2 === 0 &&
          x.ops.every((y, j) => (j % 2 === 0 ? scalar(y) : each([y])))
        );
      case 'Integrate': {
        const [f, limits] = x.ops;
        const name =
          isFunction(f, 'Function') && f.nops === 2
            ? parameterName(f.ops[1])
            : undefined;
        if (
          x.nops !== 2 ||
          name === undefined ||
          !isFunction(limits, 'Limits') ||
          limits.nops !== 3 ||
          !isSymbol(limits.ops[0], name) ||
          !limits.ops.slice(1).every(scalar)
        )
          return false;
        integrals.push(x);
        return each([(f as Fn).ops[0]], new Set([...vars, name]));
      }
    }
    const row = rowOfHead(rows, x.operator, x.nops);
    return (
      row !== undefined &&
      row.threads &&
      row.effect === 'pure' &&
      row.signatures.every(
        ([args, result]) => !args.includes('list') && result !== 'element'
      ) &&
      each(x.ops)
    );
  };

  /** `Integrate(f, Limits(t, a, b))` on JavaScript of a function literal
   *  whose body is a list of a length known when the program runs, element
   *  by element in its list operands (`elementPlan()`): a build over the
   *  index of those lists, whose element is the quadrature of the body
   *  with each list operand read as its element at the index, as the
   *  interpreter integrates each element of the evaluated integrand. The
   *  list operands and the bounds are read once, before the build. Two
   *  lengths that differ throw (`agree()` of `lower-lists.ts`), as the
   *  interpreter's value is an error (CE-1910). Under an `If` or a `Which`
   *  the lists must have one length before the program runs: an arm that
   *  is not taken does not read its lists, so their lengths need not
   *  agree. */
  const elementIntegral = (
    e: Fn,
    literal: Fn,
    name: string,
    bounds: readonly Expression[]
  ): V => {
    const leaves: Expression[] = [];
    const integrals: Fn[] = [];
    const scalars: Expression[] = [];
    const arms = { conditional: false };
    const body = literal.ops[0];
    const refuse = () =>
      decline(
        e,
        'a list integrand that is not element by element in lists that do not read the variable'
      );
    if (
      !elementPlan(body, new Set([name]), leaves, integrals, scalars, arms) ||
      leaves.length === 0
    )
      refuse();
    // A scalar part that reads a list operand would read its element.
    const names = new Set(leaves.flatMap((l) => [...facts(l).names]));
    if (scalars.some((s) => [...facts(s).names].some((n) => names.has(n))))
      refuse();
    const sources = leaves.map((l) => {
      const v = value(l);
      if (v === undefined || !numbers(v) || !isSubLane(type(v).lane, 'real'))
        decline(l, 'a list integrand whose list is not a list of reals');
      return lists.listSource(v);
    });
    if (lists.conflictingLengths(sources.map((s) => s.length)))
      decline(e, 'lists of different lengths');
    let length = sources[0].length;
    for (const s of sources.slice(1)) {
      const fixed = lists.knownLength(length);
      if (
        arms.conditional &&
        s.length !== length &&
        (fixed === undefined || fixed !== lists.knownLength(s.length))
      )
        decline(
          e,
          'a list integrand with a condition whose lists can have different lengths'
        );
      length = lists.agreedLength(e, length, s.length)!;
    }
    const domain = integralBounds(bounds);
    const k = b.newValue(scalarType('integer'));
    return region(
      'build',
      [length],
      [k],
      () => {
        const marked = integrals.filter((x) => !elementIntegrals.has(x));
        marked.forEach((x) => elementIntegrals.add(x));
        leaves.forEach((l, j) => elementLeaves.set(l, sources[j].at(k)));
        try {
          return [integral(e, domain)];
        } finally {
          leaves.forEach((l) => elementLeaves.delete(l));
          marked.forEach((x) => elementIntegrals.delete(x));
        }
      },
      e
    )[0];
  };

  // D, ND and an applied Derivative share the runtime stencil. Reading
  // a vars name gives the same value at each sample (CE-2924).
  const numericDerivative = (
    e: Fn,
    point: V,
    name: string,
    body: Expression,
    order = 1
  ): V => {
    const effects = b.changes();
    const [out] = region(
      'derivative',
      [point, b.constant(order, 'integer')],
      ...realBody(e, name, body, 'a derivative'),
      e
    );
    if (b.changes() !== effects) decline(e, 'a derivative with an effect');
    return out;
  };

  /** The parameter and the body of a region of one real parameter, bound to
   *  `name`: the real value of `body` (`what`: the body, in a decline), and
   *  with an `envelope`, its real value too, the second yield. */
  const realBody = (
    e: Fn,
    name: string,
    body: Expression,
    what: string,
    log = false,
    envelope?: Expression
  ): [V[], () => V[]] => {
    const t = b.newValue(scalarType('real'));
    return [
      [t],
      () =>
        withFrame(true, (frame) => {
          frame.names.set(name, { v: t, role: 'index' });
          const y = scalar(body);
          if (!isSubLane(type(y).lane, 'real'))
            decline(e, `${what} that is not real`);
          // The second yield: the envelope of `integrate.trig`.
          const second = (): V[] => {
            if (envelope === undefined) return [];
            const g = scalar(envelope);
            if (!isSubLane(type(g).lane, 'real'))
              decline(e, `${what} whose envelope is not real`);
            return [g];
          };
          // A sample that is not finite: its finite value in log space, if any.
          const form =
            log && cx.can.hostProgram && logSpaceProduct(body, [name]);
          if (!form) return [y, ...second()];
          const big = b.constant(Infinity, 'real');
          const fin = (v: V) => apply(e, 'Less', [apply(e, 'Abs', [v]), big]);
          const keep = () => y;
          const alt = () => {
            const w = scalar(form);
            return branch(e, fin(w), () => w, keep, true);
          };
          return [branch(e, fin(y), keep, alt, true)!, ...second()];
        }),
    ];
  };

  return { integral, numericDerivative, elementLeaves };
}

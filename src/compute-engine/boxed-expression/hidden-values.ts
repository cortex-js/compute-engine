/**
 * The value definitions whose value is hidden for the extent of a call (the
 * value shield, `withValueShield()` in `utils.ts`). A read of the value of
 * a hidden definition finds no value; its type is not changed, and nothing
 * is written on the definition, so a shield can run inside a type
 * derivation. The innermost call is on top. A definition belongs to one
 * engine, so one stack serves every engine.
 */
type Shield = {
  defs: readonly object[];
  /** The values are coefficients of a formula (`inFormulaCaller()`). */
  formula: boolean;
  /** The formula is an equation that is solved (`isHiddenCoefficient()`). */
  equation: boolean;
  /** The program asks for the names to stay symbols (`HoldValues`). */
  held: boolean;
  /** The value is the one of the variable that an operator names. A function
   * that the formula calls reads it (`inOrdinaryCall()`). */
  variable: boolean;
  /** The values are hidden after the end of their call too
   * (`isHiddenAfterCall()`). */
  ended: boolean;
  /** The symbol of each variable that an operator names, while its formula is
   * evaluated (`runningVariable()`). */
  symbols?: ReadonlyMap<string, object>;
};
const hidden: Shield[] = [];

/** What a shield hides the values for: the coefficients of a formula, the
 * coefficients of an equation, which is a formula that is solved, the names
 * that a `HoldValues` of the program holds, the variables that a function
 * reads in the activation of a call that has ended, or the variable that an
 * operator names (`named-variable.ts`). */
export type ShieldMode = 'formula' | 'equation' | 'held' | 'ended' | 'variable';

/** Run the body of a function of the program: `D(f(3), x)` does not hide the
 * `x` that `f` reads. */
export function inOrdinaryCall<T>(run: () => T): T {
  const leave = enterOrdinaryCall();
  try {
    return run();
  } finally {
    leave?.();
  }
}

/** `inOrdinaryCall()` with no frame of its own on the stack of a recursion. The result
 * ends it. */
export function enterOrdinaryCall(): (() => void) | undefined {
  if (!hidden.some((shield) => shield.variable)) return undefined;
  const outer = hidden.splice(0);
  hidden.push(...outer.filter((shield) => !shield.variable));
  return () => {
    hidden.length = 0;
    hidden.push(...outer);
  };
}

/** The symbol that `name`, which reads the definition `def`, stands for while the
 * formula of an operator that names it is evaluated: the variable of that operator.
 * A constant is no exception: `e` is the variable in `limit(D(e^3, e), e, 2)`.
 * `undefined` when no operator that is evaluated names it. */
export function runningVariable(
  name: string,
  def: object | undefined
): object | undefined {
  for (let i = hidden.length - 1; i >= 0; i--) {
    const symbol = hidden[i].symbols?.get(name);
    if (
      symbol &&
      (def === undefined ||
        (def as { isConstant?: boolean }).isConstant === true ||
        hidden[i].defs.includes(def))
    )
      return symbol;
  }
  return undefined;
}

export function hasRunningVariable(): boolean {
  return hidden.some((shield) => shield.symbols !== undefined);
}

/** The innermost operator that is evaluated with a named variable, as a key, or
 * `undefined`: a value that is computed there can hold the variable, and another
 * evaluation must not use it. */
export function runningVariableKey(): object | undefined {
  for (let i = hidden.length - 1; i >= 0; i--)
    if (hidden[i].symbols !== undefined) return hidden[i];
  return undefined;
}

/** True when the value of the definition `def` is hidden. */
export function valueIsHidden(def: object): boolean {
  if (hidden.length === 0) return false;
  for (let i = hidden.length - 1; i >= 0; i--)
    if (hidden[i].defs.includes(def)) return true;
  return false;
}

/**
 * True when `def` is a coefficient of the equation that is being solved and
 * its value is hidden. A constant is then an unknown (`unknowns`), as a
 * variable with a hidden value is: the solver reads an expression with no
 * unknowns as decided, and a residual that holds a constant with no value,
 * such as `c·(1/c - 1) + c - 1`, is not decided.
 */
export function isHiddenCoefficient(def: object): boolean {
  if (hidden.length === 0) return false;
  return hidden.some((shield) => shield.equation && shield.defs.includes(def));
}

/** True when the value of `def` is hidden also in the activation of a call that
 * has ended. The calls of a function share the definitions of its variables, so
 * another shield hides the value in a running call only: a function that another
 * call made keeps its own value. */
export function isHiddenAfterCall(def: object): boolean {
  if (hidden.length === 0) return false;
  return hidden.some((shield) => shield.ended && shield.defs.includes(def));
}

/** The record of the innermost call of `withHiddenValues()`, `undefined`
 * outside one: a result that a value read made is kept with it. */
export function hiddenValuesKey(): object | undefined {
  return hidden.length === 0 ? undefined : hidden[hidden.length - 1];
}

/** The names of the variables of the engine `ce` whose values are hidden. The
 * coefficients of a formula (`ShieldMode`) are not included: another variable
 * with the name of one keeps its value. */
export function hiddenVariableNames(ce: object): Set<string> {
  const names = new Set<string>();
  for (const shield of hidden) {
    if (shield.formula) continue;
    for (const def of shield.defs) {
      const { name, _engine } = def as { name?: string; _engine?: object };
      if (name !== undefined && _engine === ce) names.add(name);
    }
  }
  return names;
}

/** Run `fn` with the values of the definitions `defs` hidden. */
export function withHiddenValues<T>(
  defs: ReadonlyArray<object>,
  fn: () => T,
  mode?: ShieldMode,
  symbols?: ReadonlyMap<string, object>
): T {
  hidden.push({
    defs,
    symbols,
    formula: mode === 'formula' || mode === 'equation',
    equation: mode === 'equation',
    held: mode === 'held',
    ended: mode === 'ended',
    variable: mode === 'variable',
  });
  try {
    return fn();
  } finally {
    hidden.pop();
  }
}

/** Nested binders own their requests and bounds. They can read the
 * enclosing assignments hidden during symbolic folding, while ordinary
 * shields (including HoldValues) and actual lexical bindings remain. */
export function inFormulaCaller<T>(run: () => T): T {
  if (!hidden.some((shield) => shield.formula)) return run();
  const outer = hidden.splice(0);
  hidden.push(...outer.filter((shield) => !shield.formula));
  enclosingFormulas.push(outer);
  try {
    return run();
  } finally {
    enclosingFormulas.pop();
    hidden.length = 0;
    hidden.push(...outer);
  }
}

let hiddenValueReads = 0;

/**
 * The number of times the value of a coefficient that a shield hides was read
 * (`inFormulaCaller()`), for the process. The record of a derivative compares
 * the count before and after an attempt: a result that needed such a value
 * depends on the variables that the value reads.
 */
export function hiddenValueReadCount(): number {
  return hiddenValueReads;
}

/** Count a read of a hidden value, or a use of a recorded derivative that
 * needed one. */
export function noteHiddenValueRead(): void {
  hiddenValueReads += 1;
}

/** Run `fn` with the values of the definitions `defs` visible, except those
 * that a `HoldValues` of the program hides. The variable of an integral has
 * the name of a variable of the program, and the shield of the integral hides
 * the value of the second one. A stored formula that reads the variable of the
 * program is computed with this function. */
export function withVisibleValues<T>(
  defs: ReadonlySet<object>,
  fn: () => T
): T {
  const outer = hidden.splice(0);
  hidden.push(
    ...outer.map((shield) =>
      shield.held
        ? shield
        : { ...shield, defs: shield.defs.filter((def) => !defs.has(def)) }
    )
  );
  try {
    return fn();
  } finally {
    hidden.length = 0;
    hidden.push(...outer);
  }
}

let zeroProductsKept = false;

/** True while `withZeroProductsKept()` runs. */
export function keepsZeroProducts(): boolean {
  return zeroProductsKept;
}

/**
 * Run `fn` with each product of 0 and a variable whose value is hidden kept as
 * a product. Elsewhere the product is 0 (`zeroProductReadsVariable()` in
 * `utils.ts`). The code that takes a limit reads the product as the sign that
 * the limit is 0 for a generic value only: with `k := 0`,
 * `t·ln(k)·sin(1/t)` has no limit at 0.
 */
export function withZeroProductsKept<T>(fn: () => T): T {
  const outer = zeroProductsKept;
  zeroProductsKept = true;
  try {
    return fn();
  } finally {
    zeroProductsKept = outer;
  }
}

/** The shields that the running calls of `inFormulaCaller()` set aside. */
const enclosingFormulas: ReadonlyArray<Shield>[] = [];

/** True when `def` is a coefficient of an enclosing formula that is being
 * computed: its value is visible to a nested binder, but the result of that
 * binder is a part of the formula, where the coefficient stays a symbol. */
export function isEnclosingCoefficient(def: object): boolean {
  return enclosingFormulas.some((shields) =>
    shields.some((shield) => shield.formula && shield.defs.includes(def))
  );
}

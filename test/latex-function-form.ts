import type { Expression } from '../src/compute-engine';

/** Whether `body` is a block with no local, which the body of a function takes
 * as it is. */
function isPlainBlock(body: any): boolean {
  return body[0] === 'Block' && !JSON.stringify(body).includes('"Declare"');
}

/**
 * `json`, a derivative or an integral with its variable, in the form that LaTeX
 * is parsed to: the variable is the parameter of a function
 * (`docs/SCOPING-MODEL.md`, "The variable of a LaTeX derivative, integral or
 * limit"). `["D", e, "x"]` is `["Apply", ["D", ["Function", e, "x"]], "x"]`, and
 * `["Integrate", e, limits]` is `["Integrate", ["Function", e, "x"], limits]`.
 *
 * With the option `canonical`, the body of each function made here is a `Block`,
 * as in a canonical expression. The other options are the operands that are the
 * name of a function: `\\frac{df}{dx}` is `["Apply", ["D", "f"], "x"]`.
 */
export function latexForm(json: any, ...options: string[]): any {
  if (!Array.isArray(json)) return json;
  const canonical = options.includes('canonical');
  const [head, ...ops] = json.map((x) => latexForm(x, ...options));
  const fn = (body: any, v: string) =>
    options.includes(body) || (Array.isArray(body) && body[0] === 'Function')
      ? body
      : [
          'Function',
          canonical && !isPlainBlock(body) ? ['Block', body] : body,
          v,
        ];

  if (head === 'D' && ops.length > 1) {
    let result = ops[0];
    // A mixed partial of a function is one of its value
    const names = new Set(ops.slice(1).map((v) => (v[0] === 'Set' ? v[1] : v)));
    if (options.includes(result) && names.size > 1) result = [result, ...names];
    // A mixed partial that is an operand is not part of the order
    let isRun = json[1][0] !== 'D' || json[1].length === 3;
    for (const v of ops.slice(1)) {
      if (Array.isArray(v) && v[0] === 'Set')
        result = ['Apply', ['Derivative', fn(result, v[1]), v[2]], v[1]];
      else if (
        isRun &&
        result[0] === 'Apply' &&
        result[1][0] === 'D' &&
        result[2] === v
      )
        // The second derivative in the same variable: `D(D(f))`
        result = ['Apply', ['D', result[1]], v];
      else result = ['Apply', ['D', fn(result, v)], v];
      isRun = true;
    }
    return result;
  }
  if (head === 'Integrate' && ops.length === 2 && ops[0][0] !== 'Function') {
    const [body, limits] = ops;
    if (typeof limits === 'string')
      return ['Apply', ['Integrate', fn(body, limits)], limits];
    if (limits[0] === 'Tuple' && limits[1] !== 'Nothing')
      return ['Integrate', fn(body, limits[1]), limits];
  }
  if (
    canonical &&
    head === 'Integrate' &&
    ops[1]?.[0] === 'Limits' &&
    ops[1][2] === 'Nothing' &&
    ops[1][3] === 'Nothing'
  )
    return ['Apply', ['Integrate', fn(ops[0], ops[1][1])], ops[1][1]];
  return [head, ...ops];
}

/** `expr`, with its derivatives and its integrals in the form that LaTeX is
 * parsed to (`latexForm()`). */
export function inLatexForm(expr: Expression): Expression {
  return expr.engine.box(latexForm(expr.canonical.json, 'canonical'));
}

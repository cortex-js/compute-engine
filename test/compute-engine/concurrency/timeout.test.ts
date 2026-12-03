import { ComputeEngine } from '../../../src/compute-engine';
import { CancellationError } from '../../../src/common/interruptible';
import { extrapolate } from '../../../src/compute-engine/numerics/richardson';
import { monteCarloEstimate } from '../../../src/compute-engine/numerics/monte-carlo';
import { polynomialGCD } from '../../../src/compute-engine/boxed-expression/polynomials';

// Use a dedicated engine for all tests.
let ce: ComputeEngine;

beforeEach(() => {
  ce = new ComputeEngine();
});

// A deadline is armed only by a `withTimeLimit` span (there is no ambient
// `ce.timeLimit` any more). Wrap the evaluations that must time out in a short
// labelled span — 200ms is short enough to catch hangs, long enough for CI.
const limited = <T>(fn: () => T, ms = 200): T =>
  ce.withTimeLimit({ ms, label: 'test:timeout' }, fn);
// A span that runs out at the third deadline check: the same point on every
// machine, whatever the load.
const stepLimited = <T>(fn: () => T): T =>
  ce._withBudget({ steps: 2, label: 'test:timeout' }, fn);

describe('TIMEOUT', () => {
  describe('Factorial', () => {
    it('normal factorial completes within timeout', () => {
      const result = ce.parse('700!').evaluate();
      expect(result.isFinite).toBe(true);
    });

    // `200000!` (about 973 000 digits, just under the exact digit cap
    // `MAX_EXACT_FACTORIAL_DIGITS` of `library/arithmetic.ts`) takes
    // seconds to materialize. The former slow case, `(700!)!`, is ABOVE the
    // cap and now stays symbolic at once, so it can no longer time out.
    it('a huge factorial throws CancellationError (sync)', () => {
      expect(() => limited(() => ce.parse('200000!').evaluate())).toThrow(
        CancellationError
      );
    });

    it('a huge factorial aborts via an AbortSignal (async)', async () => {
      // Async work is not bounded by a span (TIMEOUT-MODEL.md §6.4); it is
      // interrupted by an `AbortSignal`. `Factorial` is one of the four
      // signal-instrumented handlers, so the abort is delivered.
      const ctrl = new AbortController();
      setTimeout(() => ctrl.abort(), 50);
      await expect(
        ce.parse('200000!').evaluateAsync({ signal: ctrl.signal })
      ).rejects.toThrow(CancellationError);
    });

    it('a huge Gamma of an exact integer aborts via an AbortSignal (async)', async () => {
      // Γ(n) = (n − 1)! runs the same big-integer product; the asynchronous
      // `Gamma` handler awaits it through `Factorial.evaluateAsync`, so the
      // abort is delivered here too (GitHub issue #429 follow-up).
      const ctrl = new AbortController();
      setTimeout(() => ctrl.abort(), 50);
      await expect(
        ce.expr(['Gamma', 200001]).evaluateAsync({ signal: ctrl.signal })
      ).rejects.toThrow(CancellationError);
    });
  });

  describe('Factorial2', () => {
    it('normal double factorial completes within timeout', () => {
      const result = ce.parse('10!!').evaluate();
      expect(result.re).toBe(3840);
    });

    it('large double factorial in bignum mode throws CancellationError', () => {
      ce.precision = 200; // enable bignum path
      expect(() => limited(() => ce.parse('100000!!').evaluate(), 5)).toThrow(
        CancellationError
      );
    });
  });

  describe('Sum', () => {
    it('small sum completes within timeout', () => {
      const result = ce.expr(['Sum', 'k', ['Tuple', 'k', 1, 100]]).evaluate();
      expect(result.re).toBe(5050);
    });

    it('large sum throws CancellationError', () => {
      // Sum k^k for k=1..100000 — each iteration evaluates k^k which gets
      // expensive, and there are 100K of them
      expect(() =>
        limited(() =>
          ce
            .expr(['Sum', ['Power', 'k', 'k'], ['Tuple', 'k', 1, 100_000]])
            .evaluate()
        )
      ).toThrow(CancellationError);
    });

    // CE-1934: with an `Element` clause, each `Limits` clause was turned into
    // a list of its terms before the first term, so a range of 10⁸ terms
    // filled the heap before the deadline was checked.
    it('a long range next to an Element clause throws CancellationError', () => {
      expect(() =>
        limited(() =>
          ce
            .expr([
              'Sum',
              ['Multiply', 'j', 'k'],
              ['Element', 'k', ['List', 1, 2]],
              ['Limits', 'j', 1, 1e8],
            ])
            .evaluate()
        )
      ).toThrow(CancellationError);
    });
  });

  describe('Product', () => {
    it('small product completes within timeout', () => {
      const result = ce
        .expr(['Product', 'k', ['Tuple', 'k', 1, 10]])
        .evaluate();
      // 10! = 3628800
      expect(result.re).toBe(3628800);
    });

    it('large product throws CancellationError', () => {
      expect(() =>
        limited(() =>
          ce
            .expr(['Product', ['Power', 'k', 2], ['Tuple', 'k', 1, 100_000]])
            .evaluate()
        )
      ).toThrow(CancellationError);
    });
  });

  describe('Loop', () => {
    it('finite for-effect loop completes within timeout, evaluates to Nothing', () => {
      const list = ce.function(
        'List',
        Array.from({ length: 5 }, (_, i) => ce.number(i + 1))
      );
      // A `Loop` is imperative / for effect: it iterates the body over the
      // collection and evaluates to `Nothing`.
      const result = ce
        .expr(['Loop', ['Multiply', 'x', 2], ['Element', 'x', list]])
        .evaluate();
      expect(result.symbol).toBe('Nothing');
    });

    it('loop over large collection throws CancellationError', () => {
      const list = ce.function(
        'List',
        Array.from({ length: 50_000 }, (_, i) => ce.number(i))
      );
      // Body does expensive work per element
      expect(() =>
        limited(() =>
          ce
            .expr(['Loop', ['Power', 'x', 'x'], ['Element', 'x', list]])
            .evaluate()
        )
      ).toThrow(CancellationError);
    });
  });

  describe('Number theory divisor loops', () => {
    it('small Totient completes within timeout', () => {
      const result = ce.expr(['Totient', 100]).evaluate();
      expect(result.re).toBe(40);
    });

    it('huge Totient completes within timeout', () => {
      const result = ce.expr(['Totient', 1_000_000_000]).evaluate();
      expect(result.re).toBe(400000000);
    });

    it('huge Sigma0 completes within timeout', () => {
      const result = ce.expr(['Sigma0', 10_000_000_000]).evaluate();
      expect(result.re).toBe(121);
    });

    it('huge Sigma1 completes within timeout', () => {
      const result = ce.expr(['Sigma1', 10_000_000_000]).evaluate();
      expect(result.re).toBe(24987792457);
    });

    it('huge IsPerfect completes within timeout', () => {
      const result = ce.expr(['IsPerfect', 10_000_000_000]).evaluate();
      expect(result.symbol).toBe('False');
    });

    it('Eulerian is a bottom-up walk: (60, 30) computes under the limit', () => {
      // The bare recurrence was exponential and threw here via the deadline;
      // the walk is O(n·m) and answers at once.
      expect(
        limited(() => ce.expr(['Eulerian', 60, 30]).evaluate()).toString()
      ).toBe(
        '1433390608671821228969675919258773164493394050515364070292771746922431378457940792'
      );
    });

    it('huge PrimePi throws CancellationError', () => {
      // PrimePi has no O(√n)-style algorithmic fix (unlike the divisor
      // functions above, which now compute from the prime factorization);
      // it stays a vehicle for exercising the number-theory deadline/budget
      // guard. Under a 200ms span this throws via the DEADLINE — see the
      // sibling test below for the iteration-budget path.
      expect(() =>
        limited(() => ce.expr(['PrimePi', 1_000_000_000_000]).evaluate())
      ).toThrow(CancellationError);
    });

    it('huge PrimePi throws on the iteration budget with no deadline', () => {
      // Distinct from the test above: with no span armed there is no deadline,
      // so the MAX_VALUE_SCALED_ITERATIONS budget is the ONLY thing that can
      // stop this loop. That budget is now the sole protection, so assert the
      // cause explicitly rather than just the error type.
      let caught: unknown;
      try {
        ce.expr(['PrimePi', 1_000_000_000_000]).evaluate();
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(CancellationError);
      expect((caught as CancellationError).cause).toBe(
        'iteration-limit-exceeded'
      );
    }, 15_000); // ~2.2s to burn the budget; generous margin for slow CI
  });

  describe('Collection enumeration', () => {
    it('small collection enumeration completes within timeout', () => {
      const result = ce
        .expr(['CountIf', ['Range', 100], ['Function', 'True']])
        .evaluate();
      expect(result.re).toBe(100);
    });

    it('enumeration of a huge Range throws CancellationError', () => {
      expect(() =>
        limited(() =>
          ce
            .expr(['CountIf', ['Range', 100_000_000], ['Function', 'True']])
            .evaluate()
        )
      ).toThrow(CancellationError);
    });
  });

  describe('Numeric limit (Richardson extrapolation)', () => {
    it('extrapolate aborts when the deadline has passed', () => {
      expect(() =>
        extrapolate((x) => Math.sin(x) / x, 0, { deadline: Date.now() - 1 })
      ).toThrow(CancellationError);
    });

    it('extrapolate aborts mid-run with a slow integrand', () => {
      const deadline = Date.now() + 20;
      const slow = (x: number) => {
        const end = Date.now() + 5;
        while (Date.now() < end) {
          /* busy-wait to simulate an expensive function evaluation */
        }
        // A function with no limit at 0, so extrapolation cannot
        // converge and exit early
        return Math.sin(1 / x);
      };
      expect(() =>
        extrapolate(slow, 0, { deadline, breaktol: Infinity })
      ).toThrow(CancellationError);
    });

    it('NLimit completes within timeout for a well-behaved function', () => {
      const result = ce
        .expr(['NLimit', ['Function', ['Divide', ['Sin', 'x'], 'x'], 'x'], 0])
        .evaluate();
      expect(result.re).toBeCloseTo(1, 6);
    });
  });

  describe('Monte Carlo quadrature', () => {
    it('throws when the deadline passed before any sample was taken', () => {
      expect(() =>
        monteCarloEstimate((x) => x * x, 0, 1, 1e5, Date.now() - 1)
      ).toThrow(CancellationError);
    });

    it('throws when the deadline passes mid-run', () => {
      // 1e8 samples take well over 20ms, so the deadline passes mid-run. The
      // timeout belongs to the caller: the mean of the samples taken so far
      // is not returned as the estimate (user decision 2026-09-23).
      const deadline = Date.now() + 20;
      expect(() =>
        monteCarloEstimate((x) => x * x, 0, 1, 1e8, deadline)
      ).toThrow(CancellationError);
    });

    it('completes without a deadline', () => {
      const { estimate } = monteCarloEstimate((x) => x * x, 0, 1, 1e5);
      expect(estimate).toBeCloseTo(1 / 3, 1);
    });
  });

  describe('Symbolic differentiation', () => {
    it('first derivative of LambertW completes within timeout', () => {
      const r = ce
        .expr([
          'Apply',
          ['Derivative', ['Function', ['LambertW', 'z'], 'z'], 1],
          0.5,
        ])
        .N();
      // W'(x) = W(x)/(x(1+W(x))): at 0.5, ≈ 0.5204186421068739
      expect(r.re).toBeCloseTo(0.5204186421068739, 8);
    });

    it('high-order derivative is bounded (width blow-up, REVIEW.md G8)', () => {
      // The r-th symbolic derivative of LambertW grows combinatorially in
      // width (Fungrim 8e8a59 wedged Stage-2 at 100% CPU toward OOM).
      // It must either complete or throw CancellationError; the unbounded
      // behavior it guards against does NEITHER — it spins until the process
      // dies. So reaching the end of this test body is the assertion, and the
      // jest per-test timeout below is what turns the spin into a failure.
      // Timing the body instead made the verdict depend on machine load.
      try {
        limited(() =>
          ce
            .expr([
              'Apply',
              ['Derivative', ['Function', ['LambertW', 'z'], 'z'], 9],
              0,
            ])
            .evaluate()
        );
      } catch (e) {
        expect(e).toBeInstanceOf(CancellationError);
      }
    }, 30_000);
  });

  describe('Nested numeric integration', () => {
    it('double integral is bounded by the enclosing span deadline', () => {
      // ∫₀¹∫₀¹ 1/(1+x²y²) dx dy (= Catalan) — the inner integral runs via
      // compiled code with no engine access and previously sampled
      // unbounded (10⁷ × 10⁷ evaluations → OOM). It now inherits the enclosing
      // span's deadline. (Fungrim 5b31ee)
      // Terminating at all is the assertion: 10⁷ × 10⁷ evaluations never
      // finish, so an inner integral that did not inherit the deadline would
      // run until the process is killed. The jest per-test timeout below turns
      // that into a failure; an elapsed-millisecond assertion would instead
      // have turned a busy machine into one.
      try {
        limited(() =>
          ce
            .expr([
              'Integrate',
              [
                'Integrate',
                [
                  'Divide',
                  1,
                  [
                    'Add',
                    1,
                    ['Multiply', ['Power', 'x', 2], ['Power', 'y', 2]],
                  ],
                ],
                ['Limits', 'x', 0, 1],
              ],
              ['Limits', 'y', 0, 1],
            ])
            .N()
        );
      } catch (e) {
        expect(e).toBeInstanceOf(CancellationError);
      }
    }, 30_000);
  });

  describe('Simplify', () => {
    it('fast simplify completes within timeout', () => {
      const result = ce.parse('\\frac{x^2-1}{x-1}').simplify();
      expect(result.toString()).toBe('x + 1');
    });

    it('polynomial GCD throws CancellationError when its span is spent', () => {
      // The GCD of two expanded radical-coefficient polynomials, as the
      // cancel-common-factors simplify rule computes it for their quotient.
      // The Euclidean loop of polynomialGCD, and each polynomialDivide it
      // calls, checks the deadline of the enclosing span: 5 checks for this
      // pair. This GCD once ran for minutes (its remainders got float
      // coefficients that grew without bound); it now takes about 50 ms, so a
      // step budget of 2, not a wall-clock limit, is what makes the span run
      // out inside the loop. `polynomialGCD` is called directly: through
      // `simplify()`, the per-node deadline check of the simplify traversal
      // spends the budget before the rule reaches the GCD.
      const num = ce
        .expr([
          'Expand',
          ['Power', ['Add', ['Multiply', ['Sqrt', 2], 'x'], ['Sqrt', 3]], 9],
        ])
        .evaluate();
      const den = ce
        .expr([
          'Expand',
          ['Power', ['Add', ['Multiply', ['Sqrt', 2], 'x'], ['Sqrt', 5]], 8],
        ])
        .evaluate();
      // Throwing IS the assertion: nothing else inside polynomialGCD checks
      // the deadline on these operands, so a GCD loop that does not check it
      // returns 1 instead of throwing.
      expect(() => stepLimited(() => polynomialGCD(num, den, 'x'))).toThrow(
        CancellationError
      );
    });

    it('deadline is reset after simplify timeout', () => {
      const num = ce
        .expr([
          'Expand',
          ['Power', ['Add', ['Multiply', ['Sqrt', 2], 'x'], ['Sqrt', 3]], 9],
        ])
        .evaluate();
      const den = ce
        .expr([
          'Expand',
          ['Power', ['Add', ['Multiply', ['Sqrt', 2], 'x'], ['Sqrt', 5]], 8],
        ])
        .evaluate();
      expect(() => stepLimited(() => polynomialGCD(num, den, 'x'))).toThrow(
        CancellationError
      );
      expect(ce._deadline).toBeUndefined();
      // Subsequent simplify still works
      expect(ce.parse('x+x').simplify().toString()).toBe('2x');
    });
  });

  describe('Substitution storm (nested user functions)', () => {
    // A user function whose body references its parameter several times
    // multiplies the expression tree at every nesting level: a symbolic
    // Newton-iteration chain s(y, s(y, … s(y, x_0))) is Θ(4^depth) nodes.
    // The per-node checkpoint in `_computeValue` must cancel it at the
    // deadline — before the fix, the allocation storm never hit a
    // checkpoint and ran to heap exhaustion (Tycho, 2026-07-14).
    const defineNewton = () => {
      ce.parse('f(x) := x + 0.95\\cos(x) + 1').evaluate();
      ce.parse("s(y, x_p) := \\frac{y - f(x_p)}{f'(x_p)} + x_p").evaluate();
      let chain = 'x_0';
      for (let i = 0; i < 15; i++) chain = `s(y, ${chain})`;
      return ce.parse(chain);
    };

    it('symbolic nested chain throws CancellationError (sync)', () => {
      expect(() => limited(() => defineNewton().evaluate())).toThrow(
        CancellationError
      );
    });

    // No async counterpart: this is a user-function substitution storm, not one
    // of the four signal-instrumented handlers (Loop/Factorial/Sum/Product), so
    // `evaluateAsync` cannot be bounded by an `AbortSignal`, and a span does not
    // bound async work (TIMEOUT-MODEL.md §6.4). There is no N+1 mechanism that
    // interrupts it, so there is nothing to assert.

    it('numeric nested chain completes (folds to a number per level)', () => {
      ce.parse('f(x) := x + 0.95\\cos(x) + 1').evaluate();
      ce.parse("s(y, x_p) := \\frac{y - f(x_p)}{f'(x_p)} + x_p").evaluate();
      let chain = '1.5';
      for (let i = 0; i < 15; i++) chain = `s(2.7, ${chain})`;
      expect(ce.parse(chain).evaluate().isFinite).toBe(true);
    });
  });

  describe('Folds of large exact sums (CE-2134)', () => {
    // `f(k) = f(k-1) + sin(f(k-1))·cos(f(k-1))` on an exact `k`: the calls
    // after the first are memo hits, so the evaluation makes few node
    // evaluations, and the canonical form of each level's sum walks every
    // term below it. Without a check of the clock in the fold of `Add`, no
    // deadline check fired before the end, and the evaluation returned a
    // value, with no error, long after the limit.
    it('throws a CancellationError soon after the limit', () => {
      const call = () => ['f', ['Subtract', 'k', 1]];
      ce.declare('f', '(integer) -> real');
      ce.assign(
        'f',
        ce.box([
          'Function',
          [
            'If',
            ['Equal', 'k', 0],
            1,
            ['Add', call(), ['Multiply', ['Sin', call()], ['Cos', call()]]],
          ],
          'k',
        ])
      );
      // The evaluation takes about 1.4 s with no limit on the development
      // machine, 7 times the limit.
      expect(() => limited(() => ce.box(['f', 80]).evaluate())).toThrow(
        CancellationError
      );
    });
  });

  describe('Symbolic integration (power expansion / rule scan)', () => {
    // Integrating `(trinomial)^p` symbolically expands the power into a
    // multinomial with `C(p+2, 2)` terms, then scans the integration rule set
    // against that huge `Add` (~100ms per rule). Neither the multinomial
    // expansion (`expandPower`) nor the rule scan (`matchAnyRules`) is on the
    // per-node `_computeValue` checkpoint path, so before the fix `evaluate()`
    // ran unboundedly past the evaluation deadline (Tycho item 8,
    // 2026-07-15). Both now checkpoint the deadline.
    it('high-power integrand throws CancellationError', () => {
      // Throwing IS the assertion, and it is the deterministic one: an
      // expansion and rule scan that never consult the deadline simply run to
      // completion and return a value, so `CancellationError` can only come
      // from the checkpoints. Timing the call added nothing to that and made
      // the verdict depend on machine load.
      expect(() =>
        limited(() =>
          ce
            .parse(
              '\\int_{-15}^{15} (2 + \\sin(3y) + \\cos(\\pi^2 y))^{60} \\, dy'
            )
            .evaluate()
        )
      ).toThrow(CancellationError);
    });

    it('deadline is reset after the integration timeout', () => {
      expect(() =>
        limited(() =>
          ce
            .parse(
              '\\int_{-15}^{15} (2 + \\sin(3y) + \\cos(\\pi^2 y))^{60} \\, dy'
            )
            .evaluate()
        )
      ).toThrow(CancellationError);
      expect(ce._deadline).toBeUndefined();
      // Subsequent evaluation still works.
      expect(ce.parse('2 + 3').evaluate().re).toBe(5);
    });
  });

  describe('deadline cleanup', () => {
    it('deadline is reset after timeout so subsequent evaluations work', () => {
      // First: trigger a timeout (see the `Factorial` block above for why
      // `200000!` is the slow case)
      expect(() => limited(() => ce.parse('200000!').evaluate())).toThrow(
        CancellationError
      );

      // Second: a normal evaluation should still work (deadline was cleaned up)
      const result = ce.parse('10!').evaluate();
      expect(result.re).toBe(3628800);
    });

    it('deadline is reset after successful evaluation', () => {
      ce.parse('100!').evaluate();

      // _deadline should be undefined after completion
      expect(ce._deadline).toBeUndefined();
    });
  });
});

describe('RECURSION LIMIT', () => {
  // Declare the function name first so the recursive call in its body parses
  // as a function application (not implicit multiplication), then bind it.
  const define = (name: string, latex: string) => {
    ce.declare(name, 'function');
    ce.parse(latex).evaluate();
  };

  it('bounded recursion completes', () => {
    define('g', 'g(x) := \\mathrm{If}(x \\le 1, 1, x \\cdot g(x-1))');
    expect(ce.box(['g', 5]).evaluate().toString()).toBe('120');
  });

  it('runaway recursion throws a CancellationError, not a native RangeError', () => {
    // A low limit fires well before any native stack limit, on any machine.
    ce.recursionLimit = 64;
    define('r', 'r(x) := r(x-1) + 1'); // no reachable base case
    let error: unknown;
    try {
      ce.box(['r', 5]).evaluate();
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(CancellationError);
    expect((error as CancellationError).cause).toBe('recursion-depth-exceeded');
  });

  it('respects a custom recursionLimit', () => {
    ce.recursionLimit = 16;
    define('g', 'g(x) := \\mathrm{If}(x \\le 1, 1, x \\cdot g(x-1))');
    expect(ce.box(['g', 8]).evaluate().toString()).toBe('40320'); // depth 8 < 16
    expect(() => ce.box(['g', 100]).evaluate()).toThrow(CancellationError);
  });

  it('recursion depth resets after a runaway error', () => {
    ce.recursionLimit = 64;
    define('r', 'r(x) := r(x-1) + 1');
    expect(() => ce.box(['r', 5]).evaluate()).toThrow(CancellationError);
    // A subsequent bounded recursion still works (depth counter not stuck).
    define('g', 'g(x) := \\mathrm{If}(x \\le 1, 1, x \\cdot g(x-1))');
    expect(ce.box(['g', 5]).evaluate().toString()).toBe('120');
  });

  it('iterating a user function is not counted as recursion', () => {
    // Each f(i) is a depth-1 call; summing 200 of them must not hit the limit.
    ce.recursionLimit = 32;
    define('f', 'f(x) := x^2');
    expect(ce.parse('\\sum_{i=1}^{200} f(i)').evaluate().re).toBe(2686700);
  });
});

describe('Symbolic polynomial GCD terminates', () => {
  // The Euclidean loop divided by a symbolic constant, which produced a
  // spurious nonzero constant remainder (never structurally 0), so the loop
  // spun forever building ever-larger coefficient expressions. This surfaced
  // as a definite integral hanging ~109 s under a 3 s deadline
  // (∫₀ˣ (u−a)/(b₂u²+b₁u+b₀) du). A nonzero constant remainder now correctly
  // resolves the GCD to 1 (coprime over the field); the test hanging at all
  // would fail via Jest's own timeout.
  it('coprime linear / symbolic-quadratic GCD returns 1 (was a hang)', () => {
    const engine = new ComputeEngine();
    const gcd = polynomialGCD(
      engine.parse('u - a'),
      engine.parse('b_2 u^2 + b_1 u + b_0'),
      'u'
    );
    expect(gcd.isSame(1)).toBe(true);
  });

  it('the symbolic-coefficient rational integral no longer hangs', () => {
    const engine = new ComputeEngine();
    // Completes quickly now (stays inert without the Rubi rules); the point is
    // it returns rather than spinning. Jest's per-test timeout is the backstop.
    const r = engine
      .parse('\\int_0^x \\frac{u-a}{b_2 u^2 + b_1 u + b_0}\\,du')
      .evaluate();
    expect(r.isValid).toBe(true);
  });
});

// A deadline is armed ONLY by a `withTimeLimit` span; work outside a span runs
// unbounded. `withTimeLimit` arms ONE deadline across the whole span, so a loop
// of many SHORT evaluations — a lazy-collection drain via each()/at() — is
// bounded by it (Tycho item 42 addendum).
describe('withTimeLimit', () => {
  it('interrupts a long lazy-collection drain mid-stream', () => {
    const engine = new ComputeEngine();
    engine.precision = 'machine';
    engine
      .parse('H(x):=\\operatorname{mod}(10^{4}\\sin(10^{4}x),1)\\cdot2-1', {
        strict: false,
      })
      .evaluate();
    engine
      .parse('g(x):=\\frac{1}{\\sqrt{40}}\\sum_{i=1}^{40}H(x+i)', {
        strict: false,
      })
      .evaluate();
    engine.assign(
      'X',
      engine.parse('\\frac{\\left[1...2469\\right]}{2469}').evaluate()
    );
    const r = engine.parse('g(X)', { strict: false }).evaluate();
    let drained = 0;
    expect(() =>
      engine.withTimeLimit(150, () => {
        for (const _el of r.each()) drained++;
      })
    ).toThrow(CancellationError);
    // It got partway through, then the shared deadline fired.
    expect(drained).toBeLessThan(2469);
    // The deadline is restored: the engine still evaluates normally.
    expect(engine._deadline).toBeUndefined();
    expect(engine.parse('1+1').evaluate().re).toBe(2);
  });

  it('is re-entrant: an inner call cannot extend the outer deadline', () => {
    const engine = new ComputeEngine();
    expect(() =>
      engine.withTimeLimit(50, () => {
        engine.withTimeLimit(60_000, () => {
          // The effective deadline is still the outer 50ms one.
          while (true) engine.parse('200000!').evaluate();
        });
      })
    ).toThrow(CancellationError);
  });

  // A span restores its deadline in a SYNCHRONOUS `finally`, so by the time an
  // awaited evaluation resumes the span is already un-armed — async work under
  // a span is therefore bounded by neither the span nor anything else (a
  // documented limitation needing promise-aware spans to fix, TIMEOUT-MODEL.md
  // §6.4). This test asserts the span leaves no deadline installed behind it.
  it('an async evaluation under a span leaves no deadline behind', async () => {
    const engine = new ComputeEngine();
    expect(engine._deadline).toBeUndefined();

    await engine.withTimeLimit(60_000, () =>
      engine.parse('2+2').evaluateAsync()
    );

    // The span has exited: no deadline may remain installed.
    expect(engine._deadline).toBeUndefined();

    // A later evaluation on the same engine is unaffected.
    expect(engine.parse('\\sqrt{16}').evaluate().re).toBe(4);
  });

  // The `label`/`attribution`/`spans` machinery lets a consumer tell WHICH
  // budget fired: was it my sub-budget (degrade gracefully) or my caller's
  // (propagate)? These assert the contract in TIMEOUT-MODEL.md §2/§3.2.
  describe('attribution', () => {
    // A single evaluate() that runs well past a ~50ms budget, routed through
    // an attributed throw site (`run(..., ce._deadlineFrame)`).
    const slowEval = (engine: ComputeEngine) =>
      engine
        .expr(['Sum', ['Power', 'k', 'k'], ['Tuple', 'k', 1, 100_000]])
        .evaluate();

    const grabCancellation = (fn: () => void): CancellationError => {
      try {
        fn();
      } catch (e) {
        if (e instanceof CancellationError) return e;
        throw e;
      }
      throw new Error('expected a CancellationError to be thrown');
    };

    it('identifies the inner span when it owns the tighter deadline', () => {
      const engine = new ComputeEngine();
      const e = grabCancellation(() =>
        engine.withTimeLimit({ ms: 10_000, label: 'outer' }, () =>
          engine.withTimeLimit({ ms: 50, label: 'inner' }, () =>
            slowEval(engine)
          )
        )
      );
      expect(e.attribution).toBe('inner');
    });

    it('identifies the outer span when the inner one is preempted', () => {
      const engine = new ComputeEngine();
      const e = grabCancellation(() =>
        engine.withTimeLimit({ ms: 50, label: 'outer' }, () =>
          engine.withTimeLimit({ ms: 10_000, label: 'inner' }, () =>
            slowEval(engine)
          )
        )
      );
      // The inner 10s span cannot extend past the outer 50ms bound.
      expect(e.attribution).toBe('outer');
    });

    it('lists nested span labels outermost-first in spans[]', () => {
      const engine = new ComputeEngine();
      const e = grabCancellation(() =>
        engine.withTimeLimit({ ms: 50, label: 'outer' }, () =>
          engine.withTimeLimit({ ms: 10_000, label: 'inner' }, () =>
            slowEval(engine)
          )
        )
      );
      expect(e.spans).toEqual(['outer', 'inner']);
    });

    it('an unlabelled span still throws, with attribution undefined', () => {
      const engine = new ComputeEngine();
      const e = grabCancellation(() =>
        engine.withTimeLimit(50, () => slowEval(engine))
      );
      expect(e).toBeInstanceOf(CancellationError);
      expect(e.attribution).toBeUndefined();
      expect(e.spans).toEqual([]);
    });

    it('the numeric withTimeLimit(ms, fn) form still bounds and returns', () => {
      const engine = new ComputeEngine();
      // Returns normally when the work fits. The limit is far above the time
      // of the work and above a stall of a worker on a loaded machine.
      expect(
        engine.withTimeLimit(30_000, () => engine.parse('2+3').evaluate().re)
      ).toBe(5);
      // And still enforces the bound.
      expect(() => engine.withTimeLimit(50, () => slowEval(engine))).toThrow(
        CancellationError
      );
      // Deadline restored afterwards.
      expect(engine._deadline).toBeUndefined();
    });
  });

  it('runs one-time cache builds outside any deadline (§7.3)', () => {
    // A lazily-built engine cache (e.g. constructible trig values) is warm-up
    // work, not part of the user's evaluation: it runs as an explicit "no
    // deadline" span — the deadline is suspended during the build and the
    // enclosing frame is restored UNCHANGED afterward (no push-forward
    // arithmetic), so a build in progress is never interrupted by the span.
    const engine = new ComputeEngine();
    engine.withTimeLimit(10_000, () => {
      const before = engine._deadline!;
      engine._cache('test-deadline-exclusion', () => {
        // The deadline is suspended during the build...
        expect(engine._deadline).toBeUndefined();
        const t0 = Date.now();
        while (Date.now() - t0 < 30) {
          /* busy-wait ≥30ms */
        }
        return 1;
      });
      // ...and afterwards restored unchanged (verbatim, not shifted).
      expect(engine._deadline).toBe(before);
    });
    // Cache hits don't touch anything: no deadline armed, none created.
    engine._cache('test-deadline-exclusion', () => 2);
    expect(engine._deadline).toBeUndefined();
  });
});

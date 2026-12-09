import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-1965: an argument of a member call at a parameter with a function type
// is checked as the same argument of a function call: a function literal
// with no parameter type, and a library function, are admitted when they
// are compatible with the parameter type.
//

const PRELUDE = `protocol P { function eased(self: Self, ease: (real) -> real) -> Self }
type U = tuple<kind: string, n: real> is P {
  function eased(self: U, ease: (real) -> real) -> U { U(self.kind, self.n + ease(0)) }
}
function plain(u: U, ease: (real) -> real) -> U { U(u.kind, u.n + ease(0)) }
function viaParameter(x) { U("a", 1).eased(x) }
`;

function run(source: string): { value: string; diagnostics: string[] } {
  const ce = new ComputeEngine();
  const { value, diagnostics } = executeEpsil(ce, PRELUDE + source);
  return {
    value: value?.toString() ?? '',
    diagnostics: diagnostics.map((d) => String(d.message[1])),
  };
}

describe('CE-1965: a function argument of a member call', () => {
  test.each([
    'U("a", 1).eased((t) => t + 1)',
    'U("a", 1).eased(cos)',
    'eased(U("a", 1), (t) => t + 1)',
    'eased(U("a", 1), cos)',
    'U("a", 1).eased((t: real) => t + 1)',
    'plain(U("a", 1), (t) => t + 1)',
    'plain(U("a", 1), cos)',
  ])('%s is admitted', (source) => {
    expect(run(source)).toEqual({ value: 'U("a", 2)', diagnostics: [] });
  });

  test('the check at dispatch admits a function passed through a parameter', () => {
    expect(run('viaParameter((t) => t + 1)')).toEqual({
      value: 'U("a", 2)',
      diagnostics: [],
    });
    expect(run('viaParameter(cos)')).toEqual({
      value: 'U("a", 2)',
      diagnostics: [],
    });
  });

  test('a function with an incompatible result is refused', () => {
    expect(run('U("a", 1).eased((t) => "x")').diagnostics).toEqual([
      'expected `(real) -> real`, got `(t: unknown) -> string` at `Function(do {"x"}, t)`',
    ]);
  });

  test('a function with too many parameters gets the arity error of a function call', () => {
    expect(run('U("a", 1).eased((t, u) => t)').diagnostics).toEqual([
      'eased calls its callback with 1 argument (per the declared parameter list); `(t, u) => t` declares 2 parameters',
    ]);
  });

  test('a value that is not a function is refused', () => {
    expect(run('U("a", 1).eased(3)').diagnostics).toEqual([
      'expected `(real) -> real`, got `3` at `3`',
    ]);
  });
});

import { ComputeEngine } from '../../../src/compute-engine';
function engineWithG(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.assign('G', ce.parse('\\sin(x)'));
  return ce;
}

describe('A formula that reads a symbol that holds a formula', () => {
  test.each([
    ['ND', ['Multiply', 2, 'G'], 1],
    ['Limit', ['Add', 'G', 1], 0],
    ['NIntegrate', ['Multiply', 2, 'G'], 0, 1],
    ['D', ['Power', ['Evaluate', 'G'], 2]],
    ['Series', ['Power', 'G', 2]],
    ['Integrate', ['Multiply', 2, 'G']],
  ])('%s requires a function even for a stored formula', (...args) => {
    expect(engineWithG().box(args as never).evaluate().toString()).toContain(
      'incompatible-type'
    );
  });

  test('a formula that reads a name that holds a formula', () => {
    const ce = engineWithG();
    ce.assign('H', ce.parse('G + x'));
    for (const latex of ['H\\,dx', '\\operatorname{Evaluate}(H)\\,dx'])
      expect(ce.parse(`\\int_0^1 ${latex}`).evaluate().toString()).toBe(
        '3/2 - cos(1)'
      );
  });

  test('a literal with a written parameter and a limit that names none', () => {
    // The parameter `x` is the name of the function. The formula of `G` has the `x`
    // of the program, which is a constant of the function.
    const ce = engineWithG();
    const integral = ce.expr([
      'Integrate',
      ['Function', ['Add', ['Evaluate', 'G'], 'a'], 'x'],
      ['Limits', 'Nothing', 0, 1],
    ]);
    expect(integral.evaluate().toString()).toBe('a + sin(x)');
  });
});

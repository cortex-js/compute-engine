import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';
import type { MathJsonExpression } from '../../src/math-json/types';

//
// CE-4025, CE-4027: a call typed `collection` in a list literal can give
// several values, and the literal then has one element for each of them. The
// type of the literal took the call as one element of type `collection`: a
// read past the written elements was typed `missing`, and the parameter of a
// callback over a `zip` of the literal refused the elements.
//

function printed(source: string): string[] {
  const ce = new ComputeEngine();
  const lines: string[] = [];
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  executeEpsil(
    ce,
    `let u = x^2 + sin(z) + 3\nfunction ops(e) { tail(e) }\n${source}`
  );
  return lines;
}

describe('CE-4027: A CALLBACK OVER A ZIP OF THE LITERAL', () => {
  test('map and filter', () => {
    expect(
      printed(`print(map(w => first(w), zip([ops(u)], [1, 2])))
print(filter(zip([ops(u)], [1, 2, 3]), w => w[2] > 1))`)
    ).toEqual(['[x^2,sin(z)]', '[(sin(z), 2),(3, 3)]']);
  });

  test('a view over the literal', () => {
    expect(
      printed('print(map(w => first(w) * 2, zip(reverse([ops(u)]), [1, 2])))')
    ).toEqual(['[6,2sin(z)]']);
  });

  test('a list of tuples that hold the call', () => {
    expect(
      printed(`print(map(w => w[1] + 1, [(ops(u), 1)]))
print(filter([(ops(u), 1)], w => w[3] > 1))
let l = [(ops(u), 1)]
print(map(w => w[1] + 1, l))`)
    ).toEqual(['[x^2 + 1]', '[(x^2, sin(z), 3, 1)]', '[x^2 + 1]']);
  });
});

describe('CE-4025: THE TYPE OF AN ELEMENT OF THE LITERAL', () => {
  const ce = new ComputeEngine();
  ce.assign('u', ce.expr(['f', 4, 2, 7]));
  ce.assign('g', ce.expr(['Function', ['Tail', 'e'], 'e']));

  const G: MathJsonExpression = ['g', 'u'];
  const check = (e: MathJsonExpression): [string, string] => {
    const x = ce.expr(e);
    return [x.type.toString(), x.evaluate().toString()];
  };

  test('the literal has an open element type', () => {
    expect(check(['List', 1, G])).toEqual(['list<unknown>', '[1,4,2,7]']);
    expect(check(['List', ['List', G]])).toEqual([
      'list<list<unknown>>',
      '[[4,2,7]]',
    ]);
    expect(check(['Set', G])).toEqual(['set<unknown>', 'Set(2, 4, 7)']);
  });

  test('a read of the list', () => {
    expect(check(['At', ['List', G], 2])).toEqual(['unknown', '2']);
    expect(check(['Third', ['List', G]])).toEqual(['unknown', '7']);
  });

  test('a tuple literal has no fixed number of components', () => {
    const t: MathJsonExpression = ['Tuple', 1, G, 5];
    expect(check(t)).toEqual(['tuple', '(1, 4, 2, 7, 5)']);
    expect(check(['At', t, 3])).toEqual(['any', '2']);
    expect(check(['At', t, 4])).toEqual(['any', '7']);
    expect(check(['Second', ['Tuple', G]])).toEqual(['any', '2']);
    // A read through another literal, and an index that is not a literal.
    expect(check(['At', ['List', t], 1, 4])).toEqual(['any', '7']);
    ce.assign('k', 3);
    expect(check(['At', t, 'k'])).toEqual(['any', '2']);
  });

  test('the coordinate of a point that holds such a call', () => {
    const ce = new ComputeEngine();
    ce.declare('m', {
      signature: '(number) -> collection',
      evaluate: ([n]) => ce.expr(['List', n, 9]),
    });
    const p: MathJsonExpression = ['Tuple', ['m', 3], 5];
    const cases: [MathJsonExpression, string][] = [
      [p, '[3,9]'],
      [['List', p, ['Tuple', 1, 2]], '[[3,9],1]'],
      // A list that starts with a number is one flat point.
      [['List', 5, p], '5'],
      [['Set', p], '[[3,9]]'],
      [['Reverse', ['List', p]], '[[3,9]]'],
      [['List', ['List', p]], '[[[3,9]]]'],
      [['If', 'True', p, ['Tuple', 1, 2]], '[3,9]'],
    ];
    for (const [arg, value] of cases) {
      const x = ce.expr(['PointX', arg]);
      expect([x.type.toString(), x.evaluate().toString()]).toEqual([
        'unknown',
        value,
      ]);
    }
    expect(ce.expr(['PointX', ['Tuple', 1, 2]]).type.toString()).toBe(
      'integer'
    );
  });

  test('a default and a dictionary value can give several values', () => {
    expect(check(['At', ['List', ['First', ['List'], G]], 2])).toEqual([
      'unknown',
      '2',
    ]);
    expect(
      check([
        'At',
        ['List', ['At', ['Dictionary', ['Tuple', "'a'", G]], "'a'"]],
        2,
      ])
    ).toEqual(['unknown', '2']);
  });

  test('an element read is one element of its own type', () => {
    const ce = new ComputeEngine();
    ce.declare('rows', 'list<collection<any>>');
    expect(ce.expr(['List', ['At', 'rows', 1]]).type.toString()).toBe(
      'list<collection<any>>'
    );
  });

  test('a literal with no such call keeps its types', () => {
    expect(check(['At', ['List', 7, 8], 5])).toEqual(['nan', 'NaN']);
    expect(check(['At', ['Tuple', 7, 8], 2])).toEqual(['integer', '8']);
  });
});

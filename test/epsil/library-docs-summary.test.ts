import { summary } from '../../scripts/library-docs-shared';

function entry(description: string) {
  return { id: 'F', kind: 'function' as const, description: [description] };
}

function backticks(text: string): number {
  return (text.match(/`/g) ?? []).length;
}

describe('summary() of a library description', () => {
  test('a short first sentence is kept whole', () => {
    expect(summary(entry('Add `a` and `b`. Then more.'))).toBe(
      'Add `a` and `b`.'
    );
  });

  test('a long sentence is cut at a space before 240 characters', () => {
    const text = `${'word '.repeat(60)}end.`;
    const result = summary(entry(text));
    expect(result.endsWith('word…')).toBe(true);
    expect(result.length).toBeLessThanOrEqual(241);
  });

  test('a cut inside a code span moves to before that span', () => {
    // The span `(x - 1)(x + 1)` holds spaces, and the cut at the last space
    // before character 240 falls inside it.
    const prefix = `${'word '.repeat(45)}power: `;
    const text = `${prefix}\`(x - 1)(x + 1) and (x - 2)(x + 2) and more\` tail.`;
    const result = summary(entry(text));
    expect(backticks(result) % 2).toBe(0);
    expect(result).toBe(`${prefix.trimEnd()}…`);
  });

  test('a cut after a closed code span keeps that span', () => {
    const prefix = `${'word '.repeat(40)}\`a + b\` and `;
    const text = `${prefix}${'more '.repeat(20)}end.`;
    const result = summary(entry(text));
    expect(result.startsWith(prefix)).toBe(true);
    expect(backticks(result)).toBe(2);
  });
});

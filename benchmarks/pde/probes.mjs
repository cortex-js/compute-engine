// Diagnostic edits to the two printed fixtures only. Keep the public wrapper,
// tick loops and output contract. These are timing controls, not IR rules.
function edit(text, pattern, count, replacement) {
  if ([...text.matchAll(pattern)].length !== count)
    throw Error('Unexpected emission for ' + pattern);
  return text.replace(pattern, replacement);
}

export function probe(kind, make, text) {
  const heat = text.includes('_thetaMethod =');
  if (['reuse', 'clear', 'combined'].includes(kind)) {
    make = make.map(original => {
      let scratch;
      return (x, n) => {
        if (scratch?._count !== n) scratch = original(x, n);
        else if (kind === 'clear') scratch._cells.fill(0);
        return scratch;
      };
    });
  }
  if (kind === 'checks' || kind === 'combined') {
    text = edit(text, /_at\((v\d+), (\w+)\)/g, 2, '$1[$2 - 1]');
    text = edit(text, /\[(\w+) > 0 \? \1 - 1 : v\d+\._cells.length \+ \1\]/g, 13, '[$1 - 1]');
    if (heat) text = edit(text, /_agree\(\w+, \w+\)/g, 2, '0');
  }
  if (kind === 'locals' || kind === 'combined') {
    // Optimistic control for the remaining host-visible fallback.
    text = edit(text, /\(v\d+_prev_boxed \? \(\+v\d+\._cells\[[^\]]+\]\) : \(\+(v\d+_prev)\)\)/g,
      3, '$1');
  }
  if (kind === 'direct' || kind === 'combined') {
    // Standalone Thomas must return an ordinary array. Inside heat, x can
    // stay typed because the RHS is complete before the next solve starts.
    if (!heat) make[2] = (_, n) => ({ _cells: new Array(n), _count: n, _version: 0 });
    text = edit(text, /const v\d+ = (v\d+)\._count;\n[^]*?return v\d+;/g, 1,
      'return $1._cells;');
  }
  return [make, text];
}

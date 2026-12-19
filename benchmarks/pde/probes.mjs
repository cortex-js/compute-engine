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
    const arrays = [...text.matchAll(/const (v\d+) = _SYS.arrays.make/g)];
    for (const [, a] of arrays) {
      const carried = 'prev_' + a;
      text = text.replace('const ' + a + ' = ', 'let ' + carried + ';\n  const ' + a + ' = ');
      text = edit(text, new RegExp(a + '\\._cells\\[[^\\]]+\\] = ', 'g'), 2,
        match => match + carried + ' = ');
      // First read in each recurrence is the previous iteration's store.
      const read = new RegExp('\\(\\+' + a + '\\._cells\\[[^\\]]+\\]\\)');
      if (!read.test(text)) throw Error('Missing recurrence read');
      text = text.replace(read, carried);
    }
  }
  if (heat && (kind === 'fuse' || kind === 'combined')) {
    text = edit(text, /const v67 = u2_withBoundary[^]*?const v109 = .*;/g, 1,
      'const v109 = v201;');
    text = edit(text, /v83\[v123\]/g, 1, '(v123+1 < v201 ? v202[v123+1] : 0)');
    text = edit(text, /v98\[v123\]/g, 1, '(v123 ? v202[v123-1] : 0)');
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

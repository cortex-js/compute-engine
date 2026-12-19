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
      return (x, n, output) => {
        if (output) return original(x, n, output);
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
  return [make, text];
}

// Isolate output storage while keeping the production allocation path.
// The ticks control is for unbudgeted calls only.
export function copyProbe(kind, text) {
  const fill = /(_SYS\.arrays\.make\[\d+\]\(0, v\d+), true\)/g;
  const fast = /  if \(!\('_store' in (v\d+)\)\) return \1\._cells;\n/g;
  if (kind !== 'plainCopy') text = edit(text, fill, 1, '$1)');
  if (kind === 'typed') {
    // Only the heat fixture consumes the list internally with indexed reads.
    if (!text.includes('_thetaMethod =')) throw Error('Cannot expose a typed array');
    return text;
  }
  text = edit(text, fast, 1, '');
  if (kind === 'copy' || kind === 'plainCopy') return text;
  return edit(text, /const v\d+ = (v\d+)\._count;\n[^]*?return v\d+;/g, 1,
    (copy, array) => {
      if (kind === 'ticks')
        return edit(copy, /_SYS\.tick\([^)]+\), /g, 1, '');
      const k = copy.match(/for \(let (v\d+)_b/)[1];
      return edit(copy, /\(\+v\d+\._cells\[[^\]]+\]\)/g, 1,
        '(+' + array + '._cells[' + k + '])');
    });
}

import { readFileSync } from 'node:fs';

const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
function median(xs) {
  const sorted = [...xs].sort((a,b) => a-b);
  const mid = sorted.length / 2;
  return (sorted[mid-1]+sorted[mid])/2;
}
const ratio = (a,b) => (median(a)/median(b)).toFixed(2);
console.log(report.cpu, report.node, report.v8, report.load);
function show(key, {times,batches,info,changed}) {
  console.log(key, changed, 'changed');
  for (const [name,t] of Object.entries(times)) {
    const data = info?.[name];
    console.log(name, 'steady ms', median(t.steady).toFixed(4),
      'total ms', median(t.total).toFixed(4), 'speedup', ratio(times.base.total,t.total),
      'prep us', t.prep.length ? median(t.prep).toFixed(4) : '-',
      'compile ms', data?.compileMs.length ? median(data.compileMs).toFixed(4) : '-',
      'sample/setup/table bytes', data?.sample, data?.setup, data?.bytes);
  }
  console.log('samples/speedup',Object.entries(batches).map(([n,p]) =>
    n + '/' + ratio(p.base,p.prepared)).join(' '));
}
for (const [key,result] of Object.entries(report.results)) show(key,result);
const voronoi = Object.values(report.results)[0].info;
const info = Object.fromEntries(Object.entries(voronoi).map(([k,v]) => [k,{...v,compileMs:[]}]));
show('JSC Voronoi',{...report.jsc,info});

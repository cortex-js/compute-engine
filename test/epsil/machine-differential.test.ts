import {
  ComputeEngine,
  isCharacter,
  isFunction,
  isNumber,
  isString,
  isSymbol,
  type Expression,
} from '../../src/compute-engine.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

// Only project values for which the machine representation is known.
// Preserve tuple identity even though Jest ignores non-enumerable markers.
function reference(x: Expression): unknown {
  if (isFunction(x) && (x.operator === 'List' || x.operator === 'Tuple'))
    return [x.operator, ...x.ops.map(reference)];
  if (isString(x) || isCharacter(x)) return x.string;
  if (isSymbol(x)) {
    if (x.symbol === 'True' || x.symbol === 'False') return x.symbol === 'True';
    if (x.symbol === 'Nothing') return null;
  }
  if (isNumber(x) && x.im === 0) return x.re;
  throw Error('Unsupported reference value ' + x.toString());
}

function machine(x: unknown): unknown {
  if (!Array.isArray(x)) return x;
  const shape = '_tuple' in x ? 'Tuple' : '_array' in x ? 'Array' : 'List';
  return [shape, ...x.map(machine)];
}

function interpret(source: string): { expected: unknown; lines: string[] } {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const lines: string[] = [];
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  const result = executeEpsil(ce, source, { mode: 'interpret' });
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return { expected: reference(result.value!), lines };
}

function compare(source: string) {
  const { expected, lines } = interpret(source);
  const compiled = compileEpsil(source, { structured: true });
  if (compiled.kind !== 'compiled') throw Error(compiled.message);
  const actual: string[] = [];
  const entry = compiled.program.link({ log: (line) => actual.push(line) });
  for (let i = 0; i < 2; i++) {
    actual.length = 0;
    expect(machine(entry.run())).toStrictEqual(expected);
    expect(actual).toEqual(lines);
  }
}

describe('Structured execution against the interpreter', () => {
  // Compare only final quotients with exact intermediates. Rounding before
  // a branch is observable and has separate binary64 expectations.
  test.each([
    'print("before")\nlet n=0\nfunction tick() scope {n+=1\nn}\nhold ignore(x)=42\nignore(tick())\nn',
    ...['<', '<=', '>', '>='].map((op) => '1 ' + op + ' 2 ' + op + ' 1'),
    '1 != 2 != 2',
    'function classify(x){if x is string {1} else {2}}\n[classify("a"),classify("ab"[1])]',
    'function classify(x){if x is string {print("string")} else {print("character")}}\nclassify("a")\nclassify("ab"[1])\n42',
    'let c="👩‍🔬x"[1]\n[c is character,c is string,c=="👩‍🔬", "x" is character]',
    'let cs=characters("aβ")\nprint(cs)\n[cs[1] is string,cs[2] is character,stringJoin(cs)]',
    '[first("abc") is string,last("abc") is character, listFrom("abc")[1] is character,graphemeClusters("abc")[2] is character]',
    '[x is string for x in "abc"]',
    '[{x:1} is record,numberFrom("bad") is record,1 m is record,i is number]',
    'type Box=object{n:integer}\nlet a=Box(n:1)\n[a is record,a is Box,a==a,a==Box(n:1)]',
    'let a=arrayFrom([1,2],"integer")\nlet b=arrayFrom([1,2],"integer")\n[a==b,[a]==[b],a==a,length(unique([a,b,a]))]',
    'print((1,2))\n42',
    '[first([],7),last([],9),first([2],7),last([1,3],9)]',
    'let n=0\nfunction tick() scope {n+=1\nn}\nlet a=first([2],tick())\n[n,a]',
    'map(floor,[1.5,2.5])',
    'protocol Code {function code(self: Self) -> integer}\ntype string is Code {function code(self) -> integer {1}}\ntype character is Code {function code(self) -> integer {2}}\n[code("a"),code("ab"[1])]',
    'let xs=["a","a"[1]]\n[xs[1] is string,xs[2] is character,length(unique(xs))]',
    'let a=arrayFrom([1,2],"integer")\nmatch a { [x,y]=>1\n_=>0 }',
    'let n=0\nfunction tick(x) scope {n=n*10+x\nx}\nlet z=(tick(2)+tick(1))*tick(3)\n[n,z]',
    'print([true,nothing],(1,false),["a","b"],{a:1},missing)\n42',
    'let xs=[1,2]\nprint("xs = {xs}")\n"x{xs}y"',
    'print(1.5,[2.5,3])\nlet t=(1,2)\nprint(t)\nt',
    'type Box=object{n:integer}\nlet b=Box(n:1)\n[b==b,b==Box(n:1)]',
    'let a=arrayFrom([1,2],"integer")\n[a==a,a==arrayFrom([1,2],"integer")]',
    'match set(1,2) { [x,y]=>x+y\n_=>0 }',
    'let c={op:x=>2*x}\nc.op(3)',
    'function f(x: broadcastable<real>){1/(1+exp(-x))}\nf([0,0])',
    'populationVariance([1,3,5,7])',
    'simplify(log2([1,2,4,8]))',
    'argMax([2,9,9,1])',
    'zeros(4)',
    'let z=1e-18*i\nprint(z)\n[z==0,abs(z)]',
    'let i=4\ni+2',
    'quantityMagnitude((8000 Hz / 20) |> kHz)',
    '[sinc(0),besselI(0,0)]',
    'let m=[[1,i],[-i,1]]\n[shape(m),trace(m),conjugateTranspose(m)==m,re(matrixMultiply(m,m))]',
    'let m=[[i,2],[1,3i]]\n[trace(m)==4i,transpose(m)[1][2]==1,matrixMultiply(m,[1,i])==[3i,-2]]',
    'let m=[[2,i],[-i,2]]\nsort(eigenvalues(m))',
    'let m=[[1,2],[1,3]]\n[det(m),determinant(m),inverse(m)]',
    'protocol P {function score(self: Self) -> integer}\ntype item=one(x: integer) | two(x: integer)\ntype item is P {function score(self: Self) -> integer {match self {one(x)=>x\ntwo(x)=>2*x}}}\n[one(1).score(),two(3).score(),one(1) is item]',
    'quantityMagnitude(abs(-2 m))',
    'replaceAll(evaluate(D(evaluate(x^3+2*x),x)),Rule(x,2))',
    'curve(ps,t)=(1-t)*ps[1]+t*ps[2]\nlet cs=[(1,2),(4,3)]\nreplaceAll(evaluate(D(evaluate(curve(cs,x)[1]),x)),Rule(x,1))',
    'const ys=[a*b,a^2+b]\nconst j=jacobianMatrix(evaluate(ys),[a,b])\nfunction atPoint(e,p){replaceAll(evaluate(e),[Rule(a,p[1]),Rule(b,p[2])])}\n[atPoint(j,[3,4]),atPoint(ys,[2,3])]',
    'function step(f,y){let base=1\nbase=2\nlet h=3\ny-base-h*f(y)}\nstep(x=>x+1,2)',
    'const ys=[u^2,u*v]\nconst j=jacobianMatrix(evaluate(ys),[u,v])\nfunction same(x,y){if isTrue(x==y){true}else{print(x)\nfalse}}\n[same(j[1],[2*u,0]),replaceAll(evaluate(j),[Rule(u,3),Rule(v,4)])]',
    '[caseFold("Straße"),trimStart("..a.","."),trimEnd(" a  "),endsWith("abc","bc"),characterFrom("a") is character]',
    'let a=[1,1,2,3,3,4]\n[append(a,2),second(a),dedup(a),chunk(a,4),chunkBy(a,x=>x<3),takeWhile(a,x=>x<3),differences(a)]',
    '[slidingWindow("abcd",2),slidingWindow(1..6,3,2),flatMap(1..3,x=>[x,x]),maxBy([1,3,2],x=>-x)]',
    '[tabulate(i=>i+2,3),tabulate((i,j)=>i+j,2,3)]',
    'let a=[1,2,3,4]\n[median(a),quartiles(a),interquartileRange(a),skewness(a),kurtosis(a),histogram(a,[0,2,5])]',
    '[correlation([(1,2),(2,4),(3,6)]),correlation([1,2,3],[3,2,1])]',
    '[cycle([1,2]) |> drop(_,1) |> take(_,4) |> listFrom,cycle([2,3]) |> take(_,3) |> listFrom]',
    'let a=[{x:2},{x:1}]\n[(a |> (o=>o.x)),maxBy(a,_.x).x,length(keys(groupBy(a,_.x)))]',
    'let a=[1,2,3]\nlet d=a |> {low:min,high:max,mean}\n[d.low,d.high,d.mean]',
    '[[1,2,3] |> filter(x=>x>1),[3,2,1] |> by((a,b)=>a-b),["1","3"] |> numberFrom, any([1,2],isMissing)]',
    'let a=[{x:1},{x:2}]\n[a |> (o=>o.x>1) |> length, a |> (o=>o.x) |> sum]',
    '1..3 |> x => x+1',
    // CE-4293: the types of the value and of the stage select the call.
    'function f(x){7}\n[[1,2] |> f,1..3 |> f,[] |> f,[1,2] |> f(_),3 |> f,(1,2) |> f,"ab" |> f]',
    'function f(x: integer){7}\nfunction g(x: list<number>){8}\n[[1,2] |> f,[1,2] |> g,[[1,2],[3]] |> g]',
    'function f(x){7}\n[1,2] |> f |> f',
    'function f(x){7}\nsort([2,1] |> f) |> f',
    'function f(x){7}\n[1,2] |> map(y => [y,y] |> f, _)',
    'function f(x){x>1}\n[[1,2,3] |> f,[1,2,3] |> _ > 1,[1,2,3] |> x => 7]',
    'let f=x=>7\n[1,2] |> f',
    'function g(){[1,2] |> f}\nlet f=x=>7\ng()',
    // Only the value tells whether it is a list.
    'function f(x){7}\nfunction g(v){v |> f}\n[g([1,2]),g(3),g((1,2)),g("ab")]',
    'function g(v){v |> _ / 2}\n[g(4),g([2,4])]',
    // A chain reads the value of the inner pipe, not its static type.
    'function f(x){7}\nfunction g(v){v |> f |> f}\n[g([1,2]),g(3)]',
    'function g(v){v |> sqrt |> x => [x]}\ng([1,4])',
    'function f(x){7}\nfunction g(v: any){v |> f |> f}\ng([1,2])',
    'function f(x){7}\nfunction g(v: number | list<number>){v |> f |> f}\ng([1,2])',
    'function f(x){7}\nlet xs: any=[1,2]\nxs |> f |> f',
    'type alias tree = list<tree>\nfunction f(x){7}\nfunction g(v: tree){v |> f |> f}\ng([[],[]])',
    'function f(x,y){x-y}\n10 |> f(3) |> f(1)',
    'function g(v){v |> x => x>1}\n[g(4),g(0),g([4,0]),g([[4,0],[1,2]])]',
    'function g(x){function f(y){7}\nx |> f}\n[g([1,2]),g(3)]',
    'match [1,2] { [a,b] => [a,b] |> x => 7\n_ => 0 }',
    'protocol Show {function show(self: Self) -> any}\nfunction f(x){7}\ntype P=object{v:list<number>}\ntype P is Show {function show(self){self.v |> f}}\nshow(P(v:[1,2]))',
    // The piped value is the missing argument, and is evaluated in its place.
    'function f(x,y){x-y}\nlet n=0\nfunction tick(k) scope {n=10*n+k\nk}\nlet r=tick(1) |> f(tick(2))\n[r,n]',
    'function f(x: list<number>,y: integer){x[1]-y}\n[5,6] |> f(3)',
    'function f(x: string,y: integer){[x,y]}\n["a" |> f(3),3 |> f("a")]',
    'function f(x,y){x-y}\nmatch [1,2] { [a,b] => a |> f(10)\n_ => 0 }',
    'correlation([(1,2),(2,4),(3,6)]) ~> N',
    'protocol P { readonly v: real }\nprotocol Q extends P { readonly depth: integer }\ntype real is Q { get v(self) -> real { self }\nget depth(self) -> integer { 0 } }\ntype Pair<T> = tuple<a:T,b:T>\ntype Pair<T> is Q where T is Q { get v(self: Pair<T>) -> real {self.a.v}\nget depth(self: Pair<T>) -> integer {1+self.a.depth} }\nlet x=Pair(Pair(1,2),Pair(3,4))\n[x is P,x is Q,Pair("a","b") is Q,x.v,x.depth]',
    'protocol Show { function show(self: Self) -> string }\ntype real is Show { function show(self) -> string {"{self}"} }\ntype list<T> is Show where T is Show { function show(self: Self) -> string {stringJoin(map(show,self),",")} }\nshow([[1,2],[3,4]])',
    'type Pair<T> = tuple<a:T,b:T>\nfunction Add(x:number,y:number)->number {std::Add(x,y)}\nfunction Add(x:Pair<any>,y:real) { Pair(x.a+y,x.b+y) }\nAdd(Pair(2,4),3).b',
    'function Sin(x:number)->number{std::Cos(x)}\nsin(0)',
    'nd(x=>x^2,3)',
    'nd(x=>[x,x*x],2)',
    // The declared result does not say whether the value is a point (CE-4113).
    'function f(t: number) -> number | tuple<number, number> {(t,t*t)}\n(nd(f,2),f(2))',
    'function f(t: number) -> any {[t,t*t]}\n(nd(f,2),f(2))',
    'function f(t: number) -> any {if t>0 {(t,t*t)} else {[t,t*t]}}\n(nd(f,0.05),nd(f,-0.05))',
    // The derivative of a value of a declared type is a plain tuple (CE-4333).
    'type P=tuple<x: number,y: number>\nfunction f(t: number) -> P {P(t,t*t)}\nnd(f,2)',
    'type P=tuple<x: number,y: number>\nfunction f(t: number) -> any {P(t,t*t)}\nnd(f,2)',
    'type P=tuple<x: number,y: number>\nlet n=0\nfunction f(t: number) scope -> P {n=n+1\nP(t,t*t)}\nlet y=nd(f,2)\n(n,y)',
    'let n=0\nfunction f(x) scope {n=n+1\nx*x}\nlet y=nd(f,2)\n[n,y]',
    'tanh(0.5)',
    'real(conjugate([1+2i,3-4i]))',
    'print([1+3i,2i])\n[abs(3+4i),real((2+3i)*(1-i)),real(exp(0i))]',
    'real([(2+4i)/2,-(1+i),sum([i,-i])])',
    ...['+', '-', '*', '/'].map(
      (op) => 'let xs = [-4, 0, 7]\n[x ' + op + ' 3 for x in xs]'
    ),
    ...['1', '-1', '[3,1]', '1..2'].map((index) => '[3,5,7][' + index + ']'),
    'type alias Distance = real\nfunction twice(n: Distance) -> Distance {2*n}\ntwice(4)',
    'let t=3\nif true { let t=t*2\n let f=x=>x+t\n f(1) } else {0}',
    'match [1,2,3] { [...before,x] => [before] }',
    '[mean([1,3]),mean(2,4),mean([])]',
    '[binCounts([-1,0,1,2,4],[0,1,2]),binCounts([1,2,2,3],3)]',
    'partition([1,2,3,4,5],2)',
    'partition([1,2,3,4],3,1)',
    'partition("👩‍🚀ab",2)',
    'graphemeClusters("Zoe\u0308👩‍🚀")',
    'let xs=[1,2]\nxs |> [..._,3]',
    'let xs=[2,3,4]\n[scan(xs,(a,b)=>a+b),scan(xs,(a,b)=>a+b,1)]',
    'rotateLeft([1,2,3],-1)',
    'dropWhile([0,0,1,0],x=>x==0)',
    'function step(x){x+1}\niterate(step,5) |> take(_,3)',
    'iterate((i,x)=>i+x,1) |> take(_,4)',
    'const a=arrayFrom([1,2],"integer")\nlet b=arrayFrom([3],"integer")\nlet c=a\na[1]=7\nswap(a,b)\n[listFrom(c),listFrom(b)]',
    'function f() -> integer {3}\nf()',
    'function bad(x){if x {RuntimeError(ErrorCode("bad","detail"))} else {1}}\n[bad(true) is error,bad(false) is error]',
    '3 not in [1,2]',
    '[bitCount(15),bitLength(8),bitShiftLeft(3,5),bitShiftRight(16,2),bitGet(12,2)]',
    '[bitXor(4294967295,1,2),bitAnd(12,5),bitOr(12,5)]',
    'bitXor([2,3],[1,2])',
    'let x=4294967295\nlet m=2^32\n[(x*x)%m,(x*x+1)%m,bitRotateLeft(x*x,1,32),bitRotateRight(x*x,1,32)]',
    '[nthPrime(1..3),modularInverse(7,11)]',
    '[digitsFrom("ff",16),fromDigits([10,1],16)]',
    'let s="あ😊"\n[utf8(s),unicodeScalars(s),stringFrom(utf8(s),"utf-8")]',
    'let a=[[1,1],[1,-1]]\n[matrixRank(a),matrixRank(a,{modulus:2}),kernel(a,{modulus:2}),rowReduce(a,{modulus:2})]',
    'zeroMatrix(2,3)',
    'let a=[[1,2],[3,4]]\nlet b=[1,2]\n[matrixMultiply(a,b),matrixMultiply(b,a),matrixMultiply(a,a),transpose(a)]',
    '[dot([1,2],[3,4]),norm([3,4]),cross([1,2,3],[2,4,5])]',
    'linearSolve([[2,0],[0,4]],[4,12])',
    'arsinh(0)',
    'function magnitude(x,u){quantityMagnitude(unitConvert(x,evaluate(u)))}\nmagnitude(sqrt((3 km)^2),"m")',
    'quantityMagnitude(unitConvert(2 s * standardGravity,"m/s"))',
    'bitRotateRight([4,8],1,8)',
    'keys(deleteAt({a:1,b:2},"a"))',
    'protocol Readable {function readValue(self: Self) -> integer}\ntype Boxed = record{n: integer} is Readable {function readValue(self: Boxed) -> integer {self.n}}\nfunction Boxed(n: integer) {{n:n+1}}\n[Boxed(1).readValue(),readValue(Boxed({n:4}))]',
    'let xs=[-2,0,1/2,sqrt(2),pi]\nisTrue([x ∈ rationalNumbers for x in xs]==[true,true,true,false,false])',
    'let aa=set(2,1,1)\nlet bb=setFrom([2,3])\n[union(aa,bb)==set(3,2,1),intersection(aa,bb)==set(2),setMinus(aa,bb)==set(1),complement(bb,aa)==set(3),symmetricDifference(aa,bb)==set(1,3),subset(aa,aa),subsetEqual(aa,aa),emptySet ∈ powerSet(aa),emptySet ∈ setFrom(listFrom(powerSet(aa)))]',
    'let s=set(1,2,3)\n[count(cartesianProduct(s,s)),count(powerSet(s)),count(setFrom([set(1,2),set(2,1)]))]',
    '[sum([p[1] for p in permutations(3)]),sum([c[2] for c in combinations([1,2,3],2)]),bellNumber(4),subfactorial(5),choose(5,2),kroneckerDelta(3,4)]',
    'function pred(xs){forAll(x in xs, exists(y in xs, y==x))}\n[pred([2,3]),notForAll(x in 1..3,x<2),notExists(x in 1..3,x==4),existsUnique(x in 1..3,x==2)]',
    '[boole([true,false]),boole(implies(true,false)),boole(equivalent(true,true)),boole(xor(false,true)),boole(nand(true,true)),boole(nor(false,false))]',
    'truthTable(implies(symbol("x",1),symbol("y")))',
    '[isSatisfiable(p and not p),isTautology(q or not q),isTrue(p),isTautology(equivalent(xor(p,q),nand(p,q) and (p or q)))]',
    'let x1=toCNF((p and q) or r)\nlet x2=toDNF((p or q) and r)\n[length([tail(x1)]),length([tail(x2)]),boole(isTautology(equivalent(x1,(p and q) or r)))]',
    'let z=xor(p,q)\n[length(primeImplicants(z)),length(primeImplicates(z)),boole(isTautology(equivalent(z,minimalDNF(z)))),boole(isTautology(equivalent(z,minimalCNF(z))))]',
    'let xs=[-2,0,1/2,sqrt(2)]\n[x ∈ rationalNumbers for x in xs]',
    '[1 ∈ integers,0 ∈ positiveIntegers,0 ∈ nonNegativeIntegers,pi ∈ realNumbers,7 ∈ primes]',
    'let n=0\nfunction tick(x) scope {n+=1\nx}\nlet v=false and tick(true)\n[n,isTautology(p or not p),v]',
    'protocol Sized {function size(self: Self) -> integer}\ntype Bag = object{n: integer} is Sized {function size(self: Bag) -> integer {self.n}}\nlet a=Bag(n:2)\na.n=4\n[size(a),a.size()]',
    'protocol Code {function code(self: Self) -> integer}\ntype string is Code {function code(self) -> integer {length(self)}}\ntype number is Code {function code(self) -> integer {floor(self)}}\n[code("abc"),code(5)]',
    'type tree<T> = leaf | branch(x: T, next: tree<T>)\nmatch branch(3,leaf()) { branch(n,_)=>n\n _=>0 }',
    'function f(x){0<=x+1<=3}\n[f(-2),f(2),f(3)]',
    'let a=[[1,2],[3,4]]\na*[1,2]',
    'identityMatrix(2)',
    'ordering([4,2,3],reverse(by(_)))',
    'sort(eigenvalues([[1,0],[0,3]]))',
    'function poly(x: real) { x*x+3*x-1 }\n[poly(2),poly(-4)]',
    'function add(x: real) { y => x*x+2*x+y }\nlet f=add(3)\nf(2)',
    'function total(x: real) { let t=0\nfor i in 1..10 {t+=x*i+1}\nt }\n[total(2),total(-3)]',
    'function f(x: real) {let y=x+2\ny=y*2\ny-1}\nf(3)',
    'function f(x: real) {let y=x\nwhile y>0 and y<10 {y=y-2}\ny}\n[f(5),f(0),f(12)]',
    'function f(x: real) {let y=0\nfor i in 1..3 {y+=x*i\nprint(y)}\ny}\nf(3)',
    'let n=0\nfunction f(x: real) scope {n+=x*x+1\nn}\n[f(2),f(3)]',
    'function f(x: real) { floor(abs(x)+1)+ceil(x/2) }\nf(-3)',
    '[product([2,3,4]),log(100),log(8,2)]',
    'function make(x) { y => x+y }\nlet a=make(2)\nlet b=make(7)\n[a(3),b(3)]',
    'function f(x) { x+1 }\nmap(f,[1,2])',
    'let xs=[1,2]\nlet ys=xs\nxs[1]=4\n[ys,xs]',
    'let n=0\nfor x in [3,2,1] { n+=x\nprint(n) }\nn',
    'match (1,2) { (x,y) => (y,x) }',
    'withRandomSeed(7, randomChoice([1,2,3],4))',
    'characters("abc") == characters("abc")',
    'stringJoin(["one","two"],"-")',
    '[1,2][8] ?? 5',
    'isError(NaN)',
    'isError([1][2])',
    'isError(numberFrom("bad"))',
    'function f(x) { let a=x\n a+=1 }\nf(3)',
    'let xs=[1,2]\nxs[1]+=3',
    'let x=2\nx=4',
    'function f() {let a=2}\nisMissing(f())',
    'function f(x) { if x {3} }\nf(false) ?? 7',
    'function f() {1}\nf()\nfunction g() {3}',
    '1\ntype alias Amount = real',
    'function f() {1}',
    '/// Increase by one\nfunction inc(x) {x+1}\ninc(2)',
    'function bad() {RuntimeError("bad")}\nisError(bad())',
    '[[1,2],[3,4]]*2',
    ...['<', '<=', '>', '>=', '==', '!='].flatMap((op) =>
      ['xs @ 2', '2 @ xs', 'xs @ [2,2,1]'].map(
        (s) => 'let xs=[1,2,3]\n' + s.replace('@', op)
      )
    ),
    '[[1,2],[3,4]] == 2',
    '[1 m,2 m] == 100 cm',
    '[1 m,2 m] != 1 m',
    '[1 m,2 m] < 2 m',
    'f(3)\nfunction f(x) { x+1 }',
    ...['+', '-', '*', '/', '<', '>', '<=', '>=', '==', '!='].map(
      (op) =>
        'let n=0\nfunction tick(x) scope { n=n*10+x\nx }\nlet ok=tick(3)' +
        op +
        'tick(2)\n[n,ok]'
    ),
    'if [1,2] == [1,2] {1} else {0}',
    'not [true,false]',
    'let a=[1,2]\nmatch (a,1) {(x,x)=>1\n_=>0}',
    'let n=0\nfunction tick(x) scope {n+=1\nx}\nlet b=false and tick(true)\n[n,b]',
  ])('%s', compare);
});

describe('Unsupported semantics decline before entry', () => {
  // Verify the interpreter's observable behavior independently, even when
  // the compiler must refuse to produce a callable artifact.
  test.each([
    ['print("before")\nround(17,5)', 15, ['before'], false],
    [
      'let n=0\nfunction tick(x) scope {n=n*10+x\nx}\nlet v=tick(3)-tick(1)+tick(2)\n[n,v]',
      ['List', 123, 4],
      [],
      false,
    ],
    [
      'function parse(s){numberFrom(s)}\nprint("before")\nparse("bad")\nprint("after")\n42',
      42,
      ['before', 'after'],
      true,
    ],
  ] as const)('observable reference for %s', (source, value, logs, error) => {
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.jit = 'off';
    const lines: string[] = [];
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const result = executeEpsil(ce, source, { mode: 'interpret' });
    expect(reference(result.value!)).toStrictEqual(value);
    expect(lines).toEqual(logs);
    const errors = result.diagnostics.filter((d) => d.severity === 'error');
    expect(errors).toHaveLength(error ? 1 : 0);
    if (error) expect(errors[0].message).toContain('invalid-number');
    expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
  });

  test.each([
    'function f(x: integer) {1}\nfunction f(x: string) {2}\nf(1)',
    'function f(x) {x}\nfunction f(x,y) {x+y}\nf(1)',
    'RuntimeError("bad")',
    'function parse(s){numberFrom(s)}\nparse("bad")\nprint("after")\n42',
    'function f(x: real){if x>0 {RuntimeError("bad")} else {2}}\nf(1)\n1',
    'function f(x){numberFrom(x)}\nfunction g(x){f(x)}\ng("bad")\n1',
    'let n=0\nfunction tick(x) scope {n=n*10+x\nx}\nlet v=tick(3)-tick(1)+tick(2)\n[n,v]',
    'round(17,5)',
    'floor(17,5)',
    'function run(f){f(17,5)}\nrun(floor)',
    'print(1)\nreplaceAll(evaluate(D(evaluate(x+y),x)),Rule(x,1))',
    'function f(x) scope console {print(x)\nx}\nreplaceAll(evaluate(D(evaluate(f(x)),x)),Rule(x,2))',
    'const ys=[u^2]\nreplaceAll(evaluate(ys),Rule(u,3))\nys',
    'const ys=[u^2]\nreplaceAll(evaluate(ys),Rule(u,3))\nprint(ys)',
    'cycle([1,2])',
    'type Pair<T> = tuple<a:T,b:T>\nfunction f(x:Pair<real>){1}\nfunction f(x:Pair<string>){2}\nf(Pair(1,2))',
    'protocol P { function p(self: Self) -> real }\ntype Box<T> = tuple<a:T,b:real>\ntype Box<T> is P where T is P { function p(self: Box<T>) -> real {1} }\n1',
    'protocol P { readonly v: real }\nprotocol Q extends P { readonly depth: integer }\ntype real is Q { get v(self) -> real { self }\nget depth(self) -> integer { 0 } }\ntype Pair<T> = tuple<a:T,b:T>\ntype Pair<T> is Q where T is Q { get v(self: Pair<T>) -> real {self.a.v}\nget depth(self: Pair<T>) -> integer {1+self.a.depth} }\nPair(1,"a") is Q',
    'protocol P { readonly v: real }\nprotocol Q extends P { readonly depth: integer }\ntype real is Q { get v(self) -> real { self }\nget depth(self) -> integer { 0 } }\ntype Pair<T> = tuple<a:T,b:T>\ntype Pair<T> is Q where T is Q { get v(self: Pair<T>) -> real {self.a.v}\nget depth(self: Pair<T>) -> integer {1+self.a.depth} }\nfunction testQ(x) { x is Q }\ntestQ(1)',
    'function classify(x){if x is rational {1} else {0}}\nclassify(1/2)',
    'nd(x=>(x,x*x),2)',
    'ceil(17,5)',
    'let f=round\nf(17,5)',
    'let xs=[17,5]\nround(...xs)',
    'let n=0\nfunction tick(x) scope {n=n*10+x\nx}\nlet v=tick(3)-tick(1)+1\n[n,v]',
    'function f(x: broadcastable<real>){1}\nf([0,1])',
    'argMax([1,2],x=>-x)',
    'let y=RuntimeError("bad")\nprint("after")',
    'function bad(){RuntimeError("oops")}\nlet x=bad()\n1',
    'let x=numberFrom("bad")\n3',
    'let xs=[1,2]\nxs=[3,4]\n[x ∈ rationalNumbers for x in xs]',
    'let z=isTautology(p or not p)\nunknownValue',
    'let n=0\nfunction tick(x) scope {n+=x\nx}\ntick(3)+tick(1)+tick(2)',
    'let n=0\nfunction tick(x) scope {n+=x\nx}\n(tick(3)+0)+tick(1)',
    'function bad() {RuntimeError("bad")}\nbad()\n1',
    '[[1,2],[3,4]]*[1,2]',
    '[[1,2],[3,4]]^2',
    'if [true,false] {1} else {2}',
    'let xs=[1,2]\nif xs<2 {1} else {0}',
    'function f(x: list<boolean>) {if x {1} else {2}}\nf([true,false])',
    'let flag=false and [true,false]\nflag',
    'let flags=[true,false]\ntrue or flags',
    'RuntimeError("bad")\nprint("after")',
  ])('%s', (source) => {
    const result = compileEpsil('print("before")\n' + source, {
      structured: true,
    });
    expect(result.kind).toBe('declined');
  });
});

describe('partition with a condition (CE-4511)', () => {
  const tick = 'let n = 0\nfunction t(k) scope { n = n + 1\nn }\n';
  const odd =
    'function p(x) { if x > 5 { RuntimeError("bad") } else { x > 3 } }\n';

  test('gives the elements that pass, then the others', () => {
    const source = 'print(partition([1, 5, 7], x => x > 3))\n42';
    const compiled = compileEpsil(source, { structured: true });
    if (compiled.kind !== 'compiled') throw Error(compiled.message);
    const lines: string[] = [];
    const entry = compiled.program.link({ log: (x) => lines.push(x) });
    expect(entry.run()).toBe(42);
    expect(lines).toEqual(['[[5,7],[1]]']);
    compare(source);
  });

  test.each([
    'partition([], x => x > 3)',
    '[partition("a1b2", c => c in ["1", "2"]), partition("", c => c == "a")]',
    'partition("ab", c => c is character)',
    'partition(1..10, isPrime)',
    'function big(x) { x > 3 }\nlet f = big\n[partition([1, 5], big), partition([1, 5], f)]',
    'function split(xs, p) { partition(xs, p) }\n[split([1, 5, 7], x => x > 3), split([1, 5, 7], 2)]',
    '[1, 5, 7] |> partition(_, x => x > 3)',
    // The step has no meaning with a condition.
    'partition([1, 5, 7], x => x > 3, 1)',
    // An element whose answer is absent does not pass.
    'print(partition([1, missing, 7], x => if x > 3 { true } else { missing }))\n1',
    odd + '[partition([1, 5], p), partition([1, 5, 7], p) is error]',
    // Every element of the two groups is printed, also of a long list.
    'print(partition(1..110, x => x > 3))\nprint(partition(listFrom(1..110), {f: x => x > 3}.f))\n1',
    tick + '[partition([1, 2, 3], x => t(x) > 2), n]',
    // A size is not a function that can change `n`.
    tick + 'const m = 1\n[map(t, [1, 2]), partition([1, 2, 3, 4], 2 * m)]',
    tick + 'let m = 1 + 1\n[map(t, [1, 2]), partition([1, 2, 3, 4], m)]',
    tick +
      'function split(xs, k: integer) { partition(xs, k) }\n[map(t, [1, 2]), split([1, 2, 3, 4], 1 + 1)]',
    tick +
      'function split(xs, k) { partition(xs, k) }\n[map(t, [1, 2]), split([1, 2, 3, 4], 1 + 1)]',
    // Every element of the source is computed when no error ends the call.
    tick + '[partition(map(t, [1, 2, 3]), x => x > 1), n]',
    tick + odd + '[partition(listFrom(map(t, [5, 5])), p), p(7) is error, n]',
  ])('matches the interpreter for %s', compare);

  test('a condition that is not a boolean stops the program', () => {
    const source = 'function p(x) { x }\npartition([1, 5], p)';
    const compiled = compileEpsil(source, { structured: true });
    if (compiled.kind !== 'compiled') throw Error(compiled.message);
    const entry = compiled.program.link();
    expect(() => entry.run()).toThrow('Expected a boolean');
  });

  // The interpreter computes the elements of a map when they are read.
  test.each([
    '[map(t, [1, 2]), partition([1, 2, 3], x => t(x) > 2)]',
    'function above(k) { x => t(x) > k }\n[map(t, [1, 2]), partition([1, 2, 3], above(2))]',
    'partition(map(t, [1, 2, 3]), x => t(x) > 3)',
    // An error ends the call, and the interpreter computes no more elements.
    odd + '[partition(map(t, [1, 2, 3]), x => p(6 * x)) is error, n]',
    odd + '[groupBy(map(t, [1, 2, 3]), x => p(6 * x)) is error, n]',
    '[groupBy(map(k => "{t(k)}", [1, 2, 3]), numberFrom), n]',
  ])('declines when a view has an effect at another time: %s', (source) => {
    const compiled = compileEpsil(tick + source, { structured: true });
    expect(compiled.kind).toBe('declined');
  });
});

describe('a count with a condition that gives an error (CE-4649)', () => {
  const tick = 'let n = 0\nfunction t(k) scope { n = n + 1\nn }\n';
  const odd =
    'function p(x) { if x > 5 { RuntimeError("bad") } else { x > 3 } }\n';

  // The first program is the witness as written.
  test.each([
    `function p(x) { if x > 5 { RuntimeError("bad") } else { x > 3 } }
countIf([1, 5, 7], p)`,
    odd + 'count([1, 5, 7], p)',
    odd + '[1, 5, 7] |> countIf(_, p)',
    odd +
      'function g(xs) { let c = countIf(xs, p)\nprint("after")\nc }\ng([1, 7])',
    odd +
      'function g(xs) { let c = count(xs, p)\nprint("after")\nc }\ng([1, 7])',
  ])('gives the error: %s', (source) => {
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.jit = 'off';
    const { value } = executeEpsil(ce, source, { mode: 'interpret' });
    expect(value!.toString()).toBe('Error("bad")');
    const compiled = compileEpsil(source, { structured: true });
    if (compiled.kind !== 'compiled') throw Error(compiled.message);
    const lines: string[] = [];
    const result = compiled.program.link({ log: (x) => lines.push(x) }).run();
    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toBe('bad');
    expect(lines).toEqual([]);
  });

  test.each([
    odd + '[countIf([1, 5, 4], p), count([1, 5, 4], p), countIf([], p)]',
    odd + '[countIf([7, 5], p) is error, count([7, 5], p) is error]',
    'countIf("a1b2", c => c in ["1", "2"])',
    // An element whose answer is absent is not counted.
    'const f = x => if x > 3 { true } else { missing }\n[countIf([1, 7], f), count([1, 7], f)]',
    // The condition is not called after the error.
    'let n = 0\nfunction q(x) scope { n = n + 1\nif x > 5 { RuntimeError("bad") } else { true } }\n[countIf([1, 7, 1], q) is error, n, count([1, 7, 1], q) is error, n]',
    tick + '[countIf(map(t, [1, 2]), x => x > 1), n]',
    tick + '[count(map(t, [1, 2]), x => x > 1), n]',
    tick + odd + '[countIf(listFrom(map(t, [5, 7])), p), p(7) is error, n]',
    // A value to count is not a function that can give an error.
    tick + odd + '[count(map(t, [1, 2, 3]), 2), p(7) is error, n]',
    // The length computes no element, and is never an error.
    odd + 'function size(xs) { count(xs) + 1 }\nsize([p(7), 2])',
  ])('matches the interpreter for %s', compare);

  test.each(['countIf', 'count'])(
    'a condition of %s that is not a boolean stops the program',
    (name) => {
      const source = `function q(x) { x }\n${name}([1, 5], q)`;
      const compiled = compileEpsil(source, { structured: true });
      if (compiled.kind !== 'compiled') throw Error(compiled.message);
      const entry = compiled.program.link();
      expect(() => entry.run()).toThrow('Expected a boolean');
    }
  );

  // The error ends the call, and the interpreter computes no more elements.
  test.each(['countIf', 'count'])(
    '%s declines when the elements have an effect and the condition can fail',
    (name) => {
      const source =
        tick + odd + `[${name}(map(t, [1, 2, 3]), x => p(6 * x)) is error, n]`;
      const compiled = compileEpsil(source, { structured: true });
      expect(compiled.kind).toBe('declined');
    }
  );
});

// The type of a parameter with no declaration does not show a matrix (CE-5327).
describe('a product of parameters that receive matrices', () => {
  const product = 'function c(v, w) { v * w }\n';
  const m = '[[1, 2], [3, 4]]';
  const n = '[[0, 1], [5, 0]]';

  test.each([
    [`print(c(${m}, ${m}))`, '[[7,10],[15,22]]'],
    [`print(c(${m}, [1, 2]))`, '[5,11]'],
    [`print(c([1, 2], ${m}))`, '[7,10]'],
    [
      'print(c([[1, 2, 3], [4, 5, 6]], [[1, 2], [3, 4], [5, 6]]))',
      '[[22,28],[49,64]]',
    ],
    ['print(c([1, 2], [3, 4]))', '[3,8]'],
    [`print(c(2, ${m}))`, '[[2,4],[6,8]]'],
  ])('%s', (statement, line) => {
    const source = product + statement + '\n42';
    expect(interpret(source).lines).toEqual([line]);
    compare(source);
  });

  test.each([
    `function f(v) { v * v }\nf(${m})`,
    `function f(v, w, x) { v * w * x }\nf([1, 2], ${m}, [1, 2])`,
    `function f(v, w) { 1 + 2 * v * w }\nf(${m}, ${n})`,
    `function f(v: any, w: any) { w * v }\nf(${m}, ${n})`,
    `function f(v) { reduce(v, (a, b) => a * b, 1) }\nf([${m}, ${n}])`,
    `function f(v, w) { map(y => v * w, [1, 2]) }\nf(${m}, ${n})`,
    'function f(v, w) { w * v }\n[f([1, 2], [3, 4]), f(2, 3)]',
    'function f(v, w) { (w * v + 1) % 8 }\n[f([1, 2], [3, 4]), [f(2, 3)]]',
  ])('gives the value of the interpreter for %s', compare);

  // The interpreter multiplies these factors in another order or grouping, so
  // the matrix product of the source order would be another matrix.
  test.each([
    `function f(v, w) { w * v }\nf(${m}, ${n})`,
    `function f(v, w) { v * w * v }\nf(${m}, ${n})`,
    `function f(v, w, t) { 2 * ((w * v) / t) }\nf(${m}, ${n}, 2)`,
    `function f(v, w, x) { v * (w * x) }\nf([1, 2], [1, 2], ${m})`,
    `function f(v) { reduce(v, (acc, m) => m * acc, 1) }\nf([${m}, ${n}])`,
    `function f(v, w) { map(y => v * y, [w]) }\nf(${m}, ${n})`,
    `let m = ${m}\nfunction f(v) { v * m }\nf(${n})`,
  ])('refuses matrices for %s', (source) => {
    const compiled = compileEpsil(source, { structured: true });
    if (compiled.kind !== 'compiled') throw Error(compiled.message);
    expect(() => compiled.program.link().run()).toThrow(
      'Expected a matrix product.'
    );
  });

  test('refuses factors with different inner dimensions', () => {
    const compiled = compileEpsil(product + `c(${m}, [[1, 2, 3]])`, {
      structured: true,
    });
    if (compiled.kind !== 'compiled') throw Error(compiled.message);
    expect(() => compiled.program.link().run()).toThrow(
      'incompatible-dimensions'
    );
  });
});

describe('integer matrix powers', () => {
  test.each([
    'let a=[[1,1],[1,0]]\n[matrixPower(a,k) for k in 0..7]',
    'function f(a:matrix,k:integer){matrixPower(a,k)}\nf([[1,2],[1,3]],-2)',
    'let a=[[i,0],[0,i]]\nmatrixPower(a,2)',
    'let a=[[i,1],[0,i]]\nmatrixPower(a,-1)==[[-i,1],[0,-i]]',
    'let a=[[i,1],[0,i]]\nmatrixPower(a,3)==[[-i,-3],[0,-i]]',
    'function m() scope console {print(1)\n[[2,1],[0,2]]}\nmatrixPower(m(),3)',
  ])('matches execution with JIT disabled for %s', compare);

  test.each([
    'matrixPower([[4,0],[0,9]],1/2)',
    '[(k ∈ (1..2),matrixPower([[4,0],[0,9]],k)) for k in [1/2,2]]',
    'matrixPower([[4,0],[0,9]],1/10+2/10-3/10)',
    'let n=length([1,2])\nmatrixPower([[4,0],[0,9]],(n/49)*49)',
    'let n=(1/49)*49\nmatrixPower([[4,0],[0,9]],n)',
    'function f(k:integer){matrixPower([[4,0],[0,9]],k)}\nf(2)\nf(1/10+2/10-3/10)',
    'function f(k:real){matrixPower([[4,0],[0,9]],k)}\nf(0.5)',
    'let n=length([1,2])\nn=0.5\nmatrixPower([[4,0],[0,9]],n)',
    '[[1,2],[0,1]]^2',
    'matrixPower([[4,0],[0,9]],2)\nmatrixPower([[4,0],[0,9]],1/2)',
  ])('declines before prior effects for %s', (source) => {
    expect(compileEpsil('print(1)\n' + source, { structured: true }).kind).toBe(
      'declined'
    );
  });
});

test('a substitution helper samples an inline derivative at each call', () => {
  compare(`let g=x^3+2*x
function sample(e,t) scope console {
  print(t)
  N(replaceAll(evaluate(e),Rule(x,t)))
}
[sample(D(evaluate(g),x),3),sample(D(evaluate(g),x),4)]`);
});

// The interpreter reads the value or the function when the pipe runs (CE-4293).
test.each([
  [
    'a parameter that holds the stage',
    'function g(f,v){v |> f}\ng(x=>7,[1,2])',
  ],
  ['a variable that changes', 'let f=x=>7\nf=(l: list<number>)=>8\n[1,2] |> f'],
  [
    'a missing argument of a parameter',
    'function g(k,v){v |> k(3)}\ng((x,y)=>[x,y],1)',
  ],
  [
    'a missing argument of a local',
    'function g(v){let k=(x,y)=>[x,y]\nv |> k(3)}\ng(1)',
  ],
  [
    'a list parameter and an unknown value',
    'function f(l: list<number>){7}\nfunction g(v){v |> f}\ng([[1,2],[3]])',
  ],
  [
    'an unknown place for the value',
    'function f(x: number,y: integer){[x,y]}\nfunction g(v: number){v |> f(3)}\ng(1)',
  ],
  [
    'a chain with an effect in a written argument',
    'let n=0\nfunction t(k) scope {n=n+1\nn}\nfunction p(x,y){[x,y]}\n[1,2] |> t |> p(t(9))',
  ],
  [
    'a chain that a written argument can observe',
    'let n=0\nfunction t(k) scope {n=n+1\nn}\nfunction p(x,y){[x,y]}\n[1,2] |> t |> p(n)',
  ],
  ['a sequence pattern', 'match [1,2,3] { [a,...b] => b |> x => 7\n_ => 0 }'],
])('a pipe with an unknown call declines: %s', (_name, source) => {
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

// The interpreter computes the elements of a view when they are read, and a
// compiled program computes them at once (CE-4473).
describe('A list whose elements change a variable', () => {
  const tick = 'let n = 0\nfunction t(k) scope { n = n + 1\nn }\n';
  const counter =
    'type C = object { n: integer }\n' +
    'function adv(c: C) { c.n = c.n + 1\nc.n }\nlet a = C(n: 1)\n';

  function list(...items: unknown[]): unknown[] {
    return ['List', ...items];
  }

  test.each<[string, string, unknown, string[]]>([
    [
      'a map that nothing reads',
      'let n = 0\nfunction f(x) scope { n = n + x }\nmap(f, [1, 2])\nprint(n)',
      null,
      ['0'],
    ],
    [
      'a pipe that nothing reads',
      'let n = 0\nfunction f(x) scope { n = n + x }\nlet xs = [1, 2]\nxs |> f\nprint(n)',
      null,
      ['0'],
    ],
    [
      'a call after the map in a list',
      'let n = 0\nfunction t(k) scope { n = n + 1\nn }\nlet r = [map(t, [1, 2]), t(9)]\nr',
      list(list(2, 3), 1),
      [],
    ],
    [
      'two maps that run in step',
      tick + 'map(t, [1, 2]) + map(t, [1, 2])',
      list(3, 7),
      [],
    ],
    [
      'a function that gives the view back',
      tick + 'function g() scope { map(t, [1, 2]) }\ng()\nn',
      0,
      [],
    ],
    [
      'a loop that reads the variable',
      tick + 'let s = 0\nfor x in map(t, [1, 2]) { s = s + 10 * x + n }\ns',
      33,
      [],
    ],
    [
      'a variable that changes after the view is made',
      tick + '[map(x => x + n, [1, 2]), t(9)]',
      list(list(2, 3), 1),
      [],
    ],
    [
      'an object that changes',
      counter + '[[adv(a) for i in 1..2], adv(a)]',
      list(list(3, 4), 2),
      [],
    ],
    [
      'an object with two names',
      counter + 'let b = a\n[[adv(a) for i in 1..2], adv(b)]',
      list(list(3, 4), 2),
      [],
    ],
    [
      'a closure that keeps a counter',
      'function acc() { let s = 0\nk => do { s = s + k\ns } }\nlet g = acc()\n[map(g, [1, 2]), g(5)]',
      list(list(6, 8), 5),
      [],
    ],
    [
      'two parameters that hold one object',
      counter +
        'function g(p: C, q: C) { [[adv(p) for i in 1..2], adv(q)] }\ng(a, a)',
      list(list(3, 4), 2),
      [],
    ],
    [
      'a function that gives back a view of its argument',
      counter +
        'function readings(c: C) state { [adv(c) for i in 1..2] }\nreadings(a)\na.n',
      1,
      [],
    ],
    [
      'a count of the elements',
      tick + '[count(map(t, [1, 2, 3])), n]',
      list(3, 0),
      [],
    ],
    [
      'a list literal that a map reads',
      tick + 'map(x => x, [t(1), t(2)])\nn',
      0,
      [],
    ],
    [
      'a function held in a dictionary',
      tick + 'let fs = {a: t}\n[map(fs.a, [1, 2]), t(9)]',
      list(list(2, 3), 1),
      [],
    ],
    [
      'a callback selected from a tuple by index (CE-4789)',
      tick + 'let fs = [t]\nlet p = (fs[1], 9)\n[map(p[1], 1..2), t(9)]',
      list(list(2, 3), 1),
      [],
    ],
    [
      'a callback selected from a list and unpacked (CE-4789)',
      tick + 'let fs = [t]\nlet (g, k) = (fs[1], 9)\n[map(g, 1..2), t(k)]',
      list(list(2, 3), 1),
      [],
    ],
    [
      'a callback selected in a loop (CE-4789)',
      tick + 'let fs = [t]\nfor g in [fs[1]] { map(g, [1, 2]) }\nn',
      0,
      [],
    ],
    [
      'an object selected by a callback (CE-4791)',
      counter +
        'let cs = [a, C(n: 2)]\nlet picked = map(i => cs[i], [2, 1])\n' +
        '[[cs[i].n for i in 1..2], adv(picked[1])]',
      list(list(1, 3), 3),
      [],
    ],
    [
      'an object selected through a pipe (CE-4791)',
      counter +
        'let cs = [a, C(n: 2)]\nfunction pick(i) { cs[i] }\nlet p = 2 |> pick\n' +
        '[[cs[i].n for i in 1..2], adv(p)]',
      list(list(1, 3), 3),
      [],
    ],
    [
      'an array field updated through a parameter (CE-4793)',
      'type B = object { v: array<number> }\nlet a = B(v: arrayFrom([1, 2]))\n' +
        'function bump(w) { w[1] = w[1] + 1\nw[1] }\n' +
        '[map(k => a.v[k], [1, 2]), bump(a.v)]',
      list(list(2, 2), 2),
      [],
    ],
    [
      'an array assigned to a list element (CE-4793)',
      'let a = arrayFrom([1, 2], "number")\n' +
        'let rows = [arrayFrom([3, 4], "number")]\nrows[1] = a\n' +
        'function bump(w) { w[1][1] = 9\nw[1][1] }\n' +
        '[map(k => a[k], [1, 2]), bump(rows)]',
      list(list(9, 2), 9),
      [],
    ],
    [
      'a list that starts with numbers and then holds an array (CE-4793)',
      'let a = arrayFrom([1, 2], "number")\n' +
        'function bump(p) { p[1][1] = 9\np[1][1] }\n' +
        'function g(v: list<number>) { let w: list = v\nw[1] = a\n' +
        '[map(k => a[k], [1, 2]), bump(w)] }\ng([0, 0])',
      list(list(9, 2), 9),
      [],
    ],
    [
      'an array inside a typed list parameter (CE-4793)',
      'function bump(w) { w[1][1] = 9\nw[1][1] }\n' +
        'function g(v: list<array<number>>) { [map(k => v[1][k], [1, 2]), bump(v)] }\n' +
        'g([arrayFrom([1, 2], "number")])',
      list(list(9, 2), 9),
      [],
    ],
    [
      'a parameter that can hold a list or an array (CE-4793)',
      'let a = arrayFrom([1, 2], "number")\n' +
        'function bump(w: list<number> | array<number>) { w[1] = 9\nw[1] }\n' +
        '[map(k => a[k], [1, 2]), bump(a)]',
      list(list(9, 2), 9),
      [],
    ],
    [
      'an array inside a list whose type is an alias (CE-4793)',
      'type alias R = list<array<number>>\n' +
        'function bump(w) { w[1][1] = 9\nw[1][1] }\n' +
        'function g(v: R) { [map(k => v[1][k], [1, 2]), bump(v)] }\n' +
        'g([arrayFrom([1, 2], "number")])',
      list(list(9, 2), 9),
      [],
    ],
    [
      'an array that a map takes from its source (CE-4793)',
      'let rows = [arrayFrom([1, 2], "number")]\nlet same = map(r => r, rows)\n' +
        'function bump(w) { w[1][1] = 9\nw[1][1] }\n' +
        '[map(k => rows[1][k], [1, 2]), bump(same)]',
      list(list(9, 2), 9),
      [],
    ],
    [
      'an array that a map takes through the parameter _ (CE-4793)',
      'let rows = [arrayFrom([1, 2], "number")]\n' +
        'let same = map(_ => _, rows)\n' +
        'function bump(w) { w[1][1] = 9\nw[1][1] }\n' +
        '[map(k => rows[1][k], [1, 2]), bump(same)]',
      list(list(9, 2), 9),
      [],
    ],
    [
      'an array that a map takes from a tuple of its source (CE-4793)',
      'let pairs = [(arrayFrom([1, 2], "number"), 0)]\n' +
        'function firsts(v) { map(((p, q)) => p, v) }\n' +
        'function bump(w) { w[1][1] = 9\nw[1][1] }\n' +
        '[map(k => pairs[1][1][k], [1, 2]), bump(firsts(pairs))]',
      list(list(9, 2), 9),
      [],
    ],
    [
      'an array from the second call of a function (CE-4793)',
      'let rows = [arrayFrom([1, 2], "number")]\n' +
        'let other = [arrayFrom([3, 4], "number")]\nfunction pick(xs) { xs[1] }\n' +
        'let same = [pick(other), pick(rows)]\n' +
        'function bump(w) { w[2][1] = 9\nw[2][1] }\n' +
        '[map(k => rows[1][k], [1, 2]), bump(same)]',
      list(list(9, 2), 9),
      [],
    ],
    [
      'an array from the second call of a function in a map (CE-4793)',
      'let rows = [arrayFrom([1, 2], "number")]\n' +
        'let other = [arrayFrom([3, 4], "number")]\nfunction pick(xs) { xs[1] }\n' +
        'let same = map(_ => [pick(other), pick(rows)], [1])\n' +
        'function bump(w) { w[1][2][1] = 9\nw[1][2][1] }\n' +
        '[map(k => rows[1][k], [1, 2]), bump(same)]',
      list(list(9, 2), 9),
      [],
    ],
    [
      'an array that a map takes from a variable (CE-4793)',
      'let rows = [arrayFrom([1, 2], "number")]\n' +
        'let a = rows[1]\nlet same = map(_ => a, [1, 2])\n' +
        'function bump(w) { w[1][1] = 9\nw[1][1] }\n' +
        '[map(k => rows[1][k], [1, 2]), bump(same)]',
      list(list(9, 2), 9),
      [],
    ],
    [
      'an array that a callback stores in a variable (CE-4793)',
      'let rows = [arrayFrom([1, 2], "number")]\n' +
        'function last(v) scope { let r: any = 0\n' +
        'listFrom(map(x => do { r = x\n0 }, v))\nmap(_ => r, v) }\n' +
        'function bump(w) { w[1][1] = 9\nw[1][1] }\n' +
        '[map(k => rows[1][k], [1, 2]), bump(last(rows))]',
      list(list(9, 2), 9),
      [],
    ],
    [
      'a long sample grid (CE-4787)',
      tick + 'print(map(t, linspace(0, 1, 10001)))\nn',
      0,
      ['Map(t, Linspace(0, 1, 10001))'],
    ],
    [
      'a long repeated value (CE-4787)',
      tick + 'print(map(t, repeat(1, 10001)))\nn',
      0,
      ['Map(t, Repeat(1, 10001))'],
    ],
    [
      'a long stored list (CE-4787)',
      tick + 'const xs = listFrom(1..20000)\nprint(map(t, xs))\nn',
      0,
      ['Map(t, xs)'],
    ],
    [
      'a spread in a list (CE-4787)',
      tick + 'print(map(t, [...1..10001]))\nn',
      0,
      ['Map(t, ListJoin(1..10001))'],
    ],
    [
      'a flatMap with a short source and a long result (CE-4787)',
      tick + 'print(map(t, flatMap([1,2], k => 1..6000)))\nn',
      0,
      ['Map(t, FlatMap([1,2], (k) => 1..6000))'],
    ],
    [
      'a known length and a variable length at two calls (CE-4787)',
      tick +
        'function samples(k) scope { map(t, 1..k) }\nlet k = 1\nk = 10001\n' +
        'print(samples(2))\nprint(samples(k))\nn',
      2,
      ['[1,2]', 'Map(t, 1..10001)'],
    ],
    [
      'a list that is too long to print',
      tick + 'const N = 20000\nprint(map(t, 1..N))\nn',
      0,
      ['Map(t, 1..N)'],
    ],
    [
      'a list that is too long, from a function',
      tick +
        'function samples() scope { tabulate(t, 20000) }\nprint(samples())\nn',
      0,
      ['Tabulate(t, 20000)'],
    ],
    [
      'a list that is too long in a list literal',
      tick + 'print([map(t, 1..20000), 1])\nn',
      0,
      ['[Map(t, 1..20000),1]'],
    ],
    [
      'a length that is an argument',
      tick +
        'function samples(k) scope { tabulate(t, k) }\nprint(samples(20000))\nn',
      0,
      ['Tabulate(t, 20000)'],
    ],
    [
      'a pure view uses part of the shared limit first (CE-4787)',
      tick + '[map(k => k, 1..6000), map(t, 1..6000)]\nn',
      0,
      [],
    ],
    [
      'a named grid uses the shared limit (CE-4787)',
      tick + 'const xs = linspace(0, 1, 6000)\n[xs, map(t, 1..6000)]\nn',
      0,
      [],
    ],
    [
      'two lists that are too long together',
      tick + '[map(t, 1..6000), map(t, 1..6000)]\nn',
      6000,
      [],
    ],
    [
      'two sources that are too long together',
      tick + 'length([map(t, join(1..6000, 1..6000))])\nn',
      0,
      [],
    ],
    [
      'a count whose predicate changes the variable',
      tick + 'count(map(t, [1, 2]), x => t(x) == 2)',
      1,
      [],
    ],
    [
      'a comparison whose other operand reads the variable (CE-4603)',
      tick + '[map(t, [1, 2]) == [n + 1, n + 2], n]',
      list(true, 2),
      [],
    ],
    [
      'a comparison of a list that is too long (CE-4603)',
      tick + 'let b = map(t, 1..20000) == [1]\n[b, n]',
      list(false, 0),
      [],
    ],
  ])('declines for %s', (_name, source, expected, lines) => {
    expect(interpret(source)).toEqual({ expected, lines });
    const compiled = compileEpsil(source, { structured: true });
    expect(compiled.kind).toBe('declined');
    expect('message' in compiled && compiled.message).toContain(
      '`listFrom(…)`'
    );
  });

  test.each([
    // The workaround of the message.
    tick + 'let r = [listFrom(map(t, [1, 2])), t(9)]\n[r, n]',
    'let n = 0\nfunction f(x) scope { n = n + x }\nlistFrom(map(f, [1, 2]))\nprint(n)',
    // A comparison lists its operands (CE-4603).
    tick + 'let b = [t(k) for k in 1..3] == [1, 2, 3]\n(b, n)',
    tick + 'let b = map(t, [1, 2, 3]) == [1, 2, 3]\n(b, n)',
    tick + 'let b = map(t, [1, 2, 3]) != [1, 2, 3]\n(b, n)',
    tick + 'let b = [1, 2] == map(t, 1..3)\n(b, n)',
    tick + 'let b = map(t, 1..2) == 2\n[b, n]',
    tick + 'let b = filter(1..3, k => t(k) > 1) == 2\n[b, n]',
    tick + 'let b = filter(1..3, k => t(k) > 1) < 3\n[b, n]',
    tick + 'let b = takeWhile(1..3, k => t(k) < 3) != 2\n[b, n]',
    tick + 'let b = [t(k) for k in 1..3 if t(k) > 1] == 2\n[b, n]',
    // So does an element-wise application of a filter (CE-4819).
    tick + 'let r = abs(filter(1..3, k => t(k) > 1))\n(r, n)',
    tick + 'let r = -filter(1..3, k => t(k) > 1)\n(r, n)',
    tick + 'let r = filter(1..3, k => t(k) > 1) + 1\n(r, n)',
    tick + 'let r = takeWhile(1..3, k => t(k) < 3) + 1\n(r, n)',
    tick + 'let r = [t(k) for k in 1..3 if t(k) > 1] + 1\n(r, n)',
    // So does an operator that reads the elements of a filter (CE-4873).
    tick + 'let r = sort(filter(1..3, k => t(k) > 1))\n(r, n)',
    tick + 'let r = unique(filter(1..3, k => t(k) > 1))\n(r, n)',
    tick + 'let r = tally(filter(1..3, k => t(k) > 1))\n(r, n)',
    // So does `flatMap` over a filter (CE-5365).
    tick + 'let r = flatMap(filter(1..3, k => t(k) > 1), k => [k, k])\n(r, n)',
    // Nothing else reads or changes the variable before the elements exist.
    tick + 'let ys = map(t, [1, 2])\nt(1)\n[ys, n]',
    tick + '[t(9), map(t, [1, 2])]',
    tick + '[map(t, [1, 2]), map(t, [1, 2])]',
    tick + 'print(map(t, [1, 2]))\nn',
    tick +
      'let fs = [t]\nlet (g, k) = (fs[1], 9)\n[listFrom(map(g, 1..2)), t(k)]',
    tick +
      'let fs = [t]\nlet p = (fs[1], 9)\n[map(p[1], 1..2), map(p[1], 1..2)]',
    tick +
      'const xs = [1, 2]\nfunction samples(ys) scope { map(t, ys) }\n' +
      'print(samples(xs))\nprint(samples(xs))',
    tick +
      'function samples(xs) scope { map(t, 1..length(xs)) }\n' +
      'print(samples([1, 2]))\nprint(samples([3, 4, 5]))',
    tick + 'print(map(t, take([1, 2, 3], 2)))\nn',
    tick + 'print(map(t, drop([1, 2, 3], 1)))\nn',
    tick + 'const xs = [1, 2]\nprint(map(t, zip(xs, xs)))\nn',
    tick + 'print(map(t, linspace(0, 1, 3)))\nn',
    tick + 'print(map(t, repeat(4, 3)))\nn',
    tick + 'const xs = listFrom(1..3)\nprint(map(t, xs))\nn',
    tick + '[sum(map(t, [1, 2])), t(9)]',
    tick + 'function g(xs) { [xs, xs] }\n[g(map(t, [1, 2]))]',
    // The elements have no effect that another operand can observe.
    'let k = 3\nmap(x => x + k, [1, 2])\n[map(x => x + k, [1, 2]), k]',
    'let r = [map(x => do { let s = x\ns = s + 1\ns }, [1, 2]), 5]\nr',
    'type B = object { v: array<number> }\nlet a = B(v: arrayFrom([1, 2]))\n' +
      'let b = B(v: arrayFrom([3, 4]))\nfunction bump(w) { w[1] = w[1] + 1\nw[1] }\n' +
      '[map(k => a.v[k], [1, 2]), bump(b.v)]',
    'function inc(v: list<number>) { let w = v\nw[1] = w[1] + 1\nw }\n' +
      'let rows = [[1, 2], [3, 4]]\n[map(inc, rows), rows]',
    'function inc(v) { let w = arrayFrom(v, "number")\nw[1] = w[1] + 1\nw[1] }\n' +
      'let rows = [[1, 2], [3, 4]]\n[map(inc, rows), rows]',
    // These writes change a new list, not the list that the view reads.
    'type alias D = dictionary<number>\n' +
      'function put(p: D) { let r: D = p\nr["a"] = 9\nr["a"] }\n' +
      'let rows = [{a: 1}, {a: 2}]\n[map(k => rows[k]["a"], [1, 2]), put(rows[1])]',
    'function first5(v) { let w = map(_ => [0], v)\nw[1] = [5]\nw[1] }\n' +
      'let rows = [[1], [2]]\nrows = [[3], [4]]\n' +
      'first5([r for r in rows if r != [4]])',
    // A derivative calls only its own function.
    tick +
      'let f = x => x^2\nlet g = () => map(k => k + n, [1, 2])\n' +
      'function add(v) scope { n = n + v\nn }\nadd(derivative(f)(3))',
    counter + 'let b = C(n: 7)\n[[adv(a) for i in 1..2], adv(b)]',
    counter +
      'let b = C(n: 5)\nfunction g(p: C, q: C) { [[adv(p) for i in 1..2], adv(q)] }\ng(a, b)',
    // The source of the outer map is computed when the map is made.
    tick + '[map(x => x + 1, listFrom(map(t, [1, 2]))), n]',
    tick + '[count(map(t, [1, 2, 1]), 1), n]',
    tick + 'let r = map(t, 1..20000)\nn',
    tick + 'let r = [map(t, 1..20000), 1]\nn',
    // Two calls that each give a view, computed in order.
    tick + 'function g() scope { map(t, [1, 2]) }\n[g(), g()]',
    counter +
      'function sample(c: C, k) state { [adv(c) for i in 1..k] }\n[sample(a, 2), sample(a, 2)]',
    // A recursive call as an argument of a function that gives it back.
    'function bigger(a, b) { if a > b { a } else { b } }\nfunction best(k) { if k <= 0 { 0 } else { bigger(best(k - 1), best(k - 2) + k) } }\nbest(6)',
    // A function whose callee is not known, in a program with no effect.
    'let compose = (f, g) => x => f(g(x))\nmap(compose(x => x + 1, x => 2 * x), 1..3)[2]',
  ])('compiles %s', compare);

  test('the limit includes 10000 and a later pure view can be skipped (CE-4787)', () => {
    for (const body of [
      'print(map(t, 1..10000))',
      '[map(t, 1..6000), map(k => k, 1..6000)]',
    ]) {
      expect(compileEpsil(tick + body, { structured: true }).kind).toBe(
        'compiled'
      );
    }
  });

  test('functions that call each other compile in a short time', () => {
    // A search along each path of the calls takes minutes for this program.
    const size = 30;
    const states = Array.from({ length: size }, (_, a) => {
      const calls = [1, 2, 5]
        .map((d) => (a + d) % size)
        .map((b) => `else if i % ${size} == ${b} { s${b}(i - 1, k) }`);
      return `function s${a}(i, k) { if i <= 0 { map(t, 1..k) } ${calls.join(' ')} else { [k] } }`;
    });
    const source =
      tick + states.join('\n') + '\nfunction p(a) { sum(a) }\np(s0(20, 3))';
    const start = Date.now();
    compileEpsil(source, { structured: true });
    expect(Date.now() - start).toBeLessThan(10_000);
  });
});

// In `map(acc(), xs)`, the interpreter calls `acc` for each element, and a
// compiled program would call it once (CE-4795).
describe('An expression that gives the function of a list operator', () => {
  const acc = 'function acc() { let s = 0\nk => do { s = s + k\ns } }\n';
  const acc2 =
    'function acc2() { let s = 0\n(a, b) => do { s = s + b\na + s } }\n';
  const odd = 'function odd() { let s = 0\nk => do { s = s + k\ns > 1 } }\n';
  const make = 'let n = 0\nfunction make() scope { n = n + 1\nk => k * n }\n';
  const select =
    'let n = 0\nfunction f(k) scope { n = n + 1\nk }\n' +
    'function g(k) scope { n = n + 1\n10 * k }\n';
  const object =
    'type C = object { n: integer }\nfunction adv(c: C) { c.n = c.n + 1\nc.n }\n';
  const bag =
    'type S = object { xs: list<integer> }\nlet o = S(xs: [1])\n' +
    'function push(q: S, k) { q.xs = [1, 2]\nk }\n';
  const tick = 'let n = 0\nfunction t(k) scope { n = n + 1\nn }\n';

  function list(...items: unknown[]): unknown[] {
    return ['List', ...items];
  }

  // Each program, its value, and the program with the rewrite of the message.
  test.each<[string, unknown, string]>([
    [
      acc + 'listFrom(map(acc(), [1, 2]))',
      list(1, 2),
      acc + 'listFrom(map(x => acc()(x), [1, 2]))',
    ],
    [
      acc + 'map(acc(), [1, 2])',
      list(1, 2),
      acc + 'map(x => acc()(x), [1, 2])',
    ],
    [
      acc + '[1, 2] |> map(acc())',
      list(1, 2),
      acc + '[1, 2] |> map(x => acc()(x))',
    ],
    [
      acc + 'tabulate(acc(), 3)',
      list(1, 2, 3),
      acc + 'tabulate(x => acc()(x), 3)',
    ],
    [
      odd + 'filter([1, 1, 2], odd())',
      list(2),
      odd + 'filter([1, 1, 2], x => odd()(x))',
    ],
    [
      acc2 + 'scan([1, 2, 3], acc2(), 0)',
      list(1, 3, 6),
      acc2 + 'scan([1, 2, 3], (a, b) => acc2()(a, b), 0)',
    ],
    [
      acc2 + 'reduce([1, 2, 3], acc2(), 0)',
      6,
      acc2 + 'reduce([1, 2, 3], (a, b) => acc2()(a, b), 0)',
    ],
    [
      acc2 + 'fold(acc2(), 0, [1, 2, 3])',
      6,
      acc2 + 'fold((a, b) => acc2()(a, b), 0, [1, 2, 3])',
    ],
    [
      acc + 'maxBy([1, -3, 2], acc())',
      2,
      acc + 'maxBy([1, -3, 2], x => acc()(x))',
    ],
    [
      acc + 'minBy([3, 1, -3], acc())',
      -3,
      acc + 'minBy([3, 1, -3], x => acc()(x))',
    ],
    [odd + 'any([1, 1], odd())', false, odd + 'any([1, 1], x => odd()(x))'],
    [odd + 'all([2, 1], odd())', false, odd + 'all([2, 1], x => odd()(x))'],
    // The call that makes the function has an effect.
    [
      make + 'let r = listFrom(map(make(), [1, 2]))\n[r, n]',
      list(list(1, 4), 2),
      make + 'let r = listFrom(map(x => make()(x), [1, 2]))\n[r, n]',
    ],
    [
      tick + 'function mul(a) { k => a * k }\nsum(map(mul(t(1)), [1, 2]))',
      5,
      tick +
        'function mul(a) { k => a * k }\nsum(map(x => mul(t(1))(x), [1, 2]))',
    ],
    // The call is a part of the expression.
    [
      acc + 'listFrom(map(if 1 < 2 { acc() } else { k => k }, [1, 2]))',
      list(1, 2),
      acc + 'listFrom(map(x => if 1 < 2 { acc()(x) } else { x }, [1, 2]))',
    ],
    [
      acc +
        'let q = 1\nlistFrom(map(match q { 1 => acc()\n_ => k => k }, [1, 2]))',
      list(1, 2),
      acc +
        'let q = 1\nlistFrom(map(x => match q { 1 => acc()(x)\n_ => x }, [1, 2]))',
    ],
    // One parameter for each list, and for each dimension.
    [
      acc2 + 'listFrom(map(acc2(), [1, 2], [3, 4]))',
      list(4, 6),
      acc2 + 'listFrom(map((a, b) => acc2()(a, b), [1, 2], [3, 4]))',
    ],
    [
      acc2 + 'tabulate(acc2(), 2, 2)',
      list(list(2, 3), list(3, 4)),
      acc2 + 'tabulate((a, b) => acc2()(a, b), 2, 2)',
    ],
    // An arm of the expression makes the function.
    [
      'listFrom(map(if 1 < 2 { let s = 0\nk => do { s = s + k\ns } } else { k => k }, [1, 2]))',
      list(1, 2),
      acc + 'listFrom(map(x => acc()(x), [1, 2]))',
    ],
    // The expression reads a variable that its function changes.
    [
      select + 'listFrom(map(if n > 0 { f } else { g }, [1, 2, 3]))',
      list(10, 2, 3),
      select + 'listFrom(map(x => if n > 0 { f(x) } else { g(x) }, [1, 2, 3]))',
    ],
    [
      select + 'let fs = [f, g, f, g]\nlistFrom(map(fs[n + 1], [1, 2, 3]))',
      list(1, 20, 3),
      select +
        'let fs = [f, g, f, g]\nlistFrom(map(x => fs[n + 1](x), [1, 2, 3]))',
    ],
    // A library operator in the expression calls a function with an effect.
    [
      select +
        'let fs = [k => k, k => 10 * k]\n' +
        'let r = listFrom(map(fs[sum(map(f, [1]))], [1, 2]))\n[r, n]',
      list(list(1, 2), 2),
      select +
        'let fs = [k => k, k => 10 * k]\n' +
        'let r = listFrom(map(x => fs[sum(map(f, [1]))](x), [1, 2]))\n[r, n]',
    ],
    // The function changes an object that the call makes.
    [
      object +
        'function bumper() { let c = C(n: 1)\nk => adv(c) }\nlistFrom(map(bumper(), [1, 2]))',
      list(2, 2),
      object +
        'function bumper() { let c = C(n: 1)\nk => adv(c) }\nlistFrom(map(x => bumper()(x), [1, 2]))',
    ],
    // The function changes a list field that the expression reads.
    [
      bag +
        'listFrom(map(if length(o.xs) > 1 { k => 10 * k } else { k => push(o, k) }, [1, 2, 3]))',
      list(1, 20, 30),
      bag +
        'listFrom(map(x => if length(o.xs) > 1 { 10 * x } else { push(o, x) }, [1, 2, 3]))',
    ],
    // The function assigns another function to its own name.
    [
      'let f = k => 10 * k\nf = k => do { f = j => 100 * j\nk }\nlistFrom(map(f, [1, 2, 3]))',
      list(1, 200, 300),
      'let f = k => 10 * k\nf = k => do { f = j => 100 * j\nk }\nlistFrom(map(x => f(x), [1, 2, 3]))',
    ],
  ])('declines, and its rewrite compiles: %s', (source, expected, rewrite) => {
    expect(interpret(source).expected).toEqual(expected);
    const compiled = compileEpsil(source, { structured: true });
    expect(compiled.kind).toBe('declined');
    const message = 'message' in compiled ? compiled.message : '';
    expect(message).toMatch(/`(x => f\(\)\(x\)|\(a, b\) => f\(\)\(a, b\))`/);
    expect(message).not.toContain('listFrom');

    expect(interpret(rewrite).expected).toEqual(expected);
    compare(rewrite);
  });

  test.each([
    // The workarounds of the message.
    acc + 'print(listFrom(map(x => acc()(x), [1, 2])))',
    acc + 'let g = acc()\nlistFrom(map(g, [1, 2]))',
    acc2 + 'let g = acc2()\nreduce([1, 2, 3], g, 0)',
    // The expression selects a function that exists.
    acc + 'let fs = [acc()]\nlistFrom(map(fs[1], [1, 2]))',
    tick + 'let fs = [t]\nlistFrom(map(fs[1], [1, 2]))',
    tick + 'let q = 1\nlistFrom(map(match q { 1 => t\n_ => k => k }, [1, 2]))',
    // The call has no effect, and neither has its function.
    'function mul(a) { k => a * k }\n[map(mul(3), [1, 2]), maxBy([1, 2], mul(-1))]',
    // The function that the call makes changes only a variable around the call.
    'function sums() { (a, b) => do { print(b)\na + b } }\nreduce([1, 2], sums(), 0)',
    'let n = 0\nfunction sums(m) scope { (a, b) => do { n = n + 1\na + m * b } }\n[reduce([1, 2], sums(2), 0), n]',
    acc +
      'let g = acc()\nfunction pick(h) { h }\nreduce([1, 2], pick((a, b) => a + g(b)), 0)',
    // The call changes only its own variables.
    'function pol(cs) { let t = 0\nfor c in cs { t = t + c }\nx => t * x }\nmap(pol([1, 2, 3]), [1, 2])',
    'function pol(cs) { let t = 0\nfunction add(c) { t = t + c\nt }\nfor c in cs { add(c) }\nx => t * x }\nmap(pol([1, 2, 3]), [1, 2])',
    // The function changes an object of the list.
    object +
      'let cs = [C(n: 1), C(n: 2)]\nfunction inc(by) { (a, c: C) => do { c.n = c.n + by\na + c.n } }\nreduce(cs, inc(2), 0)',
    // The function changes another field than the one that holds it.
    'type C = object { n: integer, step: (number) state -> number }\n' +
      'let o = C(n: 0, step: k => k)\no.step = k => do { o.n = o.n + 1\nk * o.n }\n' +
      'listFrom(map(o.step, [1, 2]))',
    // The function changes no variable that the expression reads.
    tick + 'let q = 1\nlistFrom(map(if q > 0 { t } else { k => k }, [1, 2]))',
    // The interpreter evaluates the expression once for these.
    acc + '[indexWhere([1, 1], k => k > 1), length(groupBy([1, 2, 3], acc()))]',
    odd + '[countIf([1, 1, 1], odd()), find([1, 5], odd())]',
  ])('compiles %s', compare);

  test.each([
    'let a = random()',
    'let a = [1, 2, 3, 4, 5, 6, 7, 8] |> random(_)',
  ])('declines when the call draws a random number: %s', (draw) => {
    const noisy = `function noisy() { ${draw}\nk => k * a }\n`;
    for (const body of [
      'listFrom(map(noisy(), [1, 1]))',
      'withRandomSeed(3, listFrom(map(noisy(), [1, 1])))',
    ]) {
      const program = noisy + `let r = ${body}\nr[1] == r[2]`;
      expect(compileEpsil(program, { structured: true }).kind).toBe('declined');
    }
  });
});

// The interpreter stores each string in the Unicode normal form NFC.
describe('two spellings of an accented letter (CE-4631)', () => {
  test('are one string and one key', () => {
    const source =
      'print("e\\u{301}" == "\\u{e9}")\n' +
      'print(length(keys(groupBy(["e\\u{301}", "\\u{e9}"], x => x))))\n42';
    const compiled = compileEpsil(source, { structured: true });
    if (compiled.kind !== 'compiled') throw Error(compiled.message);
    const lines: string[] = [];
    const entry = compiled.program.link({ log: (x) => lines.push(x) });
    expect(entry.run()).toBe(42);
    expect(lines).toEqual(['true', '1']);
    compare(source);
  });

  test('name one entry of a dictionary', () => {
    const source =
      'let g = {}\ng["e\\u{301}"] = 2\nprint(g["\\u{e9}"])\n' +
      'print(counts(["e\\u{301}", "\\u{e9}"]))\n42';
    const compiled = compileEpsil(source, { structured: true });
    if (compiled.kind !== 'compiled') throw Error(compiled.message);
    const lines: string[] = [];
    compiled.program.link({ log: (x) => lines.push(x) }).run();
    expect(lines).toEqual(['2', '{"\u00e9" -> 2}']);
    compare(source);
  });

  test.each([
    'let d = {"e\\u{301}": 1, "\\u{e9}": 2}\nprint(d)\n[d["\\u{e9}"], d["e\\u{301}"], d.\u00e9]',
    'let d = {"e\\u{301}": x => x + 1}\n(d["\\u{e9}"])(2)',
    'let s = "\\u{e9}"\nmatch s {\n"e\\u{301}" => 1\n_ => 2 }',
    'print("e\\u{301}")\n[length("\\u{1112}\\u{1161}\\u{11ab}"), "\\u{212b}" == "\\u{c5}"]',
    // The source holds the letter `e` and the accent.
    '["e\u0301" == "\\u{e9}", "e\\u{301}" < "f", indexOf(["\\u{e9}"], "e\\u{301}")]',
    'print(tally(["e\\u{301}", "\\u{e9}"]))\nunique(["e\\u{301}", "\\u{e9}"])',
    // Two parts join into an accented letter.
    'let a = "e"\nlet b = "\\u{301}"\n["{a}{b}" == "\\u{e9}", length(utf8("{a}{b}"))]',
    'let s = "e"\ns = join(s, "\\u{301}")\n[s == "\\u{e9}", "{s}x" == "\\u{e9}x"]',
    '[reverse("\\u{301}e"), sort("\\u{301}e"), rotateLeft("\\u{301}e", 1)]',
    '[filter("e\\n\\u{301}", c => c != "\\n"), deleteAt("e\\n\\u{301}", 2)]',
    'print(partition("e\\n\\u{301}", c => c != "\\n"))\npermutations("\\u{301}e")',
  ])('agree with the interpreter: %s', compare);
});

test.each([
  'print(append("ab", "c"), insert("ab", 2, "c"))\n[append("ab", "cd"), append("", "c"), insert("ab", -1, "c")]',
  'print(append("ab", "c") == "abc")\n[length(append("ab", "cd")), append("ab", 3)[3]]',
  '[append("ab", "c") is string, append("ab", "c")[1] is character, append("ab", "c")[3] is string]',
  'print(append("abcdefghijkl", "c"))\nlet s = "abcdefghijkl"\nlet t = append(s, "c")\ns = "zz"\nprint(t)\nlength(t)',
  'print(join("abcdefghijkl", ["c"]))\n[join("ab", ["c"]), join(["c"], "ab"), join(append("ab", "c"), "de"), join("ab", "c")]',
])('a string and an element, or a list, give a list: %s', compare);

// A character is one element of a join, and only strings join into a string.
test.each([
  'print(join("ab"[1], "c"))\nprint(join("ab"[1], "ab"[2]))\n42',
  '[join("ab"[1], "c"), join("ab"[1]), join(rest("abc"), "ab"[1]), join("ab", "c")]',
  'join("ab"[1], "ab"[2]) == ["a", "b"]',
  'let c = "ab"[1]\nprint(join(c, "abcdefghijkl"))\njoin(c, "x")',
  'for c in "ab" { print(join(c, "x")) }\n[join(c, "x") for c in "ab"]',
  'print("ab"[1] |> join(_, "x"))\nmap(c => join(c, "x"), "ab")',
  'print(reduce(characters("abc"), join))\nprint(join(...characters("ab")))\n1',
  // The type of a parameter with no written type is the one of a collection.
  'function f(c) { join(c, "x") }\n[f("ab"[1]), f("ab"), f(["ab"])]',
  'function f(c: character) { join(c, "x") }\nf("ab"[1])',
  'let xs = ["ab"[1], "cd"]\n[join(xs[1], xs[2]), join(xs[2], xs[2])]',
  'function join(a, b) { 7 }\njoin("ab"[1], "c")',
])('a character is one element of a join: %s', compare);

test('a result holds a string for each character, and keeps its shape', () => {
  compare('let c = "ab"[1]\n[(c, 1), [c, [c]], c, c is character]');
  const compiled = compileEpsil(
    'let c = "ab"[1]\nlet l = join(c, "x")\n{k: c, l: l, m: l, s: set(c)}',
    { structured: true }
  );
  if (compiled.kind !== 'compiled') throw Error(compiled.message);
  const result = compiled.program.link().run() as Record<string, unknown[]>;
  expect({ ...result, s: [...result.s] }).toEqual({
    k: 'a',
    l: ['a', 'x'],
    m: ['a', 'x'],
    s: ['a'],
  });
  expect('_set' in result.s).toBe(true);
});

test('a record, a variant and a function give a string for each character', () => {
  const run = (source: string) => {
    const compiled = compileEpsil(source, { structured: true });
    if (compiled.kind !== 'compiled') throw Error(compiled.message);
    return compiled.program.link().run();
  };
  const other = 'let z = join([1], [2])\n';
  expect({
    ...(run(
      other + 'type P = record{c: any, n: integer}\nP("ab"[1], 1)'
    ) as object),
  }).toEqual({ c: 'a', n: 1 });
  expect({
    ...(run(
      other + 'type Q = object{c: any, n: integer}\nQ(c: "ab"[1], n: 1)'
    ) as object),
  }).toEqual({ c: 'a', n: 1 });
  const variant = run(
    other + 'type V = one(c: any) | two(c: any)\none("ab"[1])'
  ) as unknown[] & { c: unknown };
  expect([variant[0], variant.c]).toEqual(['a', 'a']);
  const fn = run(other + 'x => ["ab"[1], x]') as (x: number) => unknown;
  expect(fn(3)).toEqual(['a', 3]);
  // A result does not change the values that the function reads.
  const pick = run(
    'let xs = characters("ab")\nn => if n == 1 { xs } else { join(xs[1], "c") }'
  ) as (n: number) => unknown;
  expect([pick(2), pick(1), pick(2)]).toEqual([
    ['a', 'c'],
    ['a', 'b'],
    ['a', 'c'],
  ]);
  // An object that can change is the one that the function changes.
  const { account, deposit } = run(
    other +
      'type A = object{owner: any, balance: number}\n' +
      'let a = A(owner: "ab"[1], balance: 1)\n' +
      '{account: a, deposit: x => do { a.balance = a.balance + x; 0 }}'
  ) as {
    account: { owner: unknown; balance: number };
    deposit: (x: number) => unknown;
  };
  deposit(4);
  expect([account.owner, account.balance]).toEqual(['a', 5]);
  expect(run(other + 'arrayFrom(["ab"[1], "b"])')).toEqual(['a', 'b']);
});

// A join makes the program tell a character from a string everywhere.
test.each([
  '[numberFrom(join("1", "01"), "28"[1])]',
  'let z = join([1], [2])\nstringReplace("banana", regExp("a"), "xy"[1])',
  'let z = join([1], [2])\n[kroneckerDelta("ab"[1], "a"), kroneckerDelta("ab"[1], "b")]',
  'let z = join([1], [2])\nlistFrom("ab"[1])',
  'let z = join([1], [2])\nlet rows = [{x: 1, y: 2}]\nlet r = rows[characters("xy")]\n[r[1].x, r[1].y]',
  'let z = join([1], [2])\ntype B = tuple<length: integer, w: integer>\nB(2, 1).length',
])('a character is accepted where a string is, beside a join: %s', compare);

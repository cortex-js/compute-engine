import assert from 'node:assert/strict';
import { Complex } from 'complex.js';
import { BigDecimal } from '../../../src/big-decimal';
import { ComputeEngine } from '../../../src/compute-engine';
import { hurwitzZetaComplexWithError } from '../../../src/compute-engine/numerics/numeric-complex';
import {
  bigHurwitzZeta,
  bigZeta,
  hurwitzZeta,
  zeta,
} from '../../../src/compute-engine/numerics/special-functions';

// Both the evaluator and the JavaScript runtime use Hurwitz ζ(s, 1) for
// non-real s. The kernel estimates its rounding error and declines values
// it cannot vouch for, including |Im s| above 2π·2048. References are
// mpmath 1.3.0 zeta at the decimal arguments below.
// [Re s, Im s, Re ζ(s), Im ζ(s)]
const answered: [string, string, string, string][] = [
  [
    '0.5',
    '1',
    '0.1439364270771890603243896664837215790356',
    '-0.7220997435316730891261751345803249250132',
  ],
  [
    '0',
    '1',
    '0.00330022368532410287421711421013456597149',
    '-0.418155449141321676689274239843361060836',
  ],
  [
    '2',
    '1',
    '1.150355703254902671742849934744866715573',
    '-0.4375308659196078811175278985928430598672',
  ],
  [
    '1',
    '1',
    '0.582158059752003648199463167914259201878',
    '-0.9268485643308070765364243139175007740535',
  ],
  [
    '3',
    '1',
    '1.107214408431409195625100205775223397678',
    '-0.1482908671781753484907641256686246807941',
  ],
  [
    '-1',
    '1',
    '0.01687615178817486114708383732911144857463',
    '-0.114156480432384751067208866694140639898',
  ],
  [
    '-5.5',
    '1',
    '-0.005872454182014571276827430540517993002803',
    '-0.005932366914551367161392158055114267683224',
  ],
  [
    '0.1',
    '1',
    '0.01436330667081505064151506358725041146671',
    '-0.4713491578768557527205063002999093859506',
  ],
  [
    '0.5',
    '10',
    '1.544895220296752766921495888075972644268',
    '-0.1153364652712733754365914435660597498478',
  ],
  [
    '0',
    '10',
    '1.756468592974962960796653973413552143078',
    '-0.101511985436171168943401907835366020378',
  ],
  [
    '2',
    '10',
    '1.197982500674184607599916761382374211803',
    '-0.07917049172052574727332257320728170568685',
  ],
  [
    '1',
    '10',
    '1.390287313237401426796005098292061847767',
    '-0.1097851530663020569097459799716357238594',
  ],
  [
    '3',
    '10',
    '1.099563904326673101886523288019996275357',
    '-0.04919867321546430395867811470823492599572',
  ],
  [
    '-1',
    '10',
    '2.421605570367597662102762182695811442491',
    '0.0705562925418481370188188348211882250696',
  ],
  [
    '-5.5',
    '10',
    '0.1747973088061261052700831993303636468452',
    '22.68762494204333007949017056792519943087',
  ],
  [
    '0.1',
    '10',
    '1.708807958527751538554015843473955969543',
    '-0.1065788915838205441936156682421614242667',
  ],
  [
    '0.5',
    '50',
    '-0.08171210832097997504819314680222547174054',
    '0.3307921940386612955878152740144968974933',
  ],
  [
    '0',
    '50',
    '-1.471212588625315480729738375850604550875',
    '0.1199802326850745006549307688486771483132',
  ],
  [
    '2',
    '50',
    '0.7739509331566907601823419284566109463018',
    '0.125944715826334196715673961653429038565',
  ],
  [
    '1',
    '50',
    '0.4410387308230939775089699900149944016629',
    '0.2815824550296830109078713071743370861317',
  ],
  [
    '3',
    '50',
    '0.8857531745717822944574547061542948090188',
    '0.04849147639256098559611597821338754702339',
  ],
  [
    '-1',
    '50',
    '-16.565455765358710984007865717489017675',
    '-5.962987531920453722694511441644247477558',
  ],
  [
    '-5.5',
    '50',
    '-169753.5928810789990395992353530503386127',
    '-189989.1553348256252750985183530661152119',
  ],
  [
    '0.1',
    '50',
    '-1.070526578742249468197633923264300929056',
    '0.2066247734219217887624430308235505703208',
  ],
  [
    '0.5',
    '100',
    '2.692619885681324090476096470521590577063',
    '-0.02038602960259816177072685329832152099173',
  ],
  [
    '0',
    '100',
    '6.517210426253010363572763906964361711051',
    '0.1812884253379173564294930857497576014744',
  ],
  [
    '2',
    '100',
    '1.190780408775217015875667762381138783234',
    '-0.0538909593542604583239542937587788810121',
  ],
  [
    '1',
    '100',
    '1.632833506686711866610705049466460175248',
    '-0.068131203841812490101205482141125534705',
  ],
  [
    '3',
    '100',
    '1.095798573414997279759238768681461191508',
    '-0.02846424977922695116103170255771097441273',
  ],
  [
    '-1',
    '100',
    '75.62350395749113877912044392665950222331',
    '3.127587373949360585671351402423452478469',
  ],
  [
    '-5.5',
    '100',
    '16246622.76067280711104832382736419667619',
    '2739070.27846596350955363622952697430058',
  ],
  [
    '0.1',
    '100',
    '5.310050751988319455655781154989718460865',
    '0.1186206317805381538148299557975994404659',
  ],
  [
    '0.5',
    '400',
    '0.04146321761783724064459974215754961744301',
    '0.08910657532392919588887816166425910267263',
  ],
  [
    '0',
    '400',
    '-8.982976090176877952593852934979354627976',
    '5.744397041608209180536921605514662429961',
  ],
  [
    '2',
    '400',
    '1.252615290175661351113858113576747680973',
    '-0.2080629905461625540450963946287618645489',
  ],
  [
    '1',
    '400',
    '1.275968309370455442257823616728669873361',
    '-0.3972076974187894013983310075035553769397',
  ],
  [
    '3',
    '400',
    '1.11779361268867359990592822516027754127',
    '-0.09365535052317693939802501893181017681747',
  ],
  [
    '-1',
    '400',
    '-491.7990579884262955357054850219062991086',
    '417.2991483721878108810613673818032394196',
  ],
  [
    '-5.5',
    '400',
    '-45890417195.78060780558553289498702478598',
    '49019614199.32894847594111023908911420685',
  ],
  [
    '0.1',
    '400',
    '-5.613637168880623501931453438568980326788',
    '3.492310479782394758657199145084694702649',
  ],
  [
    '0.5',
    '1000',
    '0.356334367194396055074402476711029641875',
    '0.9319978312329936651150604327370560741604',
  ],
  [
    '0',
    '1000',
    '-8.463090988518069286712220212589540345107',
    '8.34334485627134245042439507345129226057',
  ],
  [
    '2',
    '1000',
    '0.9532621843464251539191676095154326295965',
    '-0.1107231074605998142921128828863316910138',
  ],
  [
    '1',
    '1000',
    '0.9409368682927533108010138002953008396331',
    '0.04522665207209509908865644410162026276807',
  ],
  [
    '3',
    '1000',
    '0.9661647510345926192443837783764279511942',
    '-0.0779490656952698862666538853954193772019',
  ],
  [
    '-1',
    '1000',
    '-1575.360186804988881255579128173212767445',
    '1109.537965641949463992411461949423061568',
  ],
  [
    '-5.5',
    '1000',
    '-12348778642217.19253780201033054934925171',
    '10464234269066.02157983837895682454067559',
  ],
  [
    '0.1',
    '1000',
    '-4.592886732591019280417159959032092569721',
    '5.31696457539480279440959671029435361181',
  ],
];

// [Re s, Im s] with |Im s| above 2π·2048
const declined: [string, string][] = [
  ['2', '15000'],
  ['20', '15000'],
  ['0.5', '1e5'],
  ['0', '1e5'],
  ['2', '1e5'],
  ['1', '1e5'],
  ['3', '1e5'],
  ['-1', '1e5'],
  ['-5.5', '1e5'],
  ['0.1', '1e5'],
  ['0.5', '1e6'],
  ['0', '1e6'],
  ['2', '1e6'],
  ['1', '1e6'],
  ['3', '1e6'],
  ['-1', '1e6'],
  ['-5.5', '1e6'],
  ['0.1', '1e6'],
];

const one = new Complex(1, 0);

function expectComplexZeta(
  re: number,
  im: number,
  expectedRe: number,
  expectedIm: number,
  tolerance: number
): void {
  const result = hurwitzZetaComplexWithError(new Complex(re, im), one);
  assert(result, 'The complex Hurwitz kernel declined this input');
  const { value } = result;
  expect(
    Math.hypot(value.re - expectedRe, value.im - expectedIm)
  ).toBeLessThan(tolerance);
}

describe('Riemann zeta through the complex Hurwitz kernel', () => {
  test.each(answered)('ζ(%s + %si)', (re, im, zr, zi) => {
    const expectedRe = Number(zr);
    const expectedIm = Number(zi);
    expectComplexZeta(
      Number(re),
      Number(im),
      expectedRe,
      expectedIm,
      1.5e-13 * Math.hypot(expectedRe, expectedIm)
    );
  });

  // CE-1600. mpmath at 80 digits, using the exact binary64 inputs.
  // Near the critical-line zeros the error is absolute.
  test.each([
    [2, 3, 0.7980219851462758, -0.1137443080529385],
    [0.5, 14.134725141734693, 1.166748873893282e-16, -7.32888188372844e-16],
    [0.5, 34, 0.5226419624640036, 1.5954929923401335],
    [-2.5, 3, 0.06876367903364648, 0.13398028393783443],
    [3, -20, 0.9882614847041057, 0.13204479027108088],
    [0.25, 0.5, -0.40208409826939906, -0.5756351564381076],
    [0.5, 5, 0.7018123711656866, 0.2310380083914199],
    [0.5, 21.022039638771555, 2.539976765627033e-16, 1.1327895119492066e-15],
    [0.5, 30, -0.1206422875900437, -0.5836912147637063],
  ])('ζ(%d + %di) at a CE-1600 reference point', (re, im, zr, zi) => {
    expectComplexZeta(re, im, zr, zi, 1e-12 * Math.max(1, Math.hypot(zr, zi)));
  });

  test.each(declined)('declines ζ(%s + %si)', (re, im) => {
    expect(
      hurwitzZetaComplexWithError(new Complex(Number(re), Number(im)), one)
    ).toBeUndefined();
  });
});

describe('Riemann zeta through the real Hurwitz kernel', () => {
  // CE-1600. These inputs take the real kernel even in the complex runner.
  test.each([
    [-2.5, 0.008516928777850331],
    [0, -0.5],
    [2, 1.6449340668482264],
    [0.5, -1.4603545088095868],
  ])('ζ(%d) on the real axis', (input, expected) => {
    expect(Math.abs(hurwitzZeta(input, 1) - expected)).toBeLessThan(1e-12);
  });
});

describe('real machine Zeta accuracy', () => {
  test('machine ζ(3) ≈ 1.2020569031595942 (was 7.1 digits)', () => {
    expect(zeta(3)).toBeCloseTo(1.2020569031595942, 14);
  });

  test('machine ζ(0.5) ≈ -1.4603545088095868 (was 8.3 digits)', () => {
    expect(zeta(0.5)).toBeCloseTo(-1.4603545088095868, 14);
  });

  test('machine ζ(1.5) ≈ 2.612375348685488', () => {
    expect(zeta(1.5)).toBeCloseTo(2.612375348685488, 14);
  });

  test('machine ζ(15) ≈ 1.000030588236307 (was 6.6 digits)', () => {
    expect(zeta(15)).toBeCloseTo(1.000030588236307, 14);
  });

  test('machine ζ(30) ≈ 1.0000000009313275 (was on the wrong side of 1)', () => {
    expect(zeta(30)).toBeCloseTo(1.0000000009313275, 14);
  });

  test('machine ζ(-11) = 691/32760 exactly (DLMF 25.6.3)', () => {
    expect(zeta(-11)).toBeCloseTo(0.021092796092796094, 14);
  });
});

describe('real arbitrary-precision Zeta', () => {
  // The kernel uses the engine's numeric cache and cancellation context.
  const context = new ComputeEngine();
  const precision = 60;
  const evaluate = (s: number) => bigZeta(context, new BigDecimal(s), precision);

  // mpmath at 70 digits for the positive inputs. The nonpositive values are rational.
  test.each<[number, string]>([
    [0, '-0.5'],
    [2, '1.64493406684822643647241516664602518921894990120679843773556'],
    [3, '1.2020569031595942853997381615114499907649862923404988817922'],
    [4, '1.08232323371113819151600369654116790277475095191872690768298'],
    [6, '1.01734306198444913971451792979092052790181749003285356184241'],
    [-1, '-0.08333333333333333333333333333333333333333333333333333333333'],
    [-3, '0.00833333333333333333333333333333333333333333333333333333333'],
  ])('ζ(%d) agrees with the reference to 55 digits', (s, expected) => {
    const reference = new BigDecimal(expected);
    expect(
      evaluate(s).sub(reference).div(reference).abs().lt(new BigDecimal('1e-55'))
    ).toBe(true);
  });

  // At 60 digits, 47 is the largest odd order using the integer recurrence.
  // mpmath references rounded to 60 significant digits.
  test.each<[number, string]>([
    [5, '1.03692775514336992633136548645703416805708091950191281197419'],
    [47, '1.00000000000000710542739521085271287735447995680002274204359'],
    [49, '1.00000000000000177635684357912032747334901440027957015550858'],
  ])('ζ(%d) rounds to the requested precision', (s, expected) => {
    expect(evaluate(s).eq(new BigDecimal(expected))).toBe(true);
  });

  test('ζ(3) rounds to 200 digits', () => {
    const value = bigZeta(context, new BigDecimal(3), 200);
    // mpmath 1.3.0 at 300 digits, rounded to 200.
    const expected =
      '1.2020569031595942853997381615114499907649862923404988817922715553' +
      '418382057863130901864558736093352581461991577952607194184919959986' +
      '732832137763968372079001614539417829493600667191915755222424942439' +
      '616';
    expect(value.eq(new BigDecimal(expected))).toBe(true);
  });

  test('ζ(49) agrees across the decimal and integer summations', () => {
    const high = bigZeta(context, new BigDecimal(49), 200);
    expect(high.toPrecision(precision).eq(evaluate(49))).toBe(true);
  });

  // mpmath references rounded to the requested 60 digits.
  test.each<[number, string]>([
    [0.5, '-1.46035450880958681288949915251529801246722933101258149054289'],
    [1.2, '5.59158244117775077653656319342314327762990324180233109947373'],
    [1.5, '2.61237534868548834334856756792407163057080065240006340757333'],
  ])('ζ(%d) rounds correctly on either side of the pole', (s, expected) => {
    expect(evaluate(s).eq(new BigDecimal(expected))).toBe(true);
  });

  test('a distance below the double range retains the linear term of ζ near zero', () => {
    const s = new BigDecimal('1e-330');
    // ζ(0) = −1/2 and ζ′(0) = −ln(2π)/2. At 350 digits, 20 digits of
    // the slope survive rounding the value before subtracting ζ(0).
    const slope = bigZeta(context, s, 350).add(BigDecimal.HALF).div(s, 20);
    expect(slope.toString()).toBe('-0.91893853320467274178');
  });

  test('Hurwitz ζ(s, 2) agrees with ζ(s) − 1 below the double range', () => {
    const ce = new ComputeEngine();
    ce.precision = 350;
    const s = { num: '1e-330' };
    const got = ce.box(['HurwitzZeta', s, 2]).N().bignumRe!;
    const expected = ce.box(['Zeta', s]).N().bignumRe!.sub(1).toPrecision(350);
    expect(got.eq(expected)).toBe(true);
  });

  test.each([-2, -1_000_000])('ζ(%d) is exactly zero', (s) => {
    expect(evaluate(s).isZero()).toBe(true);
  });

  // At 60 digits the direct sum starts at order 84 (including the guard).
  test.each<[number, string]>([
    [83, '1.00000000000000000000000010339757656912870993284095591745861'],
    [84, '1.00000000000000000000000005169878828456431320410133216635551'],
    [85, '1.00000000000000000000000002584939414228214268127761770845022'],
  ])('ζ(%d) preserves the tail above one', (s, expected) => {
    expect(evaluate(s).eq(new BigDecimal(expected))).toBe(true);
  });

  test('Riemann zeta at 1200 digits retains its last digits', () => {
    const order = new BigDecimal('1.2');
    const value = bigZeta(context, order, 1200).toString();
    // First and last digits of mpmath.zeta(mpf('1.2')), rounded to 1200 digits.
    expect(value.length).toBe(1201);
    expect(value.slice(0, 24)).toBe('5.5915824411777507765365');
    expect(value.slice(-48)).toBe('220641633411541609475783646992848596301620198026');
    const shifted = bigHurwitzZeta(context, order, new BigDecimal('1.25'), 1200);
    expect(shifted).toBeUndefined();
  });

  test('ζ(10⁹) rounds to one', () => {
    expect(evaluate(1e9).eq(BigDecimal.ONE)).toBe(true);
  });
});

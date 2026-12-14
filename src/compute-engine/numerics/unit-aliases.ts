// Only multiples apply to information. In particular dB stays a decibel.
export const INFORMATION_PREFIXES = [
  'k',
  'M',
  'G',
  'T',
  'P',
  'E',
  'Z',
  'Y',
  'R',
  'Q',
] as const;

export const INTERVAL_ALIASES: Readonly<Record<string, string>> = {
  '__proto__': null as never,
  'deltaC': 'deltaK',
  'deltaT': 'deltaK',
  'ΔK': 'deltaK',
  'Δ°C': 'deltaK',
  'Δ°F': 'deltaF',
};

/**
 * Input spellings shared by Epsil and LaTeX. Resolve these only in a
 * unit position. Keep the registry and MathJSON on canonical symbols.
 * A plural is explicit: stripping the final s would change ms into m.
 */
export const UNIT_ALIASES: Readonly<Record<string, string>> = {
  // Prototype-free: `UNIT_ALIASES[w] ?? w` would otherwise hand back
  // `Object.prototype` for the word `__proto__` (`??` does not fire on a
  // non-nullish value) and splice its string coercion into the unit text.
  __proto__: null as never,
  // Length
  inch: 'in',
  inches: 'in',
  foot: 'ft',
  feet: 'ft',
  mile: 'mi',
  miles: 'mi',
  yard: 'yd',
  yards: 'yd',
  meter: 'm',
  meters: 'm',
  metre: 'm',
  metres: 'm',
  centimeter: 'cm',
  centimeters: 'cm',
  centimetre: 'cm',
  centimetres: 'cm',
  kilometer: 'km',
  kilometers: 'km',
  kilometre: 'km',
  kilometres: 'km',
  // Volume
  gallon: 'gal',
  gallons: 'gal',
  quart: 'qt',
  quarts: 'qt',
  pint: 'pt',
  pints: 'pt',
  cups: 'cup',
  l: 'L',
  ml: 'mL',
  liter: 'L',
  liters: 'L',
  litre: 'L',
  litres: 'L',
  // Mass / weight
  ounce: 'oz',
  ounces: 'oz',
  pound: 'lb',
  pounds: 'lb',
  gram: 'g',
  grams: 'g',
  kilogram: 'kg',
  kilograms: 'kg',
  // NO `ton(s)` alias: in US usage a "ton" is the short ton (~907 kg), but
  // the only available symbol `t` is the metric tonne (1000 kg) — mapping it
  // would be a silent 10% error. Inert is better than wrong.
  // Time
  second: 's',
  seconds: 's',
  minute: 'min',
  minutes: 'min',
  hour: 'h',
  hours: 'h',
  day: 'd',
  days: 'd',
  week: 'wk',
  weeks: 'wk',
  // Currency (USD only; see unit-data.ts for why other currencies are omitted)
  dollar: 'USD',
  dollars: 'USD',
  cents: 'cent',
  // Angle
  degree: 'deg',
  degrees: 'deg',
  deltaC: 'deltaK',
  deltaT: 'deltaK',
  byte: 'B',
  bytes: 'B',
  bits: 'bit',
  ...Object.fromEntries(
    INFORMATION_PREFIXES.map((prefix) => [prefix + 'b', prefix + 'bit'])
  ),
  // Compound
  mph: 'mi/h',
  rpm: 'turn/min',
};

/** An alias used as a factor needs parentheses around a quotient:
 * `mph^2` is `(mi/h)^2`. A standalone alias keeps the plain DSL spelling. */
export function unitSpelling(name: string, factor: boolean): string {
  const alias = INTERVAL_ALIASES[name] ?? UNIT_ALIASES[name];
  if (alias === undefined) return name;
  return factor && alias.includes('/') ? `(${alias})` : alias;
}

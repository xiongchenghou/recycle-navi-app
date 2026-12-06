// Wire validation for FIELD measurement v2. This does not replace PC pricing,
// taxation, or the authoritative recorded value with a local calculation.
type Decimal = { n: bigint; s: number };
const invalid = (): never => { throw new TypeError('Invalid FIELD measurement'); };
const pow = (scale: number) => 10n ** BigInt(scale);
function decimal(value: unknown): Decimal {
  if (typeof value !== 'string' || value.length > 128 || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value))
    return invalid();
  const [whole, fraction = ''] = value.split('.');
  return { n: BigInt(whole + fraction), s: fraction.length };
}
function subtract(a: Decimal, b: Decimal): Decimal {
  const s = Math.max(a.s, b.s);
  return { n: a.n * pow(s - a.s) - b.n * pow(s - b.s), s };
}
const halfUp = (n: bigint, denominator: bigint) => (n + denominator / 2n) / denominator;
function decimalText(n: bigint, scale: number): string {
  const digits = n.toString().padStart(scale + 1, '0');
  return scale
    ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}`.replace(/0+$/, '').replace(/\.$/, '')
    : digits;
}
export function verifyFieldFiveMeasurementSource(source: Record<string, unknown>, recordedValue: unknown) {
  if (source.measurementVersion !== 2 || typeof source.unitCode !== 'string' || !source.unitCode) invalid();
  const gross = decimal(source.grossDecimal), tare = decimal(source.tareDecimal),
    rate = decimal(source.dustRateDecimal), deduction = decimal(source.deductionDecimal);
  if (subtract(gross, { n: 999999n, s: 1 }).n > 0n || subtract(rate, { n: 100n, s: 0 }).n > 0n ||
      (source.unitCode !== 'kg' && (tare.n !== 0n || rate.n !== 0n || deduction.n !== 0n))) invalid();
  const base = subtract(gross, tare);
  if (base.n < 0n) invalid();
  // Multiplication by 100 cents cancels the rate's percent denominator.
  const dustCents = halfUp(base.n * rate.n, pow(base.s + rate.s));
  const net = subtract(subtract(base, { n: dustCents, s: 2 }), deduction);
  // Reject even sub-cent over-deduction before the final HALF_UP operation.
  if (net.n < 0n) invalid();
  const netCents = net.s <= 2 ? net.n * pow(2 - net.s) : halfUp(net.n, pow(net.s - 2));
  const netDecimal = decimalText(netCents, 2), dustDecimal = decimalText(dustCents, 2);
  // Number is used only at the final wire Double comparison, never arithmetic.
  if (!Object.is(Number(netDecimal), recordedValue)) invalid();
  return { dustDecimal, netDecimal };
}

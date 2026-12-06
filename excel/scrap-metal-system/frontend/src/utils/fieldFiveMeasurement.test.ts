import { describe, expect, it } from 'vitest';
import { verifyFieldFiveMeasurementSource } from './fieldFiveMeasurement';

describe('FIELD v2 exact wire consistency', () => {
  it.each([
    ['85.2', '5.2', '5', '3.2', '4', '72.8'],
    ['1.41', '0', '50', '0', '0.71', '0.7'],
    ['100', '10', '10', '81', '9', '0'],
  ])('derives dust and net for %s/%s/%s/%s', (gross, tare, rate, deduction, dust, net) => {
    expect(verifyFieldFiveMeasurementSource({
      measurementVersion: 2, unitCode: 'kg', grossDecimal: gross,
      tareDecimal: tare, dustRateDecimal: rate, deductionDecimal: deduction,
    }, Number(net))).toEqual({ dustDecimal: dust, netDecimal: net });
  });
  it('rejects sub-cent over-deduction even when the wire Double would round to zero', () => {
    expect(() => verifyFieldFiveMeasurementSource({
      measurementVersion: 2, unitCode: 'kg', grossDecimal: '100', tareDecimal: '10',
      dustRateDecimal: '10', deductionDecimal: '81.00000000000000000001',
    }, 0)).toThrow();
  });
});

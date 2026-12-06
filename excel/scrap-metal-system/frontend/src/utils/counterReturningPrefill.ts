import type { CounterIdDocumentReading } from '../api/counterAgent';

type Returning = CounterIdDocumentReading['returning'];
type Plate = { region: string; plateClass: string; kana: string; plateNo: string };

/** null means no rescan has started; -1 means upload has started but not returned its ID. */
export function readingBelongsToScan(reading: CounterIdDocumentReading,
  expectedIntakeId: number | null): boolean {
  return expectedIntakeId == null || reading.intakeId === expectedIntakeId;
}

/** A fresh scan may replace a previous prefill, but never a value the customer typed. */
export function returningPhone(current: string, customerTyped: boolean,
  reading: CounterIdDocumentReading): string {
  if (reading.status !== 'DONE' || customerTyped) return current;
  return reading.returning?.phone ?? '';
}

/** PC's current plate wins; historical details only accompany a matching tail. */
export function currentVisitPlate(display: {
  plateRegion?: string; plateClass?: string; plateKana?: string; plateNo?: string;
}, edited: { region?: string; plateClass?: string; kana?: string } | null,
returning: Returning): Plate {
  const samePlate = !display.plateNo || display.plateNo === returning?.plateNo;
  return {
    region: edited?.region ?? display.plateRegion ?? (samePlate ? returning?.plateRegion : null) ?? '',
    plateClass: edited?.plateClass ?? display.plateClass ?? (samePlate ? returning?.plateClass : null) ?? '',
    kana: edited?.kana ?? display.plateKana ?? (samePlate ? returning?.plateKana : null) ?? '',
    plateNo: display.plateNo ?? returning?.plateNo ?? '',
  };
}

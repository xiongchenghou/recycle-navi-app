import { describe, expect, it } from 'vitest';
import type { CounterIdDocumentReading } from '../api/counterAgent';
import { currentVisitPlate, readingBelongsToScan, returningPhone } from './counterReturningPrefill';
import tabletSource from '../pages/CounterTabletPage.tsx?raw';

const read = (phone: string | null): CounterIdDocumentReading => ({
  status: 'DONE', name: '架空 太郎', address: '東京都1-2-3',
  returning: phone == null ? null : {
    phone, companyPhone: null, plateRegion: '品川', plateClass: '300', plateKana: 'あ', plateNo: '8888',
  },
});

describe('returning customer prefill', () => {
  it('brings back a known phone and clears the previous customer for a new unmatched scan', () => {
    expect(returningPhone('', false, read('090-1111-2222'))).toBe('090-1111-2222');
    expect(returningPhone('090-1111-2222', false, read(null))).toBe('');
  });

  it('keeps a customer correction even when the server polls again', () => {
    expect(returningPhone('090-9999-0000', true, read('090-1111-2222'))).toBe('090-9999-0000');
    expect(returningPhone('', true, read('090-1111-2222'))).toBe('');
  });

  it('does not overwrite this visit’s different PC plate with a historical car', () => {
    expect(currentVisitPlate({ plateNo: '1234' }, null, read('1').returning)).toEqual({
      region: '', plateClass: '', kana: '', plateNo: '1234',
    });
    expect(currentVisitPlate({ plateNo: '8888', plateRegion: '横浜' }, null, read('1').returning)).toEqual({
      region: '横浜', plateClass: '300', kana: 'あ', plateNo: '8888',
    });
  });

  it('connects both the OCR completion and reload poll to the visible phone and plate', () => {
    expect(tabletSource).toContain('adoptReturning(result)');
    expect(tabletSource).toContain('adoptReturning(idDocument)');
    expect(tabletSource).toContain('readingBelongsToScan(idDocument, expectedIntakeId.current)');
    expect(tabletSource).toMatch(/onUploaded:\s*\(intakeId\)\s*=>\s*\{\s*expectedIntakeId\.current\s*=\s*intakeId;/);
    expect(tabletSource).toContain("prev === 'READING' || prev === 'WAITING_STAFF' ? 'IDLE' : prev");
    expect(tabletSource).toContain('currentVisitPlate(display, null, quick ? null : returningPlate)');
  });

  it('ignores old scan A but accepts late DONE from new scan B after timeout', () => {
    const old = { ...read('090-1111-2222'), intakeId: 7 };
    const late = { ...read('090-3333-4444'), intakeId: 8 };
    expect(readingBelongsToScan(old, -1)).toBe(false);
    expect(readingBelongsToScan(old, 8)).toBe(false);
    expect(readingBelongsToScan(late, 8)).toBe(true);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { fieldDeviceKeyFor, forceEndFieldWork } from './fieldForceEnd';

const storage = (entries: Record<string, string>) => {
  const keys = Object.keys(entries);
  return { length: keys.length, key: (i: number) => keys[i] ?? null, getItem: (k: string) => entries[k] ?? null };
};
const rejects = (status: number, code: string) =>
  vi.fn().mockRejectedValue({ response: { status, data: { error: { code } } } });

describe('管理者の強制削除（結果の分類）', () => {
  it('成功は ended、もう終わっている（ALREADY_FINAL）も ended', async () => {
    expect(await forceEndFieldWork('d', 'w', { adminEnd: vi.fn().mockResolvedValue({ ended: true }) })).toBe('ended');
    expect(await forceEndFieldWork('d', 'w', { adminEnd: rejects(409, 'ALREADY_FINAL') })).toBe('ended');
  });
  it('伝票に結び付いていれば hasSlip、それ以外（403 など）は failed', async () => {
    expect(await forceEndFieldWork('d', 'w', { adminEnd: rejects(409, 'WORK_HAS_ASSOCIATIONS') })).toBe('hasSlip');
    expect(await forceEndFieldWork('d', 'w', { adminEnd: rejects(403, 'ADMIN_REQUIRED') })).toBe('failed');
    expect(await forceEndFieldWork('d', 'w', { adminEnd: vi.fn().mockRejectedValue(new Error('net')) })).toBe('failed');
  });
});

describe('fieldDeviceKeyFor', () => {
  const s = storage({
    'field-viewer/1:7:LIVE:shift-a': JSON.stringify({ deviceKey: 'dev-a' }),
    'field-viewer/1:8:LIVE:shift-a': JSON.stringify({ deviceKey: 'other-actor' }),
    'unrelated': 'x',
  });
  it('操作員と班次が合う登録だけを返す', () => {
    expect(fieldDeviceKeyFor(7, 'shift-a', s)).toBe('dev-a');
    expect(fieldDeviceKeyFor(7, 'shift-b', s)).toBeNull();
    expect(fieldDeviceKeyFor(null, 'shift-a', s)).toBeNull();
  });
});

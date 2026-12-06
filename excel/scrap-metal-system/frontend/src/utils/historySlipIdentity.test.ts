import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Customer, CustomerDetail, Slip } from '../types';
import { resolveHistorySlipIdentity } from './historySlipIdentity';

const api = vi.hoisted(() => ({ getById: vi.fn(), searchByPlateExact: vi.fn() }));
vi.mock('../api/customers', () => ({ customerApi: api }));
const A: Customer = { id: 1, name: '青葉', plateNo: '1234', region: '相模', plateRegion: '相模', plateClass: '400', plateKana: 'あ', features: '' };
const B: Customer = { ...A, id: 2, name: '北斗', plateClass: '500', plateKana: 'い' };
const slip = { id: 19, customerId: 2, customerName: '北斗', plateNo: '1234', region: '相模' } as Slip;
beforeEach(() => { vi.resetAllMocks(); api.getById.mockResolvedValue({ data: B }); api.searchByPlateExact.mockResolvedValue({ data: [A, B] }); });

describe('history identity recovery', () => {
  it('uses the recorded ID rather than the first same-tail customer', async () => {
    expect(await resolveHistorySlipIdentity(slip)).toMatchObject({ customerId: 2, plateClass: '500', plateKana: 'い' });
    expect(api.getById).toHaveBeenCalledWith(2);
    expect(api.searchByPlateExact).not.toHaveBeenCalled();
  });
  it('does not reuse an unrelated open customer detail', async () => {
    expect(await resolveHistorySlipIdentity(slip, A as CustomerDetail)).toMatchObject({ customerId: 2, plateClass: '500' });
    expect(api.getById).toHaveBeenCalledWith(2);
  });
  it('retains snapshot parts when the identified customer now uses another vehicle', async () => {
    api.getById.mockResolvedValue({ data: { ...B, plateNo: '5678' } });
    expect(await resolveHistorySlipIdentity(slip)).toMatchObject({ customerId: 2, plateNo: '1234', plateClass: '', plateKana: '' });
  });
  it('does not replace a partial snapshot with conflicting current plate data', async () => {
    expect(await resolveHistorySlipIdentity({ ...slip, plateClass: '300' })).toMatchObject({ customerId: 2, plateClass: '300', plateKana: '' });
  });
  it('does not need another lookup for a complete identified snapshot', async () => {
    const complete = { ...slip, plateRegion: '品川', plateClass: '300', plateKana: 'う' };
    expect(await resolveHistorySlipIdentity(complete)).toMatchObject({ customerId: 2, plateRegion: '品川', plateClass: '300', plateKana: 'う' });
    expect(api.getById).not.toHaveBeenCalled();
  });
  it('keeps a known ID on a failed read and never falls back to candidates', async () => {
    api.getById.mockRejectedValue(new Error('offline'));
    expect(await resolveHistorySlipIdentity(slip)).toMatchObject({ customerId: 2, plateClass: '' });
    expect(api.searchByPlateExact).not.toHaveBeenCalled();
  });
  it('resolves an absent ID only from one exact name and compatible complete plate candidate', async () => {
    expect(await resolveHistorySlipIdentity({ ...slip, customerId: undefined })).toMatchObject({ customerId: 2, plateClass: '500' });
  });
  it('leaves ambiguous same-name, same-tail candidates unassigned', async () => {
    api.searchByPlateExact.mockResolvedValue({ data: [B, { ...B, id: 3, plateKana: 'う' }] });
    expect((await resolveHistorySlipIdentity({ ...slip, customerId: undefined })).customerId).toBeUndefined();
    expect(await resolveHistorySlipIdentity({ ...slip, customerId: undefined, plateKana: 'い' })).toMatchObject({ customerId: 2 });
  });
  it('does not treat a fuzzy name or different plate as an identity match', async () => {
    api.searchByPlateExact.mockResolvedValue({ data: [{ ...B, name: '北斗金属' }, { ...B, id: 3, plateNo: '1235' }] });
    expect((await resolveHistorySlipIdentity({ ...slip, customerId: undefined })).customerId).toBeUndefined();
  });
});

/**
 * コピーは「今日の伝票」を作る（大王裁定 2026-09-16 Q5・草図 S9）。
 *
 * 編集は当時の控えのまま（伝票は不可変の記録）。コピーは新しい取引なので、
 * 顧客が改名・換車していたら<b>今日の主档</b>で作る —— でないと今日の紙に旧車号が出る。
 */
describe('copy mode — 今日の主档で作る', () => {
  it('takes the current name and plate when the master moved on', async () => {
    api.getById.mockResolvedValue({ data: { ...B, name: '北斗商店', plateNo: '5678', plateClass: '500', plateKana: 'い' } });
    const identity = await resolveHistorySlipIdentity(slip, null, 'copy');
    expect(identity).toMatchObject({ customerId: 2, customerName: '北斗商店', plateNo: '5678', plateClass: '500', plateKana: 'い' });
  });

  it('reports what changed so the screen can say it once', async () => {
    api.getById.mockResolvedValue({ data: { ...B, name: '北斗商店', plateNo: '5678' } });
    const identity = await resolveHistorySlipIdentity(slip, null, 'copy');
    expect(identity.changedFromSnapshot).toEqual({ customerName: '北斗', plateNo: '1234' });
  });

  it('says nothing changed when the master still matches the snapshot', async () => {
    const identity = await resolveHistorySlipIdentity(slip, null, 'copy');
    expect(identity).toMatchObject({ customerId: 2, customerName: '北斗', plateNo: '1234' });
    expect(identity.changedFromSnapshot).toBeUndefined();
  });

  it('keeps the snapshot when the customer cannot be read (never invents today)', async () => {
    api.getById.mockRejectedValue(new Error('offline'));
    const identity = await resolveHistorySlipIdentity(slip, null, 'copy');
    expect(identity).toMatchObject({ customerId: 2, customerName: '北斗', plateNo: '1234' });
    expect(identity.changedFromSnapshot).toBeUndefined();
  });

  it('leaves an unidentified old slip exactly as edit mode does', async () => {
    api.searchByPlateExact.mockResolvedValue({ data: [B, { ...B, id: 3, plateKana: 'う' }] });
    const identity = await resolveHistorySlipIdentity({ ...slip, customerId: undefined }, null, 'copy');
    expect(identity.customerId).toBeUndefined();
    expect(identity.customerName).toBe('北斗');
  });

  it('edit mode never takes the current name or plate', async () => {
    api.getById.mockResolvedValue({ data: { ...B, name: '北斗商店', plateNo: '5678' } });
    const identity = await resolveHistorySlipIdentity(slip, null, 'edit');
    expect(identity).toMatchObject({ customerName: '北斗', plateNo: '1234' });
    expect(identity.changedFromSnapshot).toBeUndefined();
  });
});

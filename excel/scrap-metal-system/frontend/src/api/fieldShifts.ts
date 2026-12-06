import client from './client';
import { fieldSharedWorkApi } from './fieldSharedWork';
import type { FieldMode, FieldShift } from '../utils/fieldSharedWorkSnapshot';

/**
 * 内場 PC から外場の「シフト」（= 外場端末が入力する 6 桁の連接コード）を開閉する。
 * 後端 `FieldShiftController`（ADMIN | OPERATOR）の POST /field-shifts と POST /field-shifts/{id}/close。
 * 開くのは**冪等**: 同じ種別のシフトが既に開いていれば、それを（コードごと）そのまま返す。
 * 一覧（GET）はコードを返さないので、コードを見直すときもこの POST を呼ぶ。
 */
/** code が null＝「未登録の端末を通さない」がオンの営業の班（登録済みの端末は「営業開始」だけでつながる・6 桁は出さない・V164） */
export type OpenedShift = { shiftId: string; mode: FieldMode; code: string | null };

/** 失敗の HTTP 状態（通信できなかった・形が違うときは 0）。 */
export class FieldShiftHttpError extends Error {
  constructor(readonly status: number) {
    super(`field shift request failed: ${status}`);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function statusOf(error: unknown): number {
  const status = (error as { response?: { status?: unknown } })?.response?.status;
  return typeof status === 'number' ? status : 0;
}

export function decodeOpenedShift(body: unknown): OpenedShift {
  const o = body as { id?: unknown; mode?: unknown; code?: unknown } | null;
  if (
    !o || typeof o !== 'object'
    || typeof o.id !== 'string' || !UUID.test(o.id)
    || (o.mode !== 'LIVE' && o.mode !== 'TEST')
    || !(typeof o.code === 'string' ? /^\d{6}$/.test(o.code) : (o.code === undefined || o.code === null) && o.mode === 'LIVE')
  ) {
    throw new FieldShiftHttpError(0);
  }
  return { shiftId: o.id, mode: o.mode, code: typeof o.code === 'string' ? o.code : null };
}

export interface FieldShiftApi {
  list: (signal: AbortSignal) => Promise<FieldShift[]>;
  open: (mode: FieldMode) => Promise<OpenedShift>;
  close: (shiftId: string) => Promise<void>;
}

export const fieldShiftApi: FieldShiftApi = {
  list: async (signal) => {
    try {
      return (await fieldSharedWorkApi.shifts(null, signal)).items;
    } catch (e) {
      throw e instanceof FieldShiftHttpError ? e : new FieldShiftHttpError(statusOf(e));
    }
  },
  open: async (mode) => {
    let res;
    try {
      res = await client.post('/field-shifts', { mode }, { timeout: 15000 });
    } catch (e) {
      throw new FieldShiftHttpError(statusOf(e));
    }
    return decodeOpenedShift(res.data);
  },
  close: async (shiftId) => {
    if (!UUID.test(shiftId)) throw new FieldShiftHttpError(0);
    try {
      await client.post(`/field-shifts/${shiftId}/close`, undefined, { timeout: 15000 });
    } catch (e) {
      throw new FieldShiftHttpError(statusOf(e));
    }
  },
};

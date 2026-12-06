import type { CounterStep } from '../api/counter';
import type { TranslationKey } from '../i18n';
import { counterStepKey } from './counterStrip';

/**
 * 設定→受付端末の「この端末をいま何が押さえているか」（BOARD #41・Q-20260926-06）。
 * 判断は JSX に書かない —— この頁に描画試験は薄い。
 */
export interface CounterDeviceOccupancyDto {
  live?: {
    sessionId?: string;
    plateNo?: string | null;
    operatorName?: string | null;
    step?: CounterStep | null;
    status?: string | null;
    /** 時間帯の無い JST */
    since?: string | null;
  } | null;
  suspendedCount?: number;
  /** 客が確認した画面が iPad に出たまま（買取は受付が COMPLETED なので live に載らない） */
  resident?: { sessionId?: string; plateNo?: string | null; confirmedAt?: string | null } | null;
}

export type OccupancyFace =
  /** 何も押さえていない。一時中断も無い → 強制解放の釦は出さない（押しても何も起きない） */
  | { kind: 'FREE' }
  | {
      kind: 'HELD';
      /** 接客中の 1 件（無ければ一時中断だけ残っている） */
      live: null | {
        plateNo: string | null;
        operatorName: string | null;
        stepKey: TranslationKey | null;
        sinceMinutes: number | null;
      };
      suspendedCount: number;
      /** 確認済みの画面が出たまま（次の客を渡せない） */
      resident: null | { plateNo: string | null; minutes: number | null };
    };

function minutesSince(value: string | null | undefined, now: Date): number | null {
  if (!value) return null;
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(value);
  const ms = new Date(hasZone ? value : `${value}+09:00`).getTime();
  if (Number.isNaN(ms)) return null;
  return Math.max(0, Math.floor((now.getTime() - ms) / 60_000));
}

export function resolveOccupancyFace(dto: CounterDeviceOccupancyDto | null | undefined, now: Date): OccupancyFace {
  const suspendedCount = Math.max(0, dto?.suspendedCount ?? 0);
  const live = dto?.live ?? null;
  const resident = dto?.resident ?? null;
  if (!live && !resident && suspendedCount === 0) return { kind: 'FREE' };
  return {
    kind: 'HELD',
    live: live ? {
      plateNo: live.plateNo ?? null,
      operatorName: live.operatorName ?? null,
      stepKey: counterStepKey(live.step ?? null),
      sinceMinutes: minutesSince(live.since, now),
    } : null,
    suspendedCount,
    resident: resident ? { plateNo: resident.plateNo ?? null, minutes: minutesSince(resident.confirmedAt, now) } : null,
  };
}

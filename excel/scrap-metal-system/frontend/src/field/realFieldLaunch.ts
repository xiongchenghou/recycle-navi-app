/**
 * 外場の上線前 3 口（後端 FieldLaunchController・規約 field-launch/1・大王 10-18 上線前の 4 件 ②③④）。
 * 外場メモ（remark）・作業ごとの付帯事実（extras：メモ・内場の戻し・印刷済み）・按日期の履歴（history）。
 *
 * 作業の読み書き（規約 protocol/*.mjs）とは別の口なので、写しの .mjs は触らずここで fetch する。
 * 鍵（X-Field-Key）と deviceKey は配対の受領書（field-join/1）から。読むだけの口なので、失敗は呼び手が「無かった」扱いにできる。
 */

import { GARBAGE_PRODUCT_ID } from '../utils/fieldSharedWorkSnapshot';

export const FIELD_LAUNCH_WIRE = 'field-launch/1';

/** 外場の端末がした分（読取 id／行 id）。extras.byField */
export type FieldByField = { written: string[]; busyLines: string[]; deleted: string[] };

export type FieldLaunchExtra = {
  workId: string;
  lifecycle: string;
  atCursor: { epoch: number; seq: number };
  fieldStatus: string | null;
  remark: { text: string; version: number; updatedAtMs: number } | null;
  /**
   * 開いている戻し（内場が「外場へ戻す」・外場の再送信／内場の取消／印刷で閉じる）。
   * fieldTouched: 戻した後に外場が直し始めた（保存した・いま行を借りている）＝もう取り消せない（大王 10-22）。旧い後端は無い
   */
  returned: { returnId: string; returnedAtMs: number; fieldTouched?: boolean } | null;
  /**
   * printedSeen: 戻したまま強制印刷したとき PC が取り込んでいた外場の位置（V164）。
   * これより後の外場の直しだけが伝票に入っていない。null／無い（旧い後端・旧い PC）＝分からない（戻した後の直しを全部数える）
   */
  lastReturn: { returnId: string; returnedAtMs: number; endedKind: string; endedAtMs: number; printedSeen?: { epoch: number; seq: number } | null } | null;
  /** forcedAtMs: 強制印刷の伝票に刷った時刻（紙・PC の帯と同じ）。強制印刷でない・旧い後端は無い */
  printed: { slipId: number; slipNo: number | null; printedAtMs: number; forcedAtMs?: number | null; voided?: boolean } | null;
  /** 最後に「送信」した時刻（D 草稿 v5: 送信から 20 分の目安）。未送信・旧い後端は null／無い */
  sentAtMs?: number | null;
  /**
   * 消した事実（D 草稿 v5）。FIELD＝外場が削除／ADMIN＝内場の管理者が強制終了／OFFICE＝戻した札を PC が「この来場を終わらせる」（10-24）。by＝端末名または操作員名（引けなければ null）。
   * 「同じ荷」で閉じた・消していない・旧い後端は null／無い
   */
  deleted?: { kind: 'FIELD' | 'ADMIN' | 'OFFICE'; atMs: number; by: string | null } | null;
  /** 内場（PC）がこの来場のタブを開いた（V147 の登録・取り消せない事実）。旧い後端は無い */
  pcOpened?: boolean;
  /** 内場（PC）のタブの客の名（名前だけ・任務 3）。無い＝客が空か旧い後端（外場は何も出さない） */
  customerLabel?: string | null;
  /** PC＝内場が「外場へ回す」で作った来場（STAFF が作った）／FIELD＝外場で作った。旧い後端は無い（＝FIELD） */
  origin?: 'PC' | 'FIELD';
  /**
   * 同時編集の「誰が」（大王 11-10 卡答 A）。外場の端末がした分だけ: 最後に値を書いた読取／いま触っている行（借り→札）／消した読取。
   * 入っていない＝内場（PC）。旧い後端は無い（＝全部内場として出す・今までどおり）
   */
  byField?: FieldByField | null;
};

/** closedSameLoad＝内場が「今日の No.x と同じ荷」で閉じた（伝票にならない・大王 10-20） */
export type FieldHistoryOutcome = 'printed' | 'closedSameLoad' | 'ended' | 'discarded' | 'returned' | 'sent' | 'weighing';

export type FieldLaunchHistoryItem = FieldLaunchExtra & {
  callDate: string;
  callNumber: number;
  plate: { number: string; region?: string | null; class?: string | null; kana?: string | null } | null;
  createdAtMs: number;
  outcome: FieldHistoryOutcome;
  /** closedSameLoad のときの伝票番号（それ以外は null・旧い後端には無い） */
  closedSlipNo?: number | null;
  lines: { lineId: string; readings: { readingId: string; inputs: Record<string, string>; recordedDecimal: string | null; unitCode: string | null }[] }[];
};

export type FieldLaunchClient = {
  remark(workId: string, text: string): Promise<FieldLaunchExtra>;
  extras(workIds: string[]): Promise<FieldLaunchExtra[]>;
  /** その日の全部（後端は 1 回 300 件まで・next の札で続きを読む）。FIELD_HISTORY_MAX_PAGES 回で打ち切ったら truncated */
  history(date: string): Promise<{ date: string; items: FieldLaunchHistoryItem[]; truncated: boolean }>;
  /**
   * 行の「いま触っている」札（#1478・TTL 60 秒）。版・柵を動かさない。投げない —— 届かなくても書き込みは版で守られる。
   * 後端が #1478 より古い（404）でも黙る（札が出ないだけ）
   */
  presence(workId: string, lineId: string, action: 'enter' | 'renew' | 'leave'): Promise<void>;
};

export class FieldLaunchError extends Error {
  constructor(public readonly code: string, public readonly status: number) {
    super(code);
  }
}

/** 履歴の続きを読む上限（300 件 × 20 回＝1 日 6000 来場） */
export const FIELD_HISTORY_MAX_PAGES = 20;

/** 1 回に問える作業の数（後端 EXTRAS_MAX） */
export const FIELD_EXTRAS_MAX = 100;

export function createFieldLaunchClient(deps: {
  apiBaseUrl: string;
  fetchImpl: typeof fetch;
  /** 配対の受領書（まだ配対していなければ null） */
  receipt: () => { credential: string; deviceKey: string } | null;
}): FieldLaunchClient {
  const api = new URL(deps.apiBaseUrl).origin;
  async function post<T>(route: 'remark' | 'extras' | 'history', kind: string, extra: Record<string, unknown>): Promise<T> {
    const bound = deps.receipt();
    if (!bound) throw new FieldLaunchError('FIELD_NOT_PAIRED', 0);
    let response: Response;
    try {
      response = await deps.fetchImpl(`${api}/api/field-agent/shared-work/${route}`, {
        // POST に cache: 'no-store' を付けない（Chromium が CORS の事前確認を毎回送る・fieldKernelHttpPorts.mjs 参照）
        method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Field-Key': bound.credential },
        body: JSON.stringify({ wireVersion: FIELD_LAUNCH_WIRE, deviceKey: bound.deviceKey, ...extra }),
      });
    } catch {
      throw new FieldLaunchError('FIELD_REQUEST_UNKNOWN', 0);
    }
    const text = await response.text().catch(() => '');
    let parsed: { wireVersion?: unknown; kind?: unknown; result?: unknown; error?: { code?: unknown } } | null = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
    if (response.status !== 200) {
      const code = typeof parsed?.error?.code === 'string' ? parsed.error.code : 'FIELD_HTTP_REJECTED';
      throw new FieldLaunchError(code, response.status);
    }
    if (!parsed || parsed.wireVersion !== FIELD_LAUNCH_WIRE || parsed.kind !== kind || typeof parsed.result !== 'object' || parsed.result === null) {
      throw new FieldLaunchError('FIELD_LAUNCH_INVALID', response.status);
    }
    return parsed.result as T;
  }
  return {
    async presence(workId, lineId, action) {
      const bound = deps.receipt();
      if (!bound) return;
      try {
        await deps.fetchImpl(`${api}/api/field-agent/shared-work/presence`, {
          method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Field-Key': bound.credential },
          body: JSON.stringify({ deviceKey: bound.deviceKey, workId, lineId, action }),
        });
      } catch { /* 札だけ: 届かなくてもよい */ }
    },
    remark: (workId, text) => post<FieldLaunchExtra>('remark', 'remark', { workId, text }),
    async extras(workIds) {
      const out: FieldLaunchExtra[] = [];
      for (let i = 0; i < workIds.length; i += FIELD_EXTRAS_MAX) {
        const r = await post<{ items: FieldLaunchExtra[] }>('extras', 'extras', { workIds: workIds.slice(i, i + FIELD_EXTRAS_MAX) });
        out.push(...r.items);
      }
      return out;
    },
    async history(date) {
      const items: FieldLaunchHistoryItem[] = [];
      let after: string | null = null;
      for (let page = 0; page < FIELD_HISTORY_MAX_PAGES; page++) {
        const r: { date: string; items: FieldLaunchHistoryItem[]; next?: string | null } =
          await post('history', 'history', after === null ? { date } : { date, after });
        items.push(...r.items);
        if (typeof r.next !== 'string') return { date: r.date, items, truncated: false };
        after = r.next;
      }
      return { date, items, truncated: true };
    },
  };
}

/** 正味の合計（kg の読取だけ・小数の文字列を足す）と読取の件数 —— 履歴の 1 行。ゴミは明細の合計と同じく数えない（裁定 166） */
export function historyTotals(item: FieldLaunchHistoryItem): { count: number; net: number } {
  let count = 0, net = 0;
  for (const line of item.lines) for (const r of line.readings) {
    if (r.inputs.itemId === GARBAGE_PRODUCT_ID) continue;
    count++;
    if (r.recordedDecimal !== null && (r.unitCode ?? 'kg') === 'kg') net += Number(r.recordedDecimal);
  }
  return { count, net: Math.round(net * 100) / 100 };
}

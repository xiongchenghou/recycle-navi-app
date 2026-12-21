/**
 * 後端 `/api` への通信。認証は Web と同じ JWT（本人の login_code＋パスワード・裁定）。
 * 401 は「ログインし直し」に倒す（黙って再試行しない）。
 */
import type { ScaleBoth } from './scale';
import { GATEWAY_DOWN } from './reach';
import type { Change, LastChanged } from './pull';
import type { WebSlip } from './webPull';
import type { CandHit } from './candRow';
import type { SyncRequest, SyncResult } from './saleLedger';

/** 拉回の通信の待ちの上限（5 秒ごとの拉回が溜まらないように） */
function pullLimit(ms = 8_000): AbortSignal {
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public body?: unknown) { super(message); }
}

/** 後端 AuthDTO.LoginResponse と同じ形（名前の欄は operatorName） */
export interface Session { token: string; operatorName: string; role: string; operatorId: number; mustChangePassword?: boolean; /** 面板で入力したログイン ID（応答には無い）。選品窓の本機設定の鍵に要る */ loginCode?: string }

/** onReach: 通信のたびに「後端から返事が来たか」を知らせる（接続中／離線の表示はこれだけで決める・reach.ts） */
export interface HistorySlip {
  id?: number | null; slipNo?: number | null; transactionDate?: string | null; slipType?: string | null; status?: string | null;
  totalAmount?: number | null; totalNetWeight?: number | null; items?: Array<{ productName?: string | null }> | null;
}

export function createApi(base: string, getToken: () => string | undefined, fetchImpl: typeof fetch = fetch, onReach?: (ok: boolean) => void) {
  async function send(path: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    const token = getToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    let res: Response;
    try {
      res = await fetchImpl(base + path, { ...init, headers });
    } catch (e) {
      // 自分で止めた通信（秤の待ちの取り消し）は網の状態と関係ない
      if (!(init.signal?.aborted || (e as Error)?.name === 'AbortError')) onReach?.(false);
      throw e;
    }
    onReach?.(!GATEWAY_DOWN.has(res.status));
    return res;
  }

  async function call<T>(path: string, init: RequestInit & { blob?: boolean } = {}): Promise<T> {
    const res = await send(path, init);
    if (!res.ok) {
      let body: unknown;
      try { body = await res.json(); } catch { body = undefined; }
      const msg = (body as { error?: string; message?: string } | undefined);
      throw new ApiError(res.status, msg?.message || msg?.error || `HTTP ${res.status}`, body);
    }
    if (init.blob) return (await res.blob()) as T;
    return (await res.json()) as T;
  }

  return {
    /** 後端に届くかだけ確かめる（未同期が無くて何も送らない間も、表示を本当のことにするため）。401 でもログインし直しにはしない */
    ping: async (): Promise<boolean> => {
      try {
        const r = await send('/scale/status', {});
        return !GATEWAY_DOWN.has(r.status);
      } catch {
        return false;
      }
    },
    login: (loginCode: string, password: string) =>
      call<Session>('/auth/login', { method: 'POST', body: JSON.stringify({ loginCode, password }) }),
    products: () => call<Array<{ id: number; name: string; unitPrice: number; salePrice?: number | null; dustRate: number; sortOrder?: number; category?: string | null }>>('/products'),
    /** 前回売値（品目ごとの最新の販売単価・税抜・客を問わない）。Web の販売と同じ参照 */
    salePriceRefs: () => call<Array<{ productName: string; unitPrice: number }>>('/slips/sale-price-references'),
    /** 大秤の今の姿（待たない） */
    scaleStatus: (signal?: AbortSignal) => call<ScaleBoth>('/scale/status', { signal }),
    /** 姿が変わるまで後端が最大 25 秒待つ。35 秒で諦める */
    scaleWait: (after: string, signal?: AbortSignal) => {
      const c = new AbortController();
      const t = setTimeout(() => c.abort(), 35_000);
      signal?.addEventListener('abort', () => c.abort(), { once: true });
      return call<ScaleBoth>('/scale/wait', { method: 'POST', body: JSON.stringify({ after }), signal: c.signal }).finally(() => clearTimeout(t));
    },
    /** 取り入れ（判定は後端: 安定・2 秒以内・一度だけ・切り下げ）。mode JUST_LEFT＝車が下りた直後の安定値 */
    scaleTake: (body: { source: 'truck'; seq: number; targetRef: string; targetRow: number; targetField: 'gross' | 'tare'; mode?: 'JUST_LEFT' }) =>
      call<{ ok: boolean; code: string; value: number | null; seq: number | null }>('/scale/take', { method: 'POST', body: JSON.stringify(body) }),
    /** 取った読み値を欄から消した → もう一度取れるように返す */
    scaleDiscard: (seq: number) => call<{ ok: boolean; released: boolean }>('/scale/discard', { method: 'POST', body: JSON.stringify({ source: 'truck', seq }) }),
    /** 断網用の手元名簿（全員・車号つき） */
    customersAll: () => call<Array<{ id: number; name: string; plateNo?: string; region?: string; salesTaxRate?: number | null; corporate?: boolean | null; isSalesPartner?: boolean | null; hasSales?: boolean | null }>>('/customers'),
    /** 証件の写しの無い客の id（顧客管理と同じ口・CustomerDataStatusSql。断網の候補の「証件未登録」用・roster.ts）。500 件ずつ全頁 */
    customersIdImageMissing: async () => {
      const ids = new Set<number>();
      // 絞り込みは /customers/search だけ（GET /customers は statusIdImage を黙って無視して全員を返す: 2026-11-19 実後端で判明）。
      // 1 頁目で人数も取り、「件数＝写し無しの人数」でなければ使わない（全員に印が付くのを防ぐ）
      for (let page = 1, pages = 1; page <= pages && page <= 200; page++) {
        const r = await call<{ list: Array<{ id: number }>; totalPages: number; total?: number; statusCounts?: { idImage?: { missing?: number } } }>(
          `/customers/search?page=${page}&size=500&statusIdImage=MISSING${page === 1 ? '&statusCounts=true' : ''}`);
        if (page === 1 && (r.statusCounts?.idImage?.missing == null || Number(r.total) !== r.statusCounts.idImage.missing)) {
          throw new Error('証件の写しの絞り込みが後端で効いていません（印は前の名簿のまま）');
        }
        for (const c of r.list ?? []) ids.add(c.id);
        pages = Number(r.totalPages) || 0;
      }
      return ids;
    },
    /** このお客様の最近（大窗口の空いた所・表示だけ）。Web の開単画面の履歴パネルと同じ口（JWT のみ・OPERATOR 可）。作廃は後端で除く */
    customerHistory: (id: number, cap = 12) =>
      call<{ slips: HistorySlip[] }>(`/customers/${id}/history?includeVoid=false&cap=${cap}`),
    /** 名前で探す（Web 開単の名前検索と同じ口: slipCandidates＝証件の無い個人を後端が外す・裁定 107） */
    customersSearch: (q: string, signal?: AbortSignal) =>
      call<{ data: CandHit[]; totalCount: number }>(
        `/customers/search?q=${encodeURIComponent(q)}&page=0&size=20&slipCandidates=true`, { signal }),
    /** 開単の車号候補（Web と同じ口: slipCandidates＝証件画像の無い個人を後端が外す・裁定 107／その車号で切った客も出る・187） */
    customersByPlate: (plateNo: string) =>
      call<CandHit[]>(
        `/customers/by-plate-exact?plateNo=${encodeURIComponent(plateNo)}&slipCandidates=true`),
    /** 番号はサーバーだけが振る（① 53aa2faea）: 有網は slip.slipNo=null、断網の補発は provisionalNo（と deviceId）。7 行超も後端が続き伝票に切る。応答 slips は枚ごと */
    /** 断網中に本地で刷った伝票は local（localPrintedAt＝JST・時差なし）→ 後端が全枚を PRINTED に（① d5cfe736b） */
    /** signal: 有網の開単は待ち時間を切って仮番に倒す（openSlip.ts） */
    createSlip: (clientId: string, slip: unknown, _unused?: undefined, prov?: { provisionalNo: string; deviceId?: string }, local?: { localPrintedAt: string }, signal?: AbortSignal) =>
      call<{ slip: any; slips?: any[]; duplicate: boolean; provisionalConflict?: Array<{ slipNo?: number | null; deviceId?: string | null }> }>('/excel/slips', {
        method: 'POST',
        body: JSON.stringify({
          ...(prov ? { clientId, slip, provisionalNo: prov.provisionalNo, ...(prov.deviceId ? { deviceId: prov.deviceId } : {}) }
            : { clientId, slip }),
          ...(local ? { printedLocally: true, localPrintedAt: local.localPrintedAt } : {}),
        }),
        signal,
      }),
    /** 出納帳へ記入（Web の cashApi.confirmSlip と同じ口）。confirmedAt は断網中に押した時刻（無ければ後端の今） */
    confirmLedger: (slipId: number, confirmedAt?: string) =>
      call<{ entry?: unknown; warning?: string | null }>('/cash/ledger/confirm', { method: 'POST', body: JSON.stringify({ slipId, ...(confirmedAt ? { confirmedAt } : {}) }) }),
    /** 伝票 1 枚（番号から id を引く・断網中に印刷成功を押した間に補発が済んでいたとき） */
    slipByNo: (slipNo: number) => call<{ id: number; slipNo: number; status?: string }>(`/excel/slips/${slipNo}`),
    /** 伝票で使った車号 × 客（手元名簿へ足す・roster.ts） */
    plateRoster: () => call<Array<{ plateNo: string; customerId: number }>>('/excel/plate-roster'),
    slipPdf: (slipId: number) => call<Blob>(`/slips/${slipId}/pdf`, { blob: true }),
    /** 続き伝票の束を 1 つの PDF で（Web の printPdfGroup と同じ口。1 回の印刷画面で全枚が出る） */
    slipPdfGroup: (slipId: number) => call<Blob>(`/slips/${slipId}/print-pdf-group`, { blob: true }),
    /** 「印刷は成功しましたか？」の答え（Web の slipApi.printResult と同じ口。SKIPPED は記録だけ） */
    printResult: (slipId: number, result: 'SUCCESS' | 'SKIPPED', printType: 'FIRST' | 'REPRINT' = 'FIRST') =>
      call<unknown>(`/slips/${slipId}/print-result`, { method: 'POST', body: JSON.stringify({ result, printType }) }),
    /** 印刷済（PRINTED）にする（Web の slipApi.markPrinted）。「印刷成功」を押したときだけ */
    markPrinted: (slipId: number) => call<{ id: number; status: string; version?: number }>(`/slips/${slipId}/mark-printed`, { method: 'PATCH' }),
    /** 続き伝票の束（Web と同じ口）。1 枚なら slips は自分だけ。「この伝票を直す」で束かどうか見る */
    continuationGroup: (slipId: number) => call<{ rootSlipId: number; slips: Array<{ id: number; slipNo: number }> }>(`/slips/${slipId}/continuation-group`),
    /** Web → Excel 拉回（① #1689）: 游標から後の変更（1 頁 200 まで）。游標なし＝最初から */
    changes: (cursor?: string) =>
      call<{ changes: Change[]; cursor: string; hasMore: boolean; resetRequired: boolean }>(`/excel/changes${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, { signal: pullLimit() }),
    /** 番号で伝票をまとめて（作廃も status=VOID で返る） */
    lookup: (slipNos: number[]) => call<{ slips: WebSlip[]; missing: number[]; lastChanged?: Record<string, LastChanged> }>('/excel/slips/lookup', { method: 'POST', body: JSON.stringify({ slipNos }), signal: pullLimit() }),
    /** 游標が無い・resetRequired のときだけ: 日付の幅で全量（最多 31 日）＋今の游標 */
    snapshot: (from: string, to: string) =>
      call<{ cursor: string; slips: WebSlip[]; truncated: boolean }>(`/excel/snapshot?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { signal: pullLimit(20_000) }),
    /** 保存済みの伝票を直す。版が違えば 409 VERSION_CONFLICT（diff・server つき）。force＝「Excel の方を残す」（後端が監査に残す） */
    updateSlip: (slipNo: number, baseVersion: number, slip: unknown, force = false) =>
      // 応答は 1 枚目の伝票そのもの（id・slipNo・version・items…）＋ slips（束の全枚）＋ voided
      call<any>(`/excel/slips/${slipNo}`, { method: 'PUT', body: JSON.stringify({ baseVersion, force, slip }) }),
    /** 売鉄記録を送る（裁定 307）。同じ snapshotId の送り直しは後端が一度だけ反映する */
    saleLedgerSync: (body: SyncRequest) =>
      call<SyncResult>('/excel/sale-ledger/sync', { method: 'POST', body: JSON.stringify(body) }),
  };
}

export type Api = ReturnType<typeof createApi>;

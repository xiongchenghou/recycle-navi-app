/**
 * 代理チャネルの契約（仕様書 §5.2）を1か所に置く。
 * 認証は `X-Scanner-Key` ヘッダのみ。JWT は使わない。
 * `/scanner-agent/status` は**ブラウザ用で JWT**なので、ここには現れない。
 */

/**
 * 代理が申告する状態。
 * **`OFFLINE` は意図的に存在しない** — オフラインは「poll が来ていない」という
 * サーバー側の推論であって、poll できている代理は定義上オフラインではない。
 * 型に無いので、うっかり送ることが原理的にできない。
 */
export type ScannerStatus = 'READY' | 'BUSY' | 'ERROR';
export const SCANNER_STATUSES: readonly ScannerStatus[] = Object.freeze(['READY', 'BUSY', 'ERROR']);

export type DocumentSide = 'FRONT' | 'BACK';

/**
 * 複合機に何をさせるか（V76）。**3 通りしかない**。
 *
 * - `SCAN_AND_COPY` … 読み取って上げ、紙も 1 枚出す（従来の唯一の形）
 * - `SCAN_ONLY` … 読み取って上げるだけ。紙は出さない
 * - `COPY_ONLY` … 読み取って紙を出すだけ。**上げない** ——
 *   画像はこの PC の一時ファイルと一緒に消える。これがこの選択肢の売りそのもので、
 *   「上げてからサーバーで消す」では**満たせない**（一度は旅をしてしまう）。
 *
 * サーバー側は受け口でも守っている: `COPY_ONLY` の job に `/result` を投げると 409。
 * つまり**上げようとしても保存はされず、代わりに job が失敗する**。
 */
export type ScanJobMode = 'SCAN_AND_COPY' | 'SCAN_ONLY' | 'COPY_ONLY';
export const SCAN_JOB_MODES: readonly ScanJobMode[] = Object.freeze([
  'SCAN_AND_COPY',
  'SCAN_ONLY',
  'COPY_ONLY',
]);

export interface PollRequest {
  agentId: string;
  agentVersion: string;
  scannerStatus: ScannerStatus;
  scannerModel?: string;
  /** Only capable new agents may claim SLIP_PRINT. */
  slipPrintSupported?: boolean;
  /** V84。無い代理は既定設定version=1だけ従来互換で動く。 */
  remoteConfigSupported?: boolean;
  appliedConfigVersion?: number;
  /** 個人情報・接続先を含まない短い設定エラー。 */
  configError?: string;
}

export interface RemoteScannerConfiguration {
  version: number;
  scanDpi: 200 | 300 | 600;
  printColorMode: 'color' | 'monochrome';
}

export interface ScanJob {
  id: number;
  /**
   * 🔴 **無いことがある**（V77 以降）。顧客がまだ決まっていない受付では、
   * サーバーは顧客を持たない依頼を作る（証件を受け取って**まず複合機に載せる**のが現場の順序で、
   * 顧客名を打つのはその後）。
   *
   * ⚠️ サーバーは `spring.jackson.default-property-inclusion=non_null` なので、
   * 顧客未定の便では**この鍵ごと応答から消える**（`null` すら来ない）。
   * だから必須にすると、その依頼を代理が丸ごと弾いて `CLAIMED` のまま捨て、
   * **二度と配られない**（人からは「押したのに何も起きない」に見える）。
   */
  customerId?: number | null;
  /** 表示用にサーバーが送ってくるが、**ログにも一時ファイル名にも使わない**。 */
  customerName?: string;
  /**
   * 車号。顧客未定の便で分かっている唯一の手掛かりで、**紙の見出しに使う**。
   * こちらも `non_null` で消えるので任意。
   */
  plateNo?: string | null;
  side: DocumentSide;
  printCopy: boolean;
  /**
   * 画像を上げてよいかは**ここにしか書いていない**。
   * `printCopy` は「紙を出すか」しか言えないので、`COPY_ONLY` は
   * `SCAN_AND_COPY` と**見分けがつかない**。
   *
   * この機能より前のサーバーは送ってこない（そのときは紙だけの便が存在しない世界なので、
   * `printCopy` から導いてよい → {@link scanJobMode}）。
   */
  mode?: ScanJobMode;
}

/**
 * この job の使い方。**分からないときは推測しない** —— `mode` が無いのは
 * 古いサーバーだけで、そこには `COPY_ONLY` が存在しない。
 */
export function scanJobMode(job: ScanJob): ScanJobMode {
  return job.mode ?? (job.printCopy ? 'SCAN_AND_COPY' : 'SCAN_ONLY');
}

/** 読み取った画像をサーバーへ上げてよいか。`COPY_ONLY` だけが false。 */
export function scanJobUploadsImage(job: ScanJob): boolean {
  return scanJobMode(job) !== 'COPY_ONLY';
}

/** `@JsonInclude(ALWAYS)` により `job` キーは常に在る（値は null か job）。 */
export interface PollResponse {
  job: ScanJob | SlipPrintJob | null;
  configuration?: RemoteScannerConfiguration;
}

export interface SlipPrintJob { id: number; kind: 'SLIP_PRINT'; slipId: number; expiresAt?: string }
export interface SlipPrintValidity { expiresAt: string; serverTime: string }
export function isSlipPrintJob(v: unknown): v is SlipPrintJob {
  if (typeof v !== 'object' || v === null) return false;
  const j = v as Record<string, unknown>;
  return j.kind === 'SLIP_PRINT' && Number.isSafeInteger(j.id) && Number(j.id) > 0
    && Number.isSafeInteger(j.slipId) && Number(j.slipId) > 0;
}

export interface ProgressRequest {
  status: 'SCANNING';
}

/**
 * 進捗を送ったときにサーバが返す「いまどうなっているか」。
 *
 * ⚠️ **これは表示のための情報ではなく、走査を止めるための材料。**
 * 物理走査をやり直す前に必ず見る（{@link scanStillWanted}）。
 */
export interface ProgressResponse {
  /** サーバから見た依頼の状態。行ごと消えていれば `'GONE'` */
  status: string;
  /** 依頼が作られてからの経過ミリ秒 */
  ageMs: number;
}

/** この状態のときだけ、原稿台を読んでよい。 */
const SCANNABLE = new Set(['REQUESTED', 'CLAIMED', 'SCANNING']);

/**
 * 「いま原稿台を読んでよいか」。**分からないときは false**（＝読まない）。
 *
 * 🔴 判断の向きが他所と逆なのは意図的。読んだ結果は<b>別人の証件が
 * この顧客の法定記録になる</b>という静かな事故になり、後から気づけない。
 * 一方で読まなかった結果は「失敗しました」という<b>人が気づける</b>失敗で、
 * もう一度押せば済む。**確認できないなら読まない。**
 */
export function scanStillWanted(
  res: ProgressResponse | null | undefined,
  freshnessMs: number
): { ok: true } | { ok: false; reason: 'stale' | 'not_current' | 'unconfirmed'; detail: string } {
  if (res == null || typeof res.status !== 'string' || typeof res.ageMs !== 'number') {
    return { ok: false, reason: 'unconfirmed', detail: 'server did not answer with a job state' };
  }
  if (!SCANNABLE.has(res.status)) {
    return { ok: false, reason: 'not_current', detail: `job is ${res.status}` };
  }
  if (res.ageMs > freshnessMs) {
    return {
      ok: false,
      reason: 'stale',
      detail: `requested ${Math.round(res.ageMs / 1000)}s ago, limit ${Math.round(freshnessMs / 1000)}s`,
    };
  }
  return { ok: true };
}

export interface JobResultRequest {
  mime: string;
  imageBase64: string;
}

export interface JobResultResponse {
  /** EXPIRED 後に届いた結果もサーバーは受け取る。その場合 true。 */
  late?: boolean;
}

/**
 * 印刷結果は `/result` とは**別便**（跨層裁定 3）。
 * `printCopy:false` のときは `printed:false` を送り、**`printError` キーは付けない** —
 * 「コピーが失敗した」と「コピーを頼まれていない」を前端が `printError != null` で見分ける。
 */
export interface PrintResultRequest {
  printed: boolean;
  printError?: string;
}

export interface JobFailRequest {
  /** 短いコード + 個人情報なしの説明。例: `scanner_busy: escl 503 after 30 tries` */
  error: string;
}

export type ApiFailureKind = 'http' | 'network' | 'timeout' | 'protocol';

export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | {
      ok: false;
      status: number;
      kind: ApiFailureKind;
      retryable: boolean;
      body?: string;
      retryAfterMs?: number;
    };

/**
 * サーバーから来た job を信用する前に形を確かめる。
 *
 * 🔴 **知らない `mode` は受け取らない。** それは「サーバーがこの代理より新しい」印で、
 * 意味を推測して走ると**上げてはいけない画像を上げる**恐れがある。
 * 弾いた job は `poll_returned_malformed_job` として記録され、3 分で失効する ——
 * 画像が漏れるより、その 1 件が空振りするほうが軽い。
 * `mode` が**無い**のは逆に古いサーバーで、そこに `COPY_ONLY` は存在しないので通す。
 */
export function isScanJob(v: unknown): v is ScanJob {
  if (typeof v !== 'object' || v === null) return false;
  const j = v as Record<string, unknown>;
  return (
    typeof j.id === 'number' &&
    j.kind === undefined &&
    Number.isInteger(j.id) &&
    j.id > 0 &&
    // V77: 顧客未定の依頼では鍵ごと消える。**必須にしない** ——
    // 必須のままだと顧客未定の便を全部弾き、依頼は CLAIMED のまま二度と配られない。
    // 在るなら整数であることは確かめる（0 や文字列は「顧客 0 番」の化けた値かもしれない）
    (j.customerId === undefined || j.customerId === null
      || (typeof j.customerId === 'number' && Number.isInteger(j.customerId) && j.customerId > 0)) &&
    (j.plateNo === undefined || j.plateNo === null || typeof j.plateNo === 'string') &&
    (j.side === 'FRONT' || j.side === 'BACK') &&
    typeof j.printCopy === 'boolean' &&
    (j.mode === undefined || SCAN_JOB_MODES.includes(j.mode as ScanJobMode))
  );
}

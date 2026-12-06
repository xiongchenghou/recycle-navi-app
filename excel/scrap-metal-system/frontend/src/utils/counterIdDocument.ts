import {
  fetchCurrentCounterSession,
  uploadCounterIdDocument,
  postCounterTestScan,
  type CounterTestPersona,
  type CounterIdDocumentReading,
  type CounterDocumentSourceContext,
} from '../api/counterAgent';

/**
 * 客が台に置いた証件を「上げて・読めるまで待つ」（便6）。
 *
 * <h2>偽物（{@code counterFakeIdDocument}）との違い</h2>
 *
 * <p>偽物は 1.5 秒待って作り話を返していた。こちらは実際に
 * <b>後端へ画像を渡し、非同期の読み取りが終わるのを見に行く</b>。
 * 画面・段の進み方・保存する形は一字も変わらない（接ぎ目はここ 1 か所）。</p>
 *
 * <h2>🔴 返ってくるのは氏名と住所だけ</h2>
 *
 * <p>証件番号・生年月日・有効期限は後端が握ったまま出さない（裁定 22 / 23）。
 * 値は預かりの行に在るので、顧客が決まった時点で {@code attach} が
 * 正式な写しへそのまま引き継ぐ —— <b>iPad を往復させる必要が無い</b>
 * （往復させれば、その間ずっと客の端末に他人の個人情報が乗ることになる）。</p>
 */

/** 読み取りの終わり。<b>`NONE` は終わりではない</b>（上げた直後はまだ結ばれていない）。 */
export function isTerminalReading(status: string | null | undefined): boolean {
  return status === 'DONE' || status === 'FAILED' || status === 'SKIPPED';
}

/**
 * 読み取りに成功したが、氏名も住所も取れなかった状態。
 *
 * <p>⚠️ `DONE` を「値が在る」と読み替えないための述語。片面だけ読めた・
 * 証件の様式が珍しい等で、終わっているのに空ということは実際に起きる。
 * これを見落とすと、空欄の確認画面を客に見せて「確認してください」と言うことになる。</p>
 */
export function readingIsEmpty(reading: CounterIdDocumentReading): boolean {
  return !reading.name && !reading.address;
}

/** 巡回の間隔。写しのスキャン作業（1.5 秒）と揃える —— 現場の体感を 2 種類作らない。 */
export const READING_POLL_MS = 1_500;

/**
 * 待つ上限。実測 12 秒（裁定 71-1・Claude Opus）の 4 倍。
 *
 * <p>🔴 <b>超えても「失敗」とは言わない。</b>まだ走っている可能性があるので、
 * 最後に見た状態（`PENDING`）をそのまま返す —— 画面側が段 5-b
 *（「係員がご案内します」）へ倒す。<b>系が勝手に諦めたことを、
 * 客には「読めませんでした」と伝えない</b>（嘘になるし、次の一手も変わる）。</p>
 */
export const READING_TIMEOUT_MS = 48_000;

export interface ReadIdDocumentOptions {
  sessionId: string;
  sourceContext?: CounterDocumentSourceContext;
  /** JPEG か PNG の base64（データ URI の接頭辞は付けない）。 */
  imageBase64: string;
  mime?: 'image/jpeg' | 'image/png';
  side?: 'FRONT' | 'BACK';
  /** 客が画面で選んだ証件の種類。読み取りが違う種類を返したら後端が上書きする。 */
  docType?: string | null;
  /** 巡回のたびに呼ばれる（画面が「読み取り中」を出し続けるため）。 */
  onStatus?: (status: string) => void;
  onUploaded?: (intakeId: number) => void;
  /** 模擬スキャン: 画像を上げず、サーバーが合成の証件を預ける（テスト用の受付コードの受付だけ。営業の回はサーバーが 409） */
  testScan?: boolean;
  /** 模擬スキャンで読ませる人物（既定 NEW）。testScan のときだけ意味を持つ */
  testPersona?: CounterTestPersona;
  /** 取消されたら巡回をやめる。 */
  signal?: AbortSignal;
  /** 試験から時計を差し替える。 */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * 上げて、読めるまで待つ。
 *
 * @returns 最後に見た読み取り結果。時間切れなら `status: 'PENDING'` のまま返る
 */
export async function readIdDocument(
  opts: ReadIdDocumentOptions,
): Promise<CounterIdDocumentReading> {
  const now = opts.now ?? (() => Date.now());
  const sleep = opts.sleep ?? defaultSleep;
  const deadline = now() + READING_TIMEOUT_MS;

  const uploaded = opts.testScan ? await postCounterTestScan(opts.sessionId, opts.testPersona ?? 'NEW') : await uploadCounterIdDocument({
    sessionId: opts.sessionId,
    side: opts.side ?? 'FRONT',
    mime: opts.mime ?? 'image/jpeg',
    imageBase64: opts.imageBase64,
    docType: opts.docType ?? null,
    ...(opts.sourceContext ? {sourceContext:opts.sourceContext} : {}),
  });
  opts.onUploaded?.(uploaded.intakeId);

  let last: CounterIdDocumentReading = { status: 'PENDING', name: null, address: null };
  opts.onStatus?.(last.status);

  while (now() < deadline) {
    if (opts.signal?.aborted) return last;
    await sleep(READING_POLL_MS);
    if (opts.signal?.aborted) return last;
    try {
      const current = await fetchCurrentCounterSession(opts.sessionId);
      if (current.idDocument.intakeId !== uploaded.intakeId) continue;
      last = current.idDocument;
      opts.onStatus?.(last.status);
      if (isTerminalReading(last.status)) return last;
    } catch {
      // ⚠️ 1 回の通信失敗で諦めない。Wi-Fi が一瞬切れただけで
      //    「読めませんでした」を出すと、客はもう一度証件を置き直す（直らない）。
      //    期限まで巡回を続ける。
    }
  }
  return last;
}

/** Only existing server source identifiers; never a client clock or surname/plate match. */
export function captureCounterDocumentSource(displayJson:string|undefined,reading:CounterIdDocumentReading|null,serverTestMode?:boolean|null):CounterDocumentSourceContext {
  let display:Record<string,unknown>={};
  try { const raw:unknown=JSON.parse(displayJson||'{}'); if(raw&&typeof raw==='object'&&!Array.isArray(raw))display=raw as Record<string,unknown>; } catch { /* no version is invented */ }
  const seed=display.transactionProfileSeed as Record<string,unknown>|undefined;
  const proof=display.storedFrontAdoption as Record<string,unknown>|undefined;
  const adopted=proof&&proof.reusedStoredDocument===true&&Number.isSafeInteger(proof.newIntakeId);
  // 受付レスポンスの領域は写しを置換しても不変。旧応答だけ採用proofの明示値を使う。
  const testMode=typeof serverTestMode==='boolean'?serverTestMode:
    adopted&&typeof proof.testMode==='boolean'?proof.testMode:undefined;
  return {intakeId:adopted?proof.newIntakeId as number:reading?.intakeId??0,
    sourceVersion:adopted&&typeof proof.newIntakeVersion==='string'?proof.newIntakeVersion:reading?.intakeSha256??null,
    accountSelectionVersion:typeof seed?.accountSelectionVersion==='string'?seed.accountSelectionVersion:null,
    vehicleVersion:typeof seed?.vehicleVersion==='string'?seed.vehicleVersion:null,
    ...(typeof testMode==='boolean'?{testMode}:{})};
}

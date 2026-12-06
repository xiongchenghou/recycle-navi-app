import { isCompanySelectionRequiredError } from './counterCompanySelection';

/**
 * 便3: 客が打っている途中の申告を、<b>停筆 1 秒でまとめて</b>PC へ返す判断。
 *
 * <h2>なぜ要るのか</h2>
 *
 * <p>いま iPad が申告を返すのは<b>頁を離れる時と署名の時の 2 回だけ</b>。
 * その間、客が打った字は<b>浏览器の中にしか無い</b>。だから:</p>
 *
 * <ul>
 *   <li>操作員は客が何を入れているのか見えない（裁定 D-4「打ちながら送る」の未実装分）</li>
 *   <li>接客中に前端を入れ替えると<b>客が入れた物が消える</b>ので、版の差し替えを
 *       「受付が 1 件も無いとき」まで待たされている（`CounterTabletPage` の版差し替えの注釈）</li>
 *   <li>iPad が落ちる・電池が切れると、その時点までの入力が丸ごと消える</li>
 * </ul>
 *
 * <h2>打鍵ごとには送らない</h2>
 *
 * <p>大王の裁定 D-4:「<b>打鍵ごとではなく停止 1 秒でまとめて送る</b>」。
 * 客 1 人あたり 6〜10 回に収まる見込みで、いまの iPad の巡回（2 秒に 1 回＝3 分居れば 90 回）より
 * <b>桁で小さい</b>。大王の心配「卡顿しないか」への答えがこれ。</p>
 *
 * <h2>判断をここへ集める理由</h2>
 *
 * <p>この画面には描画テストが無く、条件を JSX や `useEffect` の中に書くと誰も守れない
 * （`.claude/rules/frontend.md`）。<b>いつ送るか</b>は全部この純関数が持ち、
 * 呼ぶ側は答えのとおりに送るだけにする。</p>
 */

/** 停筆から送るまで。裁定 D-4 の「1 秒」 */
export const COUNTER_IDLE_SYNC_MS = 1_000;

export interface CounterIdleSyncInput {
  /** いま画面が持っている申告（`JSON.stringify` 済み）。受付が無ければ null */
  current: string | null;
  /** 最後に<b>送れた</b>申告。まだ 1 度も送っていなければ null */
  lastSent: string | null;
  /** 受付が生きているか。終わった／取消された受付へは送らない */
  hasSession: boolean;
  /** いま送信中か。二重送信で順序が入れ替わるのを防ぐ */
  inFlight: boolean;
  /**
   * 「会社待ち」（COMPANY_SELECTION_REQUIRED）で拒まれた申告。中身が同じなら再送しない ——
   * 以前は毎秒 400 を浴び続けた（生産 2,567 回・2026-10-10 P0）。PC が会社を指定したら呼ぶ側が null に戻す。
   */
  companyBlocked?: string | null;
  /**
   * サーバが中身を見て断った申告（`nextRejectedDeclared`）。中身が同じなら再送しない ——
   * 以前は受付が終わった後も 38 分で 1,184 回 404 を浴びた（生産・2026-10-29 03:03 JST）
   */
  rejected?: string | null;
}

export type CounterIdleSyncDecision =
  /** 送る */
  | { kind: 'send'; payload: string }
  /** 送らない。`why` は<b>表示用ではなく調査用</b>（なぜ止まっているかを人が読めるように） */
  | { kind: 'skip'; why: 'no-session' | 'nothing-yet' | 'unchanged' | 'in-flight' | 'awaiting-company' | 'rejected' };

/**
 * 停筆 1 秒が経ったときに<b>送るべきか</b>。
 *
 * <p>🔴 <b>`no-session` だけは順序が意味を持つ。</b>後ろへ回すと、終わった受付に対して
 * 「中身が在って前と違う」が成立してしまい `send` が返る ——
 * <b>終わった受付へ書きに行く</b>。変異で確かめてある（`counterIdleSync.test.ts`）。</p>
 *
 * <p>残り 3 つ（`in-flight` / `nothing-yet` / `unchanged`）の順は<b>結果を変えない</b>
 * —— どう並べても「送らない」ことに変わりはなく、違うのは調査用の `why` だけ。
 * 並べ替えても赤くならないので、ここに順序の守衛は<b>置いていない</b>
 * （置いても飾りになる）。</p>
 */
export function decideCounterIdleSync(input: CounterIdleSyncInput): CounterIdleSyncDecision {
  if (!input.hasSession) return { kind: 'skip', why: 'no-session' };
  if (input.inFlight) return { kind: 'skip', why: 'in-flight' };
  if (input.current == null || input.current === '') return { kind: 'skip', why: 'nothing-yet' };
  if (input.current === input.lastSent) return { kind: 'skip', why: 'unchanged' };
  if (input.companyBlocked != null && input.current === input.companyBlocked) return { kind: 'skip', why: 'awaiting-company' };
  if (input.rejected != null && input.current === input.rejected) return { kind: 'skip', why: 'rejected' };
  return { kind: 'send', payload: input.current };
}

/**
 * 送信が<b>失敗した</b>ときに「送った」と記録してよいか。
 *
 * <p>🔴 <b>だめ。</b>失敗を成功として控えると、その後まったく同じ内容のまま
 * 停筆しても `unchanged` で降りてしまい、<b>二度と送られない</b>。
 * 接客が終わるまで PC にはその字が出ない —— 例外もテスト失敗も出ない形。</p>
 *
 * <p>この関数自体は 1 行だが、<b>名前を付けて試験を貼るために</b>在る。
 * 呼び出し側に `if (ok) setLastSent(...)` と書くだけだと、
 * 後から `finally` へ移した日に静かに壊れる。</p>
 */
export function nextLastSent(previous: string | null, sent: string, ok: boolean): string | null {
  return ok ? sent : previous;
}

/** 待てば通るかもしれない 4xx。資格（401/403）は巡回側が「未登録」画面へ戻す */
const RETRYABLE_CLIENT_STATUS = new Set([401, 403, 408, 429]);

/**
 * サーバが断った申告の控え。送れたら消し、断られたらその中身を控える。
 * 網の断・5xx・会社待ちは控えない（同じ中身を送り直してよい。会社待ちは PC が会社を選ぶと通る）。
 *
 * <p>控えるのは同じ中身だけなので、客が字を直せばまた 1 回送る。
 * 署名・頁を離れる時の送信は別の口なので、ここで止めても申告は失われない。</p>
 */
export function nextRejectedDeclared(previous: string | null, payload: string, error: unknown | null): string | null {
  if (error == null) return null;
  if (isCompanySelectionRequiredError(error)) return previous;
  const status = (error as { response?: { status?: unknown } } | undefined)?.response?.status;
  const rejected = typeof status === 'number' && status >= 400 && status < 500 && !RETRYABLE_CLIENT_STATUS.has(status);
  return rejected ? payload : previous;
}

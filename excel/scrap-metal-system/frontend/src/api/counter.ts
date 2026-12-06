import type { HistoryPrintSignatureResult, PostAttachRetryResult } from '../utils/historyPrintSignature';
import type { DriverAdoptRequest, StoredFrontAdoptRequest } from '../utils/counterStoredFront';
import type { HandoffPreview } from '../utils/counterHandoffRoute';
import client from './client';
import type { CounterDeviceReadiness } from '../utils/counterStrip';
import type { CounterNetwork, CounterShiftMode } from '../utils/counterShift';
import type { TransactionNameChoice } from '../utils/counterSeparateVisitor';
import type { TransactionProfileChoice, TransactionProfileSource } from '../utils/counterTransactionProfile';
export interface CounterTransactionProfileRequest {
  pcTabKey: string; accountSelectionVersion: string; identityVersion: string; vehicleVersion: string;
  expectedChoiceRev: string | null;
  name: { source: TransactionProfileSource; customValue?: string };
  address: { source: TransactionProfileSource; customValue?: string };
  slipId?: number; expectedSlipVersion?: number;
}
export async function chooseCounterTransactionProfile(sessionId: string, request: CounterTransactionProfileRequest): Promise<TransactionProfileChoice> {
  return (await client.post<TransactionProfileChoice>(`/counter/sessions/${sessionId}/transaction-profile-choice`, request)).data;
}

/** 大王 2026-10-12 A: 署名済みで選び直せない受付を「登録の氏名と住所で保存（署名は印字）」にする */
export async function registeredFallbackCounterProfile(sessionId: string,
  request: { pcTabKey: string; slipId?: number; expectedSlipVersion?: number }): Promise<TransactionProfileChoice> {
  return (await client.post<TransactionProfileChoice>(`/counter/sessions/${sessionId}/transaction-profile-choice/registered-fallback`, request)).data;
}
/** Dedicated PC context; the older SessionRow has no displayJson. Validate before adopting. */
export async function getCounterTransactionProfile(sessionId: string, pcTabKey: string, slipId?: number): Promise<unknown> {
  return (await client.get<unknown>(`/counter/sessions/${sessionId}/transaction-profile-choice`, {params:{pcTabKey,...(slipId != null ? {slipId} : {})}})).data;
}
export async function chooseCounterDisplayName(sessionId: string, request: {
  pcTabKey: string; visitorVersion: string; expectedChoiceVersion: string | null; choice: 'ORDER_NAME' | 'DOCUMENT_NAME';
}): Promise<TransactionNameChoice> {
  return (await client.post<TransactionNameChoice>(`/counter/sessions/${sessionId}/display-name-choice`,request)).data;
}

/** 裁定 96: 証件の方へ替えた名義を A へ戻す／B へ替え直す。保存の後は後端が拒む */
export async function swapCounterAccount(sessionId: string, request: {
  pcTabKey: string; expectedVersion: string; target: 'ORIGINAL' | 'DOCUMENT';
}): Promise<{ customerId: number; version: string }> {
  return (await client.post<{ customerId: number; version: string }>(`/counter/sessions/${sessionId}/display-name-choice/account-swap`, request)).data;
}

/**
 * カウンターの受付セッション —— <b>PC 側</b>（操作員の画面）の口（V93・便 2）。
 *
 * <p>iPad が使う通路は {@link ./counterAgent} に<b>別の axios 実例</b>で分けてある。
 * 同じ実例に相乗りさせてはいけない —— `client.ts` の応答拦截器は 401 を見ると
 * <b>`/login` へ飛ばす</b>ので、資格が切れた iPad が客の目の前でログイン画面を出す。</p>
 */

/** 端末の種別。表の CHECK と同じ集合（`ck_counter_device_kind`）。 */
export type CounterDeviceKind = 'PRIMARY' | 'SPARE' | 'DAY_PASS';

/** 受付経路。会社や表示JSONから推測せず、サーバの永続列を使う。 */
export type CounterReceptionMode = 'STANDARD' | 'CORPORATE_QUICK';

/** 受付 1 件の段。表の CHECK と同じ集合（`ck_counter_session_step`）。 */
export type CounterStep = 'IDENTITY' | 'PROFILE' | 'DETAILS' | 'SIGNATURE' | 'DONE';

/**
 * 受付 1 件の状態。表の CHECK と同じ集合（`ck_counter_session_status`）。
 *
 * <p>🔴 <b>`SUSPENDED` と `CANCELLED` を 1 つにまとめないこと</b>（裁定 62-5a）。
 * 一時中断は内容を<b>残す</b>／取消は<b>捨てる</b>。画面の文言も混ぜない ——
 * 「中断」と言いながら内容が消えるのが、この機能で一番起きてはいけない事故。</p>
 */
export type CounterStatus =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'SUSPENDED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'EXPIRED';

/**
 * PC の受付条が読む 1 件。
 *
 * <p>⚠️ 後端は `spring.jackson.default-property-inclusion=non_null` なので、
 * null の項目は<b>応答から鍵ごと消える</b>。だから全部 optional
 * （このリポジトリが身分証写しで一度踏んでいる形）。</p>
 *
 * <p>P0では取引名址の來源と選択をPCもdisplayJsonから回読する。
 * iPad側の通路は引き続き独立する（{@link ./counterAgent}）。</p>
 */
export interface CounterSession {
  /** Joined PC context view; ordinary SessionRow does not itself return this column. */
  displayJson?: string | null;
  /** request時に固定した販売/仕入。旧応答の欠落は仕入。 */
  mode?: 'SALE' | 'PURCHASE';
  id: string;
  receptionMode?: CounterReceptionMode;
  verificationId?: string;
  deviceId?: string;
  deviceName?: string;
  operatorId?: number;
  operatorName?: string;
  pcTabKey?: string;
  plateNo?: string;
  customerId?: number;
  /** Explicitly confirmed transaction company, separate from document identity. */
  partyConfirmedCustomerId?: number;
  partyProfileConfirmed?: boolean;
  /** 🔴 客が OCR で「法人」を選び会社を待っている（PC が会社を指定すべき・2026-10-10 P0）。PC は display を受け取らないので後端が明示 */
  awaitingPcCompany?: boolean;
  /** 🔴 証件を出せない便の道（CUSTOMER_INPUT / OPERATOR_INPUT）。PC は display を受け取らないので後端が明示（2026-10-10） */
  idExitRoute?: 'CUSTOMER_INPUT' | 'OPERATOR_INPUT';
  /** 操作員の転記の印（版・誰が・いつ）だけ。未転記なら鍵ごと無い */
  operatorTranscription?: { version?: string; operatorName?: string; at?: string };
  /**
   * 🔴 本人確認が要るか（サーバーが明細から決める・大王 2026-10-11）。NAME_SIGN＝銅なし 1 万円未満と判っている便。
   * 無い（null・鍵ごと無い）＝まだ判らない＝厳格。PC は display を受け取らないので受付行で明示される
   */
  identityCheck?: 'FULL' | 'NAME_SIGN' | null;
  /**
   * 操作員が「電話なし」「住所なし」で放行した印（誰が・いつ）。無い欄は null／鍵ごと無い。
   * `name`＝OCR が氏名を読み違えたとき、操作員が証明書と目視で同じと確かめた氏名（`name.name`）
   */
  contactWaiver?: {
    phone?: { by?: string | null; at?: string | null } | null;
    address?: { by?: string | null; at?: string | null } | null;
    name?: { by?: string | null; at?: string | null; name?: string | null } | null;
  } | null;
  /** 🔴 OCR 平板 v3.2 T3b ③: 客が平板で「証明書がない」を押した時刻（server だけが書く）。道は選んでいない（選ぶのは操作員） */
  idExitRequestedAt?: string | null;
  /**
   * 🔴 結んだ預かりが<b>読めた</b>か（後端 `intakeRead`・平板の「確認頁へ進む」と同じ口径）。
   * 預かりが在っても読めていなければ false —— 客が一度置いて読めなかった受付（本番 10-17）。古い後端は送らない（undefined）
   */
  idDocumentRead?: boolean;
  /** 署名後に客が直して前の署名が無効になった印（server だけが書く）。`previousName`＝無効にした署名で名乗った氏名。無い＝無効にしたことがない */
  signatureRevision?: { previousName?: string | null; voidedAt?: string | null } | null;
  /** 拆単: 客が「違います（別の方です）」を押した時刻（server だけが書く・PC へ知らせるだけ） */
  splitNotSameAt?: string | null;
  /** 拆単: 署名を開き直した受付（same＝同じ方でした／return＝元へ戻した） */
  splitResign?: 'same' | 'return' | null;
  slipId?: number;
  step?: CounterStep;
  status?: CounterStatus;
  /** 客が送り返した内容。`collect` を通るまで主档へ書く資格はない */
  submittedJson?: string;
  cancelReason?: string;
  identityConfirmedAt?: string;
  profileConfirmedAt?: string;
  detailsConfirmedAt?: string;
  /** 署名し終えた時刻。受付条はこれを見て署名を引きに行く */
  signedAt?: string;
  submittedAt?: string;
  collectedAt?: string;
  createdAt?: string;
  expiresAt?: string;
  /**
   * 明細の状態（大王 2026-09-27「客人确认的金额必须和最终金额一致」）。rev/total ＝最後に送った明細、
   * confirmedRev/confirmedTotal ＝客が確認した明細。rev は `counterDetailsRevision` と同じ式の文字列 ——
   * 受付条の「送信済み」を再読込・別の PC でも失わないために読む（1.2 が使う）。
   */
  details?: { rev?: string; total?: number; confirmedRev?: string; confirmedTotal?: number;
    /** 係員が撤回した版（大王 2026-11-25「D 确认前随时撤回」）。在る間 rev は無く、iPad は待ちの画面・確認も印刷も止まる */
    withdrawnRev?: string;
    /** PC が最後に刷りに出した版。撤回・送り直しで rev と食い違えば「前の紙は破棄」（判断は `utils/counterStrip.ts`） */
    printedRev?: string };
  /**
   * 受付（買取）の伝票を刷る時機（全店で 1 つ・管理者が受付端末の画面で選ぶ・大王 2026-11-24 問答卡）。
   * 'SIGNED'＝署名が済み、今の明細を iPad へ送ってあれば刷る（既定）／'CONFIRMED'＝客が明細を確認してから刷る（従来）。
   * 旧い後端で欠けていたら CONFIRMED として読む（先に刷ってしまう側へ倒さない）。判断は `counterPrintReadyRevision`。
   */
  printTrigger?: 'SIGNED' | 'CONFIRMED';
  /**
   * 車牌の正本（PC と iPad の両側から入れる窓を一度でも使った受付だけ・大王 2026-09-27 09:3x）。
   * {@code who} は格（plateRegion / plateClass / plateKana）ごとに最後に書いた側。判断は `utils/counterPlateSync.ts`。
   */
  plate?: { region?: string; plateClass?: string; kana?: string; occupation?: string; rev?: number; by?: string;
    who?: Record<string, string> };
  /**
   * 送り先 iPad の最終心跳（2026-09-18）。受付条が「最終応答 N 分前」を出す根拠。
   * 一度も繋がっていなければ来ない（Jackson の `non_null` で欄ごと消える）。
   */
  deviceLastSeenAt?: string;
  /**
   * 🔴 その iPad が<b>いま</b>繋がっているか。判定は後端の 1 か所だけが持つ ——
   * 秒数を前端に配って各自で引き算させると、釦が灰色になる基準と
   * 後端が断る基準がずれる日が来る。
   */
  deviceOnline?: boolean;
  /**
   * 🔴 その iPad が<b>音を出せる状態か</b>（大王 2026-09-20 実機「没听到」）。
   * iOS は人が一度画面に触れるまで鳴らせない。判定は後端 1 か所（`CounterSessionService.soundArmed`）。
   * 欄が来ない旧い後端では undefined ＝ 言わない。
   */
  deviceSoundArmed?: boolean;
  /**
   * この受付で客が iPad に読ませた証件（表）の預かり id。null / 無し = 読ませていない。
   * 受付条の証件小図（大王 2026-09-26 草稿 A）はこれで画像を取る。旧い後端は載せない。
   */
  intakeId?: number | null;
  /**
   * 証件から控えを引き当てた結果の JSON（便1・V114）。
   *
   * <p>当たれば `customerId` に顧客が入るので受付条は名前を出せる。
   * <b>当たらなかった・複数当たったときは、これだけが理由を持っている</b> ——
   * 読まないと「なぜ名前が出ないのか」を画面が言えず、黙って何も起きない。</p>
   *
   * <p>⚠️ 顧客の氏名は入っていない（id だけ・裁定 B-12）。名前は PC が自分の権限で引く。</p>
   */
  identityResolution?: string;
}

/**
 * この PC の既定 iPad が<b>いま送れる状態か</b>（{@code GET /counter/device-state}）。
 *
 * <p>⚠️ 画面の分岐は {@code readiness} で書く。{@code message} は日本語の全文なので
 * <b>文面で分岐しない</b>（三言語化で壊れる）—— toast に出すときだけ使う。</p>
 */
export interface CounterDeviceState {
  readiness: CounterDeviceReadiness;
  deviceName?: string;
  lastSeenAt?: string;
  message?: string;
  /**
   * 🔴 いまその iPad を占めている受付（大王 2026-09-20）。<b>`READY` のときだけ来る</b> ——
   * 離線・失効・未登録で断られる理由は「人が使っている」ではないので、後端が載せない。
   *
   * <p>⚠️ Jackson の `non_null` で<b>丸ごと消える</b>（空いていれば鍵ごと無い）。
   * 判断は `resolveCounterBusyNotice` が持つ。</p>
   */
  live?: CounterDeviceHolder;
  /**
   * 🔴 客が署名して送信し、<b>まだ誰も受け取っていない</b>受付（大王 2026-09-26）。
   * 直近 12 時間ぶん。端末の readiness に関わらず来る（送信後に iPad が落ちても消えない）。
   * ⚠️ 無ければ鍵ごと無い（`non_null`）。判断は `utils/ipadTabJump.ts`。
   */
  arrivals?: CounterSignedArrival[];
  /**
   * 🔴 客が OCR で「証明書がない」を押し、<b>まだ操作員が道を選んでいない</b>受付（大王 2026-10-17 草稿 v2）。
   * 読めた証件が結び付いた・署名済み・期限切れは来ない。⚠️ 無ければ鍵ごと無い（`non_null`）。
   * 判断は `utils/counterNoIdCue.ts`。
   */
  idExitRequests?: CounterIdExitRequest[];
  /**
   * 🔴 OCR の会社名の確認（大王 2026-10-18・草稿 v2）: 客の「違います」（受付中だけ）と「客が直した」（閉じるまで・12 時間）。
   * ⚠️ 無ければ鍵ごと無い（`non_null`）。判断は `utils/counterCompanyCue.ts`。
   */
  companyChecks?: CounterCompanyCheckCue[];
  /**
   * 🔴 5 万以上の特典で客が選んだもの（大王 2026-10-25）。出納帳へ記入するか PC が × で閉じるまで来る。
   * ⚠️ 無ければ鍵ごと無い（`non_null`）。判断は `utils/counterPerkCue.ts`。
   */
  perkChoices?: CounterPerkChoiceCue[];
  /**
   * 🔴 客が明細を確認してから 5 分たっても PC が閉じていない受付（裁定 181 ②・2026-11-03）。5 分は後端が JST で数える。
   * ⚠️ 無ければ鍵ごと無い（`non_null`）。判断は `utils/counterResidentWait.ts`。
   */
  residentWait?: CounterResidentWait;
  /**
   * 🔴 その客のタブの角標（OCR iPad 流程改版 第②便）。赤＝要去帮・橙＝停太久・緑＝客已确认。秒は後端が JST で数える。
   * ⚠️ 無ければ鍵ごと無い（`non_null`）・中の項目も欠けうる。判断は `utils/counterTabBadge.ts`。
   */
  tabBadge?: CounterTabBadgeWire;
}

/** {@link CounterDeviceState.tabBadge} の生の形（後端 `CounterTabletNoticeService.TabBadge`） */
export interface CounterTabBadgeWire {
  sessionId?: string;
  pcTabKey?: string;
  tone?: 'RED' | 'ORANGE' | 'GREEN';
  reason?: string;
  seconds?: number;
}

/** 確認後 PC が閉じていない受付。⚠️ 顧客名は入っていない（裁定 B-5） */
export interface CounterResidentWait {
  sessionId: string;
  pcTabKey?: string | null;
  plateNo?: string | null;
  /** 客の確認からの経過（分・後端の時計） */
  waitedMinutes?: number | null;
}

/** 特典の選び 1 件。choice は品の id（文字列）／OMAKASE／DECLINED／NONE（盆の秒数＝後台で選ぶ・既定 10 秒の間に選ばなかった） */
export interface CounterPerkChoiceCue {
  sessionId: string;
  pcTabKey?: string | null;
  plateNo?: string | null;
  choice?: string | null;
  perkId?: number | null;
  nameJa?: string | null;
  nameEn?: string | null;
  drink?: boolean | null;
  /** 品の名前を言う録音がある（無ければ PC は合成音声で同じ文を言う） */
  nameVoiceReady?: boolean | null;
  /** 時間帯の無い JST */
  at?: string | null;
}

/** 会社名の確認の札 1 件。⚠️ 運転手（個人）の名前は入っていない（裁定 B-5）。会社名は PC のタブにも出ている値 */
export interface CounterCompanyCheckCue {
  sessionId: string;
  pcTabKey?: string | null;
  plateNo?: string | null;
  /** CONFIRMED / DISPUTED / PENDING */
  state?: string | null;
  companyId?: number | null;
  /** 今の会社名（客か係員が直した後の名前） */
  name?: string | null;
  /** 客が直す前の名前 */
  oldName?: string | null;
  editedByCustomer?: boolean | null;
  /** PC の「閉じる」を押した */
  acked?: boolean | null;
  /** 時間帯の無い JST */
  at?: string | null;
}

/** 「証明書がない」の知らせ 1 件。⚠️ 顧客名は入っていない（裁定 B-5）—— PC は手元のタブの名前を使う */
export interface CounterIdExitRequest {
  sessionId: string;
  pcTabKey?: string | null;
  plateNo?: string | null;
  /** 時間帯の無い JST */
  requestedAt?: string | null;
  /** 後端が決めた「おすすめ」。STORED_COPY / CUSTOMER_INPUT / OPERATOR_INPUT */
  recommended?: string | null;
  /** この受付の客の旧写しが使える（目視照合で代えられるものを含む） */
  storedCopy?: boolean | null;
}

/** 署名が届いた受付 1 件。⚠️ 顧客名は入っていない（裁定 B-5）—— PC は手元のタブの名前を使う */
export interface CounterSignedArrival {
  sessionId: string;
  pcTabKey?: string | null;
  plateNo?: string | null;
  /** 時間帯の無い JST */
  submittedAt?: string | null;
}

/**
 * iPad を占めている受付のうち、PC が<b>出口を出すのに要るものだけ</b>。
 *
 * <p>⚠️ 顧客名は入っていない（裁定 B-5）—— 断り文が今そうしているのと同じ線。
 * `since` は<b>時間帯の無い JST</b>（`resolveCounterBusyNotice` が +09:00 として読む）。</p>
 */
export interface CounterDeviceHolder {
  /** 起こした伝票タブの id。古い受付では欠けることがある */
  pcTabKey?: string | null;
  plateNo?: string | null;
  operatorName?: string | null;
  since?: string | null;
  /** IDENTITY / PROFILE / DETAILS / SIGNATURE —— 状態条の「読み取り中／入力中／署名中」 */
  step?: string | null;
}

/** 登録済みの受付端末 1 台。 */
export interface CounterDevice {
  id: string;
  deviceName?: string;
  kind?: CounterDeviceKind;
  status?: 'ACTIVE' | 'REVOKED';
  issuedAt?: string;
  issuedBy?: string;
  expiresAt?: string;
  lastSeenAt?: string;
  agentNote?: string;
  revokedAt?: string;
  revokedBy?: string;
}

/**
 * 端末一覧 ＋ <b>この機能がそもそも使える状態か</b>。
 *
 * <p>🔴 `pepperConfigured=false` のときは画面が「まだ使えません」と<b>言う</b>。
 * 黙って発行だけ失敗させると、押した人には原因が分からない
 * （`degrade-silently-is-a-lie-on-screen` の教訓）。</p>
 */
/**
 * いま効いている秒数（2026-09-18）。後端の `CounterController.Timings` の写し。
 *
 * <p>🔴 <b>長ポーリングは「設定値」ではなく「実際に効く上限」</b>。
 * 心跳は poll に相乗りしているので、`app.counter.long-poll-ms` をいくら大きくしても
 * 離線判定から導かれる上限で頭を押さえられる。設定値を出すと効いていない数字を見せることになる。</p>
 *
 * <p>⚠️ Jackson は `non_null` なので、古い後端と喋ると<b>この鍵ごと消える</b>。
 * 画面は「取れなかった」を「0 秒」と読み替えないこと。</p>
 */
export interface CounterTimings {
  sessionExpiresMinutes: number;
  offlineAfterSeconds: number;
  longPollCapMillis: number;
}

export interface CounterDeviceList {
  devices: CounterDevice[];
  pepperConfigured: boolean;
  /** 後端が古いと来ない（`non_null`）。無いときは画面に秒数の節を出さない */
  timings?: CounterTimings;
}

/**
 * 客が同意した<b>紙の版番号</b>（店頭告知 A4 ＋ カード）。
 *
 * <h2>🔴 これは「文案の版」ではなく「紙の版」</h2>
 *
 * <p>利用目的の 2 文は v1.0 から一字も変わっていない。それでも紙が変われば上げる ——
 * 客が同意した前提は<b>その紙に書いてあった全部</b>であって、利用目的の 2 文だけではない。
 * v1.1 の紙は「複合機でコピーします」、v1.3 は「カメラが読み取ります」と書いてある。
 * 記録に v1.1 と焼いたまま v1.3 の紙を貼ると、<b>後から「この人が同意したときの紙」を
 * 復元したときに嘘になる</b>。</p>
 *
 * <p>⚠️ <b>紙が 1 文字でも変われば、ここを上げる。</b> 判断を挟まないので取り違えようがない。
 * 紙は別窓（sharp-antonelli-3916a4-e2）が持っており、上げたら知らせる取り決め。
 * 正本は `excel/scrap-metal-system/docs/REQ-customer-info-completion-店頭告知-A4.html` ——
 * <b>2026-09-16 に main へ合流済み</b>（PR #113）。3 種 × 3 言語で、日本語が正本（接尾辞なし）、
 * 中文 `-zh`、English `-en`。以前ここに書いていた「まだ remote に無い」は解消した。</p>
 *
 * <p>⚠️ <b>紙の文案をこちらへ書き写さないこと。</b> 2026-09-15 の 1 日だけで
 * v1.0 → v1.3 と 4 回変わっており、まだ大王の審査中の箇所が残っている。
 * 文案の正本は紙の側 1 か所に置き、こちらは<b>版番号だけ</b>を持つ。</p>
 *
 * <p>⚠️ <b>画面に「2 回目の方はこちら」のような分岐を作らないこと。</b>
 * v1.3 で紙から「2 回目以降のお客様」の枠を外した —— 新客も老客も毎回証件をかざす運用
 * v1.4（2026-09-15 夜・別窓 sharp-antonelli-3916a4-e2 が押し上げ）: 紙を<b>実機の画面</b>へ
 * 合わせ直した。① 証件をかざす ② 画面で確認（氏名・住所は「はい」／お電話だけ入力）
 * ③ 金額を確認して署名。⚠️ <b>「約 10 秒」を全部消した</b> —— 当窓が実測を出せず
 * （いま動いているのは 1.5 秒の差し込み、本物は 12 秒でエンジン未決）、根拠の無い数字だった。
 * （新裁定 4）なので、枠があること自体が「初回と 2 回目は違う」と読ませていた。
 * 運用に区別が無いなら、UI にも区別を置かない。</p>
 *
 * <p>v1.5（2026-09-16・別窓 sharp-antonelli-3916a4-e2 が押し上げ・PR #113 で main へ）:
 * ①「毎回かざすから 3 つで済む」の因果を前面へ ② 歩②を「証件から読み取ったお名前・ご住所が出ます」
 * へ——画面に出る値の<b>出どころ</b>を明示 ③ 客の不安に答える一節を追加（この法律は盗品の売却を
 * 止めるためで客を調べるためではない／こちらから税務署や警察へ知らせない）④ 三言語を別紙に分割。
 * 利用目的の D 版 2 文は v1.0 から一字も変わっていないが、<b>同意の前提は紙に書いてあった全部</b>
 * なので版は上げる。</p>
 */
export const COUNTER_CONSENT_VERSION = 'v1.5';
export const COUNTER_QUICK_CONSENT_VERSION = 'counter-quick-signature-v1';

export interface RequestCounterSessionBody {
  deviceId: string;
  receptionMode?: CounterReceptionMode;
  verificationId?: string | null;
  verificationItems?: { productId: number; amount: number }[];
  /** 未署名の普通受付を同じ端末・会社・タブ内で原子的に差し替える。 */
  replaceUnsignedSessionId?: string | null;
  /** 渡す時点でこのタブが保存済みの伝票（本次の来店者になっても署名を結べるよう、受付に控える） */
  savedSlipIds?: number[] | null;
  /** 発起した伝票タブ。受付条はこの鍵で自分の分だけを拾う（裁定 27-4） */
  pcTabKey: string;
  plateNo?: string | null;
  customerId?: number | null;
  slipId?: number | null;
  /**
   * iPad に出す内容。
   *
   * <p>🔴 <b>本次の証件から読んだ値だけ</b>を入れる。主档の既存 PII を入れてはいけない ——
   * 人違いのまま他人の住所が客の目の前に出る（B-5 / 18-1）。</p>
   */
  displayJson?: string | null;
  /** 同意した紙の版。既定は {@link COUNTER_CONSENT_VERSION} */
  consentVersion?: string | null;
}

// ================================================================
// 受付セッション（JWT のみ・ロール制限なし。受付は現場作業）
// ================================================================

/** 「このお客様を iPad へ」。端末が塞がっていれば **409**（先に一時中断を押す）。 */
export async function requestCounterSession(body: RequestCounterSessionBody): Promise<string> {
  const res = await client.post<{ sessionId: string }>('/counter/sessions', body);
  return res.data.sessionId;
}

/** 受付条が 1.5 秒おきに読む 1 件（V74 のスキャン帯と同じ間隔）。 */
export async function getCounterSession(sessionId: string, timeoutMs?: number): Promise<CounterSession> {
  const res = await client.get<CounterSession>(`/counter/sessions/${sessionId}`, timeoutMs ? { timeout: timeoutMs } : undefined);
  return res.data;
}

/** Authenticated PC choice for this session's current strong document evidence. */
export interface CounterDocumentCustomerChoiceContext {
  sessionId: string;
  pcTabKey: string;
  intakeId: number;
  intakeSha256: string;
  expectedPcCustomerId: number | null;
}
export type CounterDocumentCustomerChoice = Omit<CounterDocumentCustomerChoiceContext, 'sessionId'> & {
  chosenCustomerId: number;
};
export async function getCounterDocumentCustomerChoice(sessionId: string, pcTabKey: string): Promise<CounterDocumentCustomerChoiceContext> {
  const res = await client.get<CounterDocumentCustomerChoiceContext>(`/counter/sessions/${sessionId}/document-customer-choice`, { params: { pcTabKey } });
  // Jackson NON_NULL omits the unselected value; the CAS request still sends explicit null.
  return { ...res.data, expectedPcCustomerId: res.data.expectedPcCustomerId ?? null };
}
export async function chooseCounterDocumentCustomer(sessionId: string, body: CounterDocumentCustomerChoice): Promise<CounterDocumentCustomerChoiceContext> {
  const res = await client.post<CounterDocumentCustomerChoiceContext>(`/counter/sessions/${sessionId}/document-customer-choice`, body);
  return res.data;
}

/**
 * 🔴 客が OCR で「法人」を選んで会社を待っている受付へ、PC が会社を指定する（2026-10-10 P0・死路の出口）。
 * 会社がまだ無い受付だけ。不可は 409 {@code COUNTER_PC_COMPANY_NOT_ASSIGNABLE}（理由の文つき）。
 */
export async function assignCounterPcCompany(sessionId: string, pcTabKey: string, customerId: number, source?: 'AUTO_CREATED'): Promise<void> {
  await client.post(`/counter/sessions/${sessionId}/document-customer-choice/pc-company`, { pcTabKey, customerId, ...(source ? { source } : {}) });
}

/** 会社待ちの受付で、PC に手で入った会社名から同じ会社（同名・同じ登録番号の法人）を探して指定する。無ければ NONE（冪等・大王 2026-10-10） */
export interface CounterPcCompanyAutoResult { outcome: 'ASSIGNED' | 'NONE' | 'ALREADY'; customerId?: number | null; sameNameCount?: number }
export async function autoAssignCounterPcCompany(sessionId: string, pcTabKey: string, name: string, invoiceRegistration?: string): Promise<CounterPcCompanyAutoResult> {
  const res = await client.post<CounterPcCompanyAutoResult>(`/counter/sessions/${sessionId}/document-customer-choice/pc-company/auto`,
    { pcTabKey, name, ...(invoiceRegistration ? { invoiceRegistration } : {}) });
  return res.data;
}

/** P0 A（大王 2026-10-10）: 署名後に PC が決める受付（待認）の候補。lastVisit・hasStoredFront・conflict（本次の証件と硬く食い違う＝選べない） */
export interface CounterIdentityCandidate {
  customerId: number; name: string; plateNo: string; lastVisit: string | null; hasStoredFront: boolean; conflict: boolean;
}
export interface CounterIdentityContext {
  sessionId: string; version: string; status: string; reason: string; intakeId: number;
  person: { name?: string; address?: string; phone?: string };
  candidates: CounterIdentityCandidate[];
}
export async function getCounterIdentity(sessionId: string, pcTabKey: string): Promise<CounterIdentityContext> {
  return (await client.get<CounterIdentityContext>(`/counter/sessions/${sessionId}/identity`, { params: { pcTabKey } })).data;
}
/** SAME＝この方（証件を挂ける・主档は変えない）／NEW＝新しいお客様（確認済みの申告と証件で作る） */
export async function decideCounterIdentity(sessionId: string, body: { pcTabKey: string; version: string; choice: 'SAME' | 'NEW'; customerId?: number }):
  Promise<{ customerId: number; created: boolean; documentId: number }> {
  return (await client.post<{ customerId: number; created: boolean; documentId: number }>(`/counter/sessions/${sessionId}/identity`, body)).data;
}

/** 「別の人」: 車号＋姓の自動認定を取り消して選択頁へ戻す（PC の操作員・署名/受け取り前のみ。409 は理由つき） */
export async function undoCounterAutoRecognition(sessionId: string, body: { pcTabKey: string; intakeId: number; intakeSha256: string; expectedCustomerId: number }): Promise<{ sessionId: string; intakeId: number; intakeSha256: string; candidateIds: number[] }> {
  const res = await client.post<{ sessionId: string; intakeId: number; intakeSha256: string; candidateIds: number[] }>(`/counter/sessions/${sessionId}/document-customer-choice/undo-auto-recognition`, body);
  return res.data;
}

/** その伝票タブにぶら下がっている生きた受付 ——「待機中」小牌の母数（裁定 62-5c）。 */
/** 保存済み伝票の表示専用回执。受付の操作・復元には使わない。 */
/** 保存済み伝票の回执。signedAt・printTrigger（2026-11-24）は読み込み直した後も「署名後に刷る」档を判定するため（旧い後端は返さない＝確認を待つ） */
export type CounterDetailsReceipt = Pick<CounterSession, 'id' | 'status' | 'detailsConfirmedAt' | 'details'>
  & Partial<Pick<CounterSession, 'signedAt' | 'printTrigger'>> & { slipId: number };
export async function getCounterDetailsReceipt(slipId: number): Promise<CounterDetailsReceipt | null> {
  const res = await client.get<CounterDetailsReceipt>(`/counter/slips/${slipId}/details-receipt`);
  return res.status === 204 ? null : res.data;
}

export async function listCounterSessionsByTab(pcTabKey: string, timeoutMs?: number): Promise<CounterSession[]> {
  // timeoutMs: 押した釦が待つ所だけ渡す（axios の既定は無期限・長ポーリングを巻き込まないよう全体の既定は変えない）
  const res = await client.get<CounterSession[]>('/counter/sessions', { params: { pcTabKey }, ...(timeoutMs ? { timeout: timeoutMs } : {}) });
  return res.data;
}

/**
 * 一時中断。<b>内容は残る</b>（裁定 62-5a）。客が車のナンバーを見に出たとき用。
 * iPad は待機へ戻り、次の客を受けられる。
 */
export async function suspendCounterSession(sessionId: string): Promise<void> {
  await client.post(`/counter/sessions/${sessionId}/suspend`);
}

export interface CounterRecoverySession {
  sessionId: string;
  pcTabKey?: string | null;
  slipId?: number | null;
  plateNo?: string | null;
  operatorName?: string | null;
  step: string;
  status: string;
  updatedAt: string;
  canManage: boolean;
}
export async function getCounterRecoverySessions(deviceId: string): Promise<CounterRecoverySession[]> {
  return (await client.get<CounterRecoverySession[]>(`/counter/devices/${deviceId}/recovery`)).data;
}
export async function recoverCounterSession(deviceId: string, session: CounterRecoverySession, action: 'SUSPEND' | 'RESUME' | 'END'): Promise<void> {
  await client.post(`/counter/sessions/${session.sessionId}/recovery`, { deviceId, expectedUpdatedAt: session.updatedAt, action });
}

/** Ends only the confirmed old reception and starts fresh OCR atomically. Never blindly retry an uncertain POST. */
export async function restartCounterSession(body: RequestCounterSessionBody, session: CounterRecoverySession): Promise<string> {
  const result = await client.post<{ sessionId: string }>(`/counter/sessions/${session.sessionId}/restart`,
    { ...body, expectedUpdatedAt: session.updatedAt });
  return result.data.sessionId;
}

export async function endCounterSession(deviceId: string, session: CounterRecoverySession): Promise<void> {
  await recoverCounterSession(deviceId, session, 'END');
}

export interface CounterRecoveryResult {
  status: string;
  /** Server version for the same exact reception, never compared with the browser clock. */
  updatedAt?: string;
  restartedSessionId?: string | null;
  restartedStatus?: string | null;
}
export async function resolveCounterRestart(deviceId: string, session: CounterRecoverySession, pcTabKey: string): Promise<CounterRecoveryResult> {
  return (await client.get<CounterRecoveryResult>(`/counter/sessions/${session.sessionId}/recovery-result`,
    { params: { deviceId, pcTabKey } })).data;
}
export async function resolveCounterEnd(deviceId: string, session: CounterRecoverySession): Promise<CounterRecoveryResult> {
  return (await client.get<CounterRecoveryResult>(`/counter/sessions/${session.sessionId}/recovery-result`,
    { params: { deviceId } })).data;
}

/** 中断からの復帰（受付条の「待機中」小牌を押したとき）。端末が埋まっていれば 409。 */
export async function resumeCounterSession(sessionId: string): Promise<void> {
  await client.post(`/counter/sessions/${sessionId}/resume`);
}

/** 取消。<b>内容は捨てる</b>（裁定 4-3）。中断と混ぜないこと。 */
/** 明細の確認（V134）。無ければ null ＝「お客様確認：未」。確認の有無で印刷は止めない */
export interface CounterDetailConfirmation {
  kind: 'SALE' | 'PURCHASE';
  confirmedAt: string;
  confirmedTotal?: number | null;
  hasSignature: boolean;
  /** 確認済みで iPad に明細が出たまま（PC の「iPad を閉じる」か「印刷成功」まで。記入では閉じない） */
  ipadShowing: boolean;
  closedAt?: string | null;
  closedReason?: string | null;
  /** 明細が直されて、この確認は古くなった */
  stale: boolean;
  /** 印刷を出して秒読み中の残り（ms）。秒読みしていなければ null（裁定 253〔仮番〕） */
  autoCloseInMs?: number | null;
  /** 自動で（または「印刷成功」で）閉じた明細を、もう一度 iPad に出せる */
  reshowable?: boolean;
  /** 再表示したいが、iPad は別のお客様の接客中 */
  ipadBusy?: boolean;
}

export async function getCounterDetailConfirmation(sessionId: string, signal?: AbortSignal): Promise<CounterDetailConfirmation | null> {
  const res = await client.get<CounterDetailConfirmation | ''>(`/counter/sessions/${sessionId}/detail-confirmation`, { signal });
  return res.status === 204 || !res.data ? null : res.data;
}

/** 販売の確認署名の画像（「署名を見る」）。data URL で返す */
export async function getCounterDetailConfirmationSignature(sessionId: string): Promise<string> {
  const res = await client.get<Blob>(`/counter/sessions/${sessionId}/detail-confirmation/signature`, { responseType: 'blob' });
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(res.data);
  });
}

/** 前のお客様の確認画面が iPad に出たままで次を渡せなかった（409 code=IPAD_RESIDENT）。その受付 id を返す */
export function counterIpadResidentSession(err: unknown): string | null {
  const data = (err as { response?: { status?: number; data?: { code?: unknown; residentSessionId?: unknown } } })?.response;
  if (data?.status !== 409 || data.data?.code !== 'IPAD_RESIDENT') return null;
  return typeof data.data.residentSessionId === 'string' ? data.data.residentSessionId : null;
}

/** 「iPad を閉じる」。確認済みで iPad に出ている明細を係員が閉じる口。受付条の「iPad を閉じる」と、印刷結果の「印刷成功」（大王 2026-10-08）から呼ぶ。記入・無操作では閉じない */
export async function closeCounterIpad(sessionId: string, printed = false): Promise<void> {
  // printed=true は「印刷成功」で閉じた印（後から再表示できる）。係員が自分で閉じたときは付けない
  await client.post(`/counter/sessions/${sessionId}/close-ipad`, null, printed ? { params: { printed: true } } : undefined);
}

/** PC が印刷を出した合図。確認済みで iPad に出ている明細の 30 秒の秒読みを始める（確認が無ければ何も起きない） */
/** 取引履歴から刷った: その伝票に結び付いた受付の確認済み明細を 30 秒後に閉じる（裁定 253〔仮番〕） */
export async function markSlipPrintSent(slipId: number): Promise<void> {
  await client.post(`/counter/slips/${slipId}/print-sent`);
}

export async function markCounterPrintSent(sessionId: string): Promise<void> {
  await client.post(`/counter/sessions/${sessionId}/print-sent`);
}

/**
 * 明細の撤回（大王 2026-11-25 問答卡「D 确认前随时撤回（推荐）」）。客が確定を押す前なら、送った明細を iPad から下ろす。
 * printed=true ＝その版をもう刷りに出していた（PC は「前の紙は破棄」を出す）。客が確定済み・未送信なら 409
 */
export async function withdrawCounterDetails(sessionId: string): Promise<{ printed: boolean }> {
  const { data } = await client.post<{ printed?: boolean }>(`/counter/sessions/${sessionId}/withdraw-details`);
  return { printed: data?.printed === true };
}

/** 受付（買取）の伝票を刷る時機（全店で 1 つ・大王 2026-11-24）。history は新しい順・最大 20 件 */
export interface CounterPrintSettings {
  printTrigger: 'SIGNED' | 'CONFIRMED';
  updatedAt?: string | null;
  updatedBy?: string | null;
  history?: { from: string; to: string; at: string; by: string }[];
}

export async function getCounterPrintSettings(): Promise<CounterPrintSettings> {
  return (await client.get('/counter-print-settings')).data;
}

/** 管理者だけ。変えると全 PC にすぐ効き、誰が・いつ・何から何へを残す */
export async function updateCounterPrintSettings(printTrigger: 'SIGNED' | 'CONFIRMED'): Promise<CounterPrintSettings> {
  return (await client.put('/counter-print-settings', { printTrigger })).data;
}

/** 「再表示」。自動で閉じた確認済みの明細を iPad にもう一度出す（30 秒で閉じる）。iPad が接客中・再表示できない確認は 409 */
export async function reshowCounterIpad(sessionId: string): Promise<void> {
  await client.post(`/counter/sessions/${sessionId}/reshow-ipad`);
}

/** 拆単 B2: 2 人目の証明書が 1 人目と同じか。ready=false は読み取り中（少し後で聞き直す） */
export async function getSplitSamePerson(firstId: string, secondId: string): Promise<{ ready: boolean; same: boolean }> {
  return (await client.get(`/counter/sessions/${firstId}/split-same-person`, { params: { other: secondId } })).data;
}

/** 拆単 B2: 1 人目の受付を署名の段へ開き直す（前の署名は記録に残る・2 人目の受付は閉じる） */
export async function reopenSplitForResign(firstId: string, cancelSessionId: string | null, kind: 'same' | 'return'): Promise<void> {
  await client.post(`/counter/sessions/${firstId}/split-resign`, { cancelSessionId, kind });
}

/** 拆単を元へ戻す: 元の受付の開き直しと枚の作廃を 1 つの取引で（どちらかが断られたら何も動かない） */
export async function reopenSplitAndVoid(firstId: string, cancelSessionId: string | null, voidSlipIds: number[], reason: string, operator: string): Promise<void> {
  await client.post(`/counter/sessions/${firstId}/split-return-void`, { cancelSessionId, voidSlipIds, reason, operator });
}

export async function cancelCounterSession(sessionId: string, reason?: string, timeoutMs?: number): Promise<void> {
  await client.post(`/counter/sessions/${sessionId}/cancel`, { reason: reason ?? null }, timeoutMs ? { timeout: timeoutMs } : undefined);
}

/** 操作員が受け取った。ここを通って初めて主档へ書く資格ができる。 */
/** 伝票を消したとき、受け取ったが結び付いていない受付をタブから放す（記録は残る・0 の決定 2026-09-27） */
export async function releaseCounterSessionFromTab(sessionId: string): Promise<void> {
  await client.post(`/counter/sessions/${sessionId}/release-tab`);
}

export async function collectCounterSession(sessionId: string): Promise<CounterSession> {
  const res = await client.post<CounterSession>(`/counter/sessions/${sessionId}/collect`);
  return res.data;
}

// ================================================================
// 端末の登録簿（ADMIN）
// ================================================================

/**
 * この PC の既定 iPad が送れる状態か。<b>操作員が呼べる</b>（端末一覧は ADMIN だが、これは違う）。
 *
 * <p>返すのは「その 1 台が送れるか」だけで、名簿でも他の端末の存在でもない。</p>
 */
export async function getCounterDeviceState(deviceId: string | null): Promise<CounterDeviceState> {
  const res = await client.get<CounterDeviceState>('/counter/device-state', {
    params: deviceId ? { deviceId } : {},
  });
  return res.data;
}

export async function listCounterDevices(): Promise<CounterDeviceList> {
  const res = await client.get<CounterDeviceList>('/counter/devices');
  return res.data;
}

/**
 * 受付の無操作タイムアウト（分・1〜60）を変える（V121・大王 2026-09-26「默认3分钟，后台可调节」）。ADMIN のみ。
 * 戻り値は保存された値。<b>次に客が操作した時から</b>効く。
 */
export async function updateCounterIdleMinutes(minutes: number): Promise<number> {
  const res = await client.put<{ minutes: number }>('/counter/idle-minutes', { minutes });
  return res.data.minutes;
}

/** 1 台だけ無効化する（裁定 63-4: 予備機も長期資格を持つので丸ごとではなく 1 台ずつ）。 */
export async function revokeCounterDevice(deviceId: string): Promise<void> {
  await client.post(`/counter/devices/${deviceId}/revoke`);
}

/**
 * 1 台だけ「いま更新」（ADMIN・大王 2026-10-27）。営業中は音の出る iPad を新しい版へ読み直させないので、
 * 急ぎの直しを今すぐ届けたいときの出口。iPad は手が空いたときに 1 回だけ読み直す。
 */
export async function reloadCounterDevice(deviceId: string): Promise<void> {
  await client.post(`/counter/devices/${deviceId}/reload`);
}

/** DELETED=行ごと消した / HIDDEN=受付・署名に使われていたので行を残して一覧から隠した（V115） */
export type CounterDeviceDeleteOutcome = 'DELETED' | 'HIDDEN';

/** 使えなくなった端末を一覧から消す（ADMIN）。まだ使える端末は 409。 */
export async function deleteCounterDevice(deviceId: string): Promise<CounterDeviceDeleteOutcome> {
  const res = await client.delete<{ outcome: CounterDeviceDeleteOutcome }>(`/counter/devices/${deviceId}`);
  return res.data.outcome;
}

/**
 * iPad へ見せる内容を差し替える（明細を送る）。
 *
 * <p>🔴 <b>操作員が押したときだけ送る。</b>打っている途中の半端な明細が
 * 客の画面に流れると、客は「まだ増えるのか」が判らず、操作員は直すたびに
 * 客の視線を引く。送る瞬間を人が決める（裁定 47-4: 打つのは並行でよいが、
 * 金額が決まるのは最後）。</p>
 */
/**
 * 厳格な便（本人確認が要る）で、客が本当に電話・住所を持っていないときに操作員が放行する（大王 2026-10-11）。
 * 客は平板で「とばす」を使えない —— 出口はこの PC の 1 押しだけ。誰がいつ放行したかはサーバーが控える。
 * `NAME`: OCR が氏名を読み違えたとき、操作員が証明書の実物を見て申告の氏名（`name`）が同じと確かめる。
 */
export function recordCounterContactWaiver(sessionId: string, field: 'PHONE' | 'ADDRESS'): Promise<void>;
export function recordCounterContactWaiver(sessionId: string, field: 'NAME', name: string): Promise<void>;
export async function recordCounterContactWaiver(sessionId: string, field: 'PHONE' | 'ADDRESS' | 'NAME', name?: string): Promise<void> {
  await client.post(`/counter/sessions/${sessionId}/contact-waiver`, field === 'NAME' ? { field, name } : { field });
}

export async function pushCounterDisplay(sessionId: string, displayJson: string,
  verificationItems?: { productId: number; amount: number }[]): Promise<void> {
  await client.put(`/counter/sessions/${sessionId}/display`, { displayJson, verificationItems });
}

/**
 * 門の出口「口頭で確認しました」（0 の決定 2026-09-27・草稿 J）。理由は必須、「その他」は備考も必須。
 * 誰が押したかは後端が操作員の資格から取る。
 */
export async function postVerbalConfirmation(slipId: number, reason: string, note: string): Promise<void> {
  await client.post('/counter/details-verbal-confirmation', { slipId, reason, note });
}

/**
 * 買取で iPad が使えないとき、受付に印を押して畳む（署名なしで進める）。保存済みの伝票があれば `slipId` を渡すと
 * 伝票番号つきで監査ログへ残る。誰が押したかは後端が操作員の資格から取る。
 */
export async function recordIpadUnavailable(
  sessionId: string, reason: string, note: string, slipId?: number | null,
): Promise<void> {
  await client.post(`/counter/sessions/${sessionId}/ipad-unavailable`, { reason, note, ...(slipId != null ? { slipId } : {}) });
}

/** 受付が無い伝票（iPad へ渡せなかった）に、同じ記録を伝票の監査ログへだけ残す。再送しても行は増えない */
export async function recordIpadUnavailableForSlip(slipId: number, reason: string, note: string): Promise<void> {
  await client.post(`/counter/slips/${slipId}/ipad-unavailable`, { reason, note });
}

/**
 * 操作員が PC で直した車牌の格だけを送る。明細と違い<b>直すたびに送る</b>（客が iPad で待っている・
 * 大王 2026-09-27 09:3x）。変えていない格は積まない —— 客が直したばかりの値を古い値で上書きする。
 */
export async function putCounterPlate(sessionId: string,
  fields: Partial<Record<'plateRegion' | 'plateClass' | 'plateKana' | 'occupation', string>> & {pcTabKey?:string; historyCar?:string}): Promise<void> {
  await client.put(`/counter/sessions/${sessionId}/plate`, fields);
}

/**
 * 計量中の品目数（G3・裁定 185 ②）。PC で品名の入った行の数が<b>変わったときだけ</b>送る。
 * 🔴 件数だけ —— 金額・品名・重量は積まない（まだ決まっていない数字を客に見せない）。
 */
export async function putCounterWeighing(sessionId: string, items: number): Promise<void> {
  await client.put(`/counter/sessions/${sessionId}/weighing`, { items });
}

/** 署名の控え。{@code pngBase64} は見た目、{@code meta} は「どう書かれたか」。 */
export interface CounterSignature {
  meta: {
    id: string;
    sessionId: string;
    slipId?: number | null;
    imageWidth: number;
    imageHeight: number;
    pointCount: number;
    strokeCount: number;
    durationMs: number;
    hasPressure: boolean;
    inputKind: string;
    signedTotal?: number | null;
    capturedAt?: string | null;
  };
  pngBase64?: string | null;
}

/** まだ書かれていなければ 404 —— 呼び出し側は「無い」として扱う。 */
export async function getCounterSignature(sessionId: string): Promise<CounterSignature> {
  const { data } = await client.get<CounterSignature>(`/counter/sessions/${sessionId}/signature`);
  return data;
}

/**
 * 受け取った受付に伝票を結び付ける（V94）。
 *
 * <p>🔴 これを呼ばないと署名の {@code slip_id} が NULL のままで、
 * 三連票の「ごサイン」枠が<b>空で刷られる</b>（例外も出ず、テストも緑のまま）。</p>
 */
/**
 * @param contactId 便5。法人のとき「今日来た担当者」。写しはその人の物として入る。
 *                  個人客は null —— 🔴 <b>省略可能にしない</b>。渡し忘れると法人の
 *                  2 人目の写しが 1 人目を上書きし、画面にも記録にも何も出ない。
 */
export async function attachCounterSlip(sessionId: string, slipId: number,
                                        contactId: number | null, replaceVisitVerification?: boolean,pcTabKey?:string): Promise<AttachSlipResult> {
  const { data } = await client.post<AttachSlipResult>(
    `/counter/sessions/${sessionId}/attach-slip`, { slipId, contactId, ...(replaceVisitVerification ? {replaceVisitVerification:true} : {}),...(pcTabKey ? {pcTabKey} : {}) });
  // 旧い後端は 204（本文なし）。その版では「移せなかった」を知る術が無いので、
  // <b>黙って成功扱いにはせず</b>「移す物が無かった」と同じ顔にする（警告も出さない）
  return data ?? { attempted: false, handedOver: false, reason: null };
}

/** 履歴印刷前の結び付けを待つ上限。遅い後端・錠待ちで印刷を止めない（超えたら結ばずに刷る） */
export const HISTORY_PRINT_LINK_TIMEOUT_MS = 5_000;

/**
 * 取引履歴から刷る直前に、署名済みで未結び付けの受付を探して結ぶ（裁定 252〔仮番〕・大王 2026-11-10「A」）。
 *
 * <p>🔴 <b>投げない</b>。通信断・古い後端（404）・5 秒待っても返らないときも null を返すだけ —— 履歴の印刷を止めない。
 * 何を画面に言うかは `utils/historyPrintSignature.ts`。</p>
 */
export async function linkSignatureForHistoryPrint(slipId: number): Promise<HistoryPrintSignatureResult | null> {
  try {
    const { data } = await client.post<HistoryPrintSignatureResult>(
      `/counter/slips/${slipId}/link-signature-for-print`, undefined, { timeout: HISTORY_PRINT_LINK_TIMEOUT_MS });
    return data ?? null;
  } catch {
    return null;
  }
}

/** 再試行は人が押してから待つ口（印刷は既に出ている）。遅い台帳の書き直しでも途中で切らない長さ */
export const POST_ATTACH_RETRY_TIMEOUT_MS = 15_000;

/**
 * 結べた後の後始末（写し・主档・台帳）を 1 枚やり直す（監査 08-swallow P1）。
 * 🔴 投げない: 通信断・古い後端（404）は null —— 呼び手は「まだ直っていない」と扱う。
 */
export async function retryPostAttach(slipId: number): Promise<PostAttachRetryResult | null> {
  try {
    const { data } = await client.post<PostAttachRetryResult>(
      `/counter/slips/${slipId}/retry-post-attach`, undefined, { timeout: POST_ATTACH_RETRY_TIMEOUT_MS });
    return data ?? null;
  } catch {
    return null;
  }
}

/**
 * 伝票を結び付けた結果。<b>客が iPad で読ませた証件が、その客の写しへ移せたか</b>。
 *
 * <p>🔴 2026-09-18 まで後端は 204 を返しており、移し替えが失敗しても画面は
 * 完全に正常に見えた。本番で 4 回の受付が 4 回とも失敗していたのに誰も気付けなかった
 * （`degrade-silently-is-a-lie-on-screen`）。</p>
 *
 * ⚠️ `attempted=false` は<b>正常</b>（移す写しがそもそも無かった）。警告を出さないこと。
 */
export interface AttachSlipResult {
  /** 移すべき写しが在ったか */
  attempted: boolean;
  /** 実際に移せたか */
  handedOver: boolean;
  /** 移せなかった理由（例外のクラス名。PII は含まない） */
  reason?: string | null;
  /**
   * 写しが渡った後、証件の内容へ自動で揃えた項目（大王 2026-09-27・裁定表 #352）。
   * {@code field} は name / address / birthDate。揃えなかった・旧い後端なら空か欠落
   */
  transcribed?: Array<{ field: 'name' | 'address' | 'birthDate'; before: string; after: string }>;
  /** 護欄で自動では揃えなかった（裁定 190〔仮番〕）。付け足しの項目で、無い・null なら「今回は何も無い」（未決のカードは消さない・{@link nextAutofillHeld}） */
  autofillHeld?: CounterAutofillHeld | null;
}

/** 護欄の片側（今の登録／今回の証件）。生年月日は yyyy-MM-dd */
export interface CounterAutofillSide { name: string | null; address: string | null; birthDate: string | null }

/** 後端 {@code CounterIdAutoTranscribeService.Held} */
export interface CounterAutofillHeld {
  reason: 'NAME_MISMATCH' | 'BIRTH_CONFLICT' | 'SAME_PLATE_SURNAME';
  customerId: number;
  current: CounterAutofillSide;
  document: CounterAutofillSide;
  /** 今回の証件を読んだ時刻（LocalDateTime の文字列）。無ければ null */
  documentReadAt: string | null;
  /** 今の客が先頭。{@code hasIdImage=false} は今の客だけ（件数に入れない）。小図は /customers/id-thumbs で取る */
  candidates: Array<{ customerId: number; name: string; plateNo: string | null; lastVisit: string | null; birthDate: string | null; hasIdImage: boolean }>;
  moreCandidates: number;
}

/** 「証明書に合わせる」（護欄は掛けないが前提と楽観錠は後端が見る）。書いた項目を返す（既に揃っていれば空） */
export async function applyCounterAutofill(sessionId: string,
  body: { slipId: number; customerId: number; expected: CounterAutofillSide; expectedDocument: CounterAutofillSide }):
  Promise<Array<{ field: string; before: string; after: string }>> {
  return (await client.post(`/counter/sessions/${sessionId}/autofill/apply`, body)).data;
}

/** 「今の登録のまま」: 主档は変えず、この受付では二度と出さない */
export async function keepCounterAutofill(sessionId: string, body: { slipId: number; customerId: number }): Promise<void> {
  await client.post(`/counter/sessions/${sessionId}/autofill/keep`, body);
}

/** 設定→受付端末: その端末をいま何が押さえているか（BOARD #41・ADMIN）。顧客名は来ない */
export async function getCounterDeviceOccupancy(
  deviceId: string,
): Promise<import('../utils/counterDeviceOccupancy').CounterDeviceOccupancyDto> {
  const res = await client.get(`/counter/devices/${deviceId}/occupancy`);
  return res.data;
}

/**
 * 🔴 強制解放（BOARD #41・ADMIN）。その端末の終わっていない受付を全部片付ける。取り消せない。
 * 客が同意して送信した申告は残る（既存の取消と同じ）。
 */
export async function forceReleaseCounterDevice(deviceId: string): Promise<number> {
  const res = await client.post<{ released: number }>(`/counter/devices/${deviceId}/force-release`);
  return res.data.released;
}

/* ══════════════════ 受付の回（営業の回・テストの回）V123・BOARD #66 ══════════════════ */

/** 回に入った平板。登録端末は登録した名前、今日だけは付けた名前、テストの回は「N 台目」 */
export interface CounterShiftDevice {
  id: string;
  name: string;
  joinedAt?: string;
  lastSeenAt?: string | null;
  /** 見ている PC と同じネットワークか（2026-10-19・番地は出さない）。古い後端は送らない */
  network?: CounterNetwork | null;
  /** 登録端末なら登録簿の id（V166）。🔴 PC は毎日変わる回の端末 id ではなくこれで送り先を覚える */
  registeredTerminalId?: string | null;
  /** 今日だけ使う端末（0:00 で切れる）。送り先の一覧で黄色に出す */
  todayOnly?: boolean | null;
}

/** 開いている回。{@code GET /counter/shifts} は営業の回と<b>自分が開いた</b>テストの回だけを返す */
export interface CounterShift {
  id: string;
  mode: CounterShiftMode;
  /**
   * 今日のコード（6 桁）。テストの回と、二段の上線の第 1 段の間の営業の回だけ。
   * 🔴 「未登録の端末を通さない」を入れた後の営業の回は null（登録端末は鍵で入る）
   */
  code: string | null;
  openedBy: string;
  openedAt: string;
  devices: CounterShiftDevice[];
  /**
   * 明細待ちスロットの開関（2026-11-18・裁定 243 で止めている間は false）。PC 右上の当たりの札が、
   * 切れている間は問いを打たないために読む。判らなければ null／無し（今までどおり聞く）
   */
  perkLotteryOn?: boolean | null;
}

export async function listCounterShifts(): Promise<CounterShift[]> {
  const res = await client.get<CounterShift[]>('/counter/shifts');
  return (res.data ?? []).map((s) => ({ ...s, devices: s.devices ?? [] }));
}

/** 営業開始（LIVE）／テスト開始（TEST）。開いていればその回が返る（2 度押してもコードは増えない） */
export async function openCounterShift(mode: CounterShiftMode): Promise<CounterShift> {
  const res = await client.post<CounterShift>('/counter/shifts', { mode });
  return { ...res.data, devices: res.data.devices ?? [] };
}

export async function closeCounterShift(shiftId: string): Promise<void> {
  await client.post(`/counter/shifts/${shiftId}/close`);
}

/** PCで明示された同客の、署名・収下・伝票挂接済み手入力だけ。影像/署名は含めない。 */
export interface CounterManualProfile { sourceSessionId: string; declared: { name?: string; address?: string; phone?: string; age?: string; registrationKind?: string } }
export async function getCounterManualDeclaration(sessionId: string, customerId: number): Promise<CounterManualProfile | null> {
  return (await client.get<CounterManualProfile | null>(`/counter/sessions/${sessionId}/manual-declaration`, { params: { customerId } })).data;
}
export async function reuseCounterManualDeclaration(sessionId: string, customerId: number, sourceSessionId: string): Promise<void> {
  await client.post(`/counter/sessions/${sessionId}/manual-declaration/reuse`, { customerId, sourceSessionId });
}

/** 「我们代为输入」: 操作員が転記した申告を iPad の確認へ渡す（来源は後端が OPERATOR_TRANSCRIBED と刻む） */
export interface CounterOperatorDeclarationBody { name: string; address: string; phone: string; age: string; registrationKind: 'INDIVIDUAL' | 'SOLE_PROPRIETOR' }
export async function transcribeCounterOperatorDeclaration(sessionId: string, body: CounterOperatorDeclarationBody): Promise<void> {
  await client.post(`/counter/sessions/${sessionId}/operator-declaration`, body);
}

/** OCR 平板 v3.2 T3a ⑥: 客が平板で書いた住所を、主档に住所の無い個人へ押した保存で登録する（上書きしない） */
export async function registerCounterDeclaredAddress(sessionId: string): Promise<{ address?: string | null }> {
  return (await client.post<{ address?: string | null }>(`/counter/sessions/${sessionId}/register-declared-address`)).data;
}

/** 「客户资料」弹窗（⑦）: 客の申告・操作員の訂正層・主档の今の値。客が署名した申告は書き換わらない */
export interface CounterContactFields { name?: string | null; address?: string | null; phone?: string | null }
export interface CounterContactView {
  customerId: number | null;
  declared: CounterContactFields | null;
  correction: { version?: string; at?: string; operatorName?: string; fields?: CounterContactFields } | null;
  master: CounterContactFields | null;
}
export async function getCounterContactInfo(sessionId: string): Promise<CounterContactView> {
  return (await client.get<CounterContactView>(`/counter/sessions/${sessionId}/contact-info`)).data;
}
export interface CounterContactCorrectionBody {
  expectedName: string; expectedAddress: string; expectedPhone: string;
  name?: string; address?: string; phone?: string;
}
/** 押した保存だけが主档（氏名・住所・電話）と受付の訂正層を書く。expected が今の主档と違えば 409 */
export async function postCounterContactCorrection(sessionId: string, body: CounterContactCorrectionBody): Promise<{ customer: { name?: string; address?: string; phone?: string } }> {
  return (await client.post<{ customer: { name?: string; address?: string; phone?: string } }>(`/counter/sessions/${sessionId}/contact-correction`, body)).data;
}

/** 「OCR へ渡す」を押す前に、iPad の道を後端の同じ判断で聞く（大王 2026-12-06）。書かない・受付を開かない */
export async function getCounterHandoffPreview(customerId:number,testMode:boolean,signal?:AbortSignal):Promise<HandoffPreview>{
 return (await client.get<HandoffPreview>('/counter/handoff-preview',{params:{customerId,testMode},signal})).data;
}
export async function getCounterStoredFront(sessionId:string,pcTabKey:string):Promise<unknown>{
 return (await client.get<unknown>('/counter/sessions/'+sessionId+'/stored-front',{params:{pcTabKey}})).data;
}
/** 法人の司機直接署名（Q-21）: PC が選んだ司機の旧写しが使えるか／採用する */
export async function getCounterStoredFrontDriver(sessionId:string,pcTabKey:string):Promise<unknown>{
 return (await client.get<unknown>('/counter/sessions/'+sessionId+'/stored-front/driver',{params:{pcTabKey}})).data;
}
export async function adoptCounterStoredFrontDriver(sessionId:string,request:DriverAdoptRequest):Promise<unknown>{
 return (await client.post<unknown>('/counter/sessions/'+sessionId+'/stored-front/driver/adopt',request)).data;
}
/** 旧写しを採用した受付の車号を PC の番号へ揃える。揃えられない受付は followed=false で何も変わらない */
export async function followCounterStoredFrontPlate(sessionId:string,request:{pcTabKey:string;customerId:number;plateNo:string}):Promise<{followed:boolean}>{
 return (await client.put<{followed:boolean}>('/counter/sessions/'+sessionId+'/stored-front/plate-no',request)).data;
}
export async function adoptCounterStoredFront(sessionId:string,request:StoredFrontAdoptRequest):Promise<unknown>{
 return (await client.post<unknown>('/counter/sessions/'+sessionId+'/stored-front/adopt',request)).data;
}

/** 客の「違います」に応じる: {@code name} があれば会社名を直して（顧客マスタへ）OCR へ戻す。無ければ「このままで OK」 */
export async function resolveCounterCompanyCheck(sessionId: string, pcTabKey: string | null | undefined, name?: string): Promise<void> {
  await client.post(`/counter/sessions/${sessionId}/company-check/resolve`, { pcTabKey: pcTabKey ?? null, ...(name != null ? { name } : {}) });
}

/** 「お客様が会社名を直しました」の札を閉じる（顧客マスタは直ったまま） */
/** 特典の札を PC で閉じる（× ）。出納帳へ記入しても後端が出さなくなる */
export async function ackCounterPerkChoice(sessionId: string, pcTabKey: string | null | undefined): Promise<void> {
  await client.post(`/counter/sessions/${sessionId}/perk-choice/ack`, { pcTabKey: pcTabKey ?? null });
}

export async function ackCounterCompanyCheck(sessionId: string, pcTabKey: string | null | undefined): Promise<void> {
  await client.post(`/counter/sessions/${sessionId}/company-check/ack`, { pcTabKey: pcTabKey ?? null });
}

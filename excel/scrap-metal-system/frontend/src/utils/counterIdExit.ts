import type { TranslationKey } from '../i18n/types';

/**
 * 「身分証が出せない／読めない」ときに、<b>操作員が</b>選ぶ道。
 *
 * <h2>なぜ客の側に置かないか（大王の裁定 2026-09-18）</h2>
 * 原話「这个控制权在操作员，不要客户自己，不能让客户选择扫描还是不扫描。如果我们再三确认，
 * 实在没有，我们认定的话，我们来选择让客户手动输入，或我们代劳输入等」。
 *
 * <p>それまでは iPad の読み取り画面に「証明書をお持ちでない方」という釦が在り、
 * 客が自分で押すと申告の頁へ進めた。＝ <b>今日は身分証を出さない、を客が決められた</b>。
 * 裁定はこれを禁じている。道そのものは変わらない —— <b>押す手だけが変わる</b>ので、
 * この一覧は PC（受付条）から開く。</p>
 *
 * <h2>並びの根拠（裁定 8・2026-09-17）</h2>
 * 「もう一度読ませる → 操作員が読み取る → お客様に手で入力 → 操作員が手で入力」。
 * 上から順に<b>手間が軽い順</b>で、上 2 つは身分証そのものを諦めていない。
 *
 * <p>🔴 <b>順番に進ませない。</b>裁定 6 は「三条路并排放着随时可切」「系统不判断
 * 第几次该放弃」と言っている。だからこれは<b>並んだ釦</b>であって、案内（ウィザード）ではない。
 * 「N 回失敗したら次へ」のような自動昇格を足さないこと。</p>
 */
export type CounterIdExitRoute = 'CUSTOMER_INPUT' | 'OPERATOR_INPUT';

/** 一覧に並ぶ 1 つ。`kind` が「押したら何が起きるか」を決める。 */
export interface CounterIdExitChoice {
  /**
   * - `CLOSE`  … 何も変えずに閉じる（＝ iPad はそのまま、もう一度読ませる）
   * - `ROUTE`  … 受付の道を決めて iPad へ伝える
   * - `SCANNER`… PC 側の読み取り機を使う
   */
  kind: 'CLOSE' | 'ROUTE' | 'SCANNER';
  /** `kind === 'ROUTE'` のときだけ在る */
  route?: CounterIdExitRoute;
  testId: string;
  labelKey: TranslationKey;
  descKey: TranslationKey;
}

/**
 * 並び順そのものが裁定 8。<b>ここを並べ替えない。</b>
 *
 * <p>⚠️ 先頭が `CLOSE` なのは手抜きではない —— 「もう一度読ませる」は<b>何の状態も変えない</b>
 * （iPad は読み取り画面のまま、操作員が身分証を置き直して読ませるだけ）。
 * 他の 3 つと同じ顔をした釦にすると、<b>押しても何も起きない釦</b>を出すことになる。
 * 裁定どおり 4 つ並べたうえで、先頭は「この窓を閉じる」だと字で言う。</p>
 */
export const COUNTER_ID_EXIT_CHOICES: readonly CounterIdExitChoice[] = [
  {
    kind: 'CLOSE',
    testId: 'counter-idexit-retry',
    labelKey: 'counterIdExit.retry',
    descKey: 'counterIdExit.retryHint',
  },
  {
    kind: 'SCANNER',
    testId: 'counter-idexit-scanner',
    labelKey: 'counterIdExit.scanner',
    descKey: 'counterIdExit.scannerHint',
  },
  {
    kind: 'ROUTE',
    route: 'CUSTOMER_INPUT',
    testId: 'counter-idexit-customer',
    labelKey: 'counterIdExit.customerInput',
    descKey: 'counterIdExit.customerInputHint',
  },
  {
    kind: 'ROUTE',
    route: 'OPERATOR_INPUT',
    testId: 'counter-idexit-operator',
    labelKey: 'counterIdExit.operatorInput',
    descKey: 'counterIdExit.operatorInputHint',
  },
];

/**
 * その選択肢がいま押せるか。押せないときは<b>理由</b>を必ず返す。
 *
 * <p>🔴 押せない釦を<b>消さない</b>（読み取り画面の primary と同じ作法）。消すと
 * 「そんな道は無い」に見えるが、実際には機械が来れば在る道。理由つきで灰色にする。</p>
 */
export function counterIdExitEnabled(
  choice: CounterIdExitChoice,
  env: { scannerOnline: boolean },
): { enabled: true } | { enabled: false; reasonKey: TranslationKey } {
  if (choice.kind === 'SCANNER' && !env.scannerOnline) {
    // 事務所の複合機は 2026-09-19 時点で<b>まだ設置していない</b>（大王が「加一台」と決めた
    // PC 側の読み取り機も未着）。ここを黙って隠すと、機械が来た日に誰も道の存在を知らない。
    return { enabled: false, reasonKey: 'counterIdExit.scannerOffline' };
  }
  return { enabled: true };
}

/**
 * iPad が<b>どの顔</b>を出すか。
 *
 * <p>身分証を読めた便は今までどおり（読み取り → ご確認）。操作員が道を決めた便だけ、
 * ここが分岐する。</p>
 *
 * - `SCAN`     … 読み取り画面のまま（既定。何度でも読み直せる）
 * - `DECLARE`  … 客が自分で打つ（＝古物営業法 規則15条1項<b>4号</b>の道。職業と年齢も要る）
 * - `WAIT`     … 操作員が PC で打っている間の待ち顔
 *
 * <p>🔴 <b>読み取れた事実が最優先。</b>操作員が道を決めた後に身分証が読めた便
 * （例: 待っている間にもう一度置いてみたら通った）は、<b>読めたほうを採る</b> ——
 * 申告は身分証が無い人のための第 2 の道であって、上書きするものではない。</p>
 */
export function resolveCounterIdFace(input: {
  hasIdDoc: boolean;
  route?: CounterIdExitRoute | null;
  /**
   * B2（大王 2026-10-10／10-11）: サーバが明細から「銅なし・1 万円未満・指定品目なし」と決めた便（identityCheck＝NAME_SIGN）。
   * 証件を読まずに<b>氏名と署名だけ</b>で進むので、読み取りの頁は出さず確認の頁（氏名）へ行く。
   * ⚠️ 第④種の申告ではない —— 職業・年齢を求めない（{@link isDeclarationRoute} は道だけを見るので偽のまま）。
   * 操作員が道を決めた便（route あり）はそちらが優先。
   */
  nameSign?: boolean;
}): 'SCAN' | 'DECLARE' | 'WAIT' {
  if (input.hasIdDoc) return 'SCAN';
  if (input.route === 'CUSTOMER_INPUT') return 'DECLARE';
  if (input.route === 'OPERATOR_INPUT') return 'WAIT';
  if (input.nameSign) return 'DECLARE';
  return 'SCAN';
}

/**
 * この受付が古物営業法 規則15条1項<b>4号</b>（申告および署名）で処理されるか。
 *
 * <p>⚠️ <b>台帳へ書く値をここで決めていない。</b>台帳の 2 欄を決めるのは後端の
 * `SlipLegalLedgerService`（銅の判定 `CopperGate` も含めて向こうが唯一の出どころ）。
 * この関数は<b>画面の言葉づかい</b>（職業・年齢の欄を出すか）にだけ使う。
 * 同じ判断を 2 か所に置くと、片方だけ直った日に紙と画面が食い違う。</p>
 */
export function isDeclarationRoute(input: {
  hasIdDoc: boolean;
  route?: CounterIdExitRoute | null;
}): boolean {
  return !input.hasIdDoc && (input.route === 'CUSTOMER_INPUT' || input.route === 'OPERATOR_INPUT');
}

/**
 * 後端が毎回送ってくる読み取り結果を、iPad が<b>拾い直すべきか</b>。
 *
 * <h2>なぜ要るのか（2026-09-19・本番で踏んだ）</h2>
 * 読み取りの結果は端末の画面状態としてしか持たれておらず、<b>再読込・中断からの復帰で消える</b>。
 * 消えたまま客が進むと、送られる申告に証件の鍵が入らず、台帳に
 * 「未提示・申告および署名」と<b>事実と違う</b>ことが刷られる（第④種が要求する
 * 職業・年齢も空のまま）。後端は最初からこの値を送っていた —— 誰も読んでいなかっただけ。
 *
 * <p>🔴 <b>手元にある値を上書きしない。</b>いま台の上で読んだばかりの値のほうが新しい。
 * ここは「忘れた端末が思い出す」ためだけの経路。</p>
 *
 * <p>🔴 <b>`DONE` を「中身が在る」と読み替えない。</b>片面だけ読めた等で空は実際に起きる
 * （`handleRead` が同じ判断をしている）。空を拾うと、客の前に空欄の確認画面が出る。</p>
 */
export function shouldAdoptServerReading(input: {
  reading?: { status?: string | null; name?: string | null; address?: string | null } | null;
  hasLocalReading: boolean;
}): boolean {
  if (input.hasLocalReading) return false;
  const r = input.reading;
  if (!r || r.status !== 'DONE') return false;
  return (r.name ?? '').trim() !== '' || (r.address ?? '').trim() !== '';
}

/**
 * 🔴 <b>申告の頁へ「移す」のは、道がそこへ変わったその一度だけ</b>
 *   （大王 2026-09-19 本番実測「这个明细我也传不过去」の真因）。
 *
 * <h2>何が起きていたか</h2>
 *
 * <p>iPad の効果は {@code if (idFace === 'DECLARE') enterDeclareFace()} と書いてあり、
 * 依存に {@code enterDeclareFace} が入っていた。その関数は {@code advance} →
 * {@code session} に連なるので、<b>PC が明細を送って {@code displayJson} を差し替えた瞬間に
 * 関数の同一性が変わり、効果がもう一度走る</b>。中身は
 * {@code setProfilePage('confirm')} ＋ {@code advance('PROFILE')} なので、
 * <b>3/4 まで進んでいた客が 2/4 へ引き戻され、後端の段まで PROFILE へ巻き戻る</b>。</p>
 *
 * <p>＝ 操作員が「明細を送る」を押すたびに、客は明細を見られなくなる。
 * 押せば押すほど戻る。本番で 2026-09-19 に実測（車号 98・段が DETAILS→PROFILE へ後退）。</p>
 *
 * <h2>形で直す</h2>
 *
 * <p>「いま DECLARE か」ではなく「<b>DECLARE へ変わったか</b>」を条件にする。
 * こうすると、効果が何度走っても<b>値が同じ限り何も起こらない</b> ——
 * 関数の同一性や再描画の回数に振る舞いが依存しなくなる。</p>
 *
 * <p>⚠️ 「一度きり」（受付ごとのフラグ）にはしない —— 操作員が道を
 * 読み取り→申告→読み取り→申告 と替えた便で、2 度目が効かなくなる。</p>
 *
 * @param idFace   いまの顔
 * @param lastSeen 直前にこの判定へ渡した顔（初回は null）
 */
export function shouldEnterDeclareFace(
  idFace: 'SCAN' | 'DECLARE' | 'WAIT',
  lastSeen: 'SCAN' | 'DECLARE' | 'WAIT' | null,
): boolean {
  if (idFace !== 'DECLARE') return false;
  return lastSeen !== 'DECLARE';
}

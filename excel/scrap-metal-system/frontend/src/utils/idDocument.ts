import type {
  DocumentSide,
  IdDocumentOcrFields,
  IdDocumentStatus,
  ScanJob,
  ScanJobMode,
  ScanJobStatus,
  ScannerAgentStatus,
} from '../api/idDocuments';
// 型だけ。文言そのものはここに持たない（言語を跨いで動かない判断だけを置く）。
// 鍵を `TranslationKey` にしておくと、訳を消したときに tsc が落ちる — 画面に
// キー名が出てから気づく、を避けるための保険
import type { TranslationKey } from '../i18n/types';

/**
 * 免許証コピーの<b>判断</b>を全部ここへ置く（`components/` には条件を書かない）。
 *
 * <p>この画面群は jsdom で丸ごと描けないページが多く、JSX の中に条件を書くと
 * 誰も守れない — 2026-08-08 の 2 件はどちらもそれが原因だった。純関数にしておけば
 * vitest が字面ではなく<b>ふるまい</b>を固定できる。</p>
 */

/* ══════════════════ 徽章 ══════════════════ */

export type IdDocumentBadgeState =
  | { kind: 'hidden' }
  | { kind: 'loading' }
  /**
   * いま読み取っている最中（第 2 便 2-B）。裁定 §2.5「進行中 | 顧客名の隣のバッジが
   * 『読み取り中』」。<b>控えの有無より優先する</b> —— 撮り直しの最中に緑の「✓」を
   * 出すと、走っている便が無かったことになる。
   */
  | { kind: 'scanning' }
  /* 🔴 <b>`offer` と `offerUpload` は消した</b>（裁定 2026-09-20・複合機を使わない）。

     `offer`（顧客未定の誘い）は、押した先の入口が 1 つも無くなったので返さなくなった。
     `offerUpload`（「画像を選ぶ」と名乗る小札）は<b>この便の前から既に死んでいた</b> ——
     `resolveIdDocumentBadge` は `offer` か `hidden` しか返しておらず、
     この枝を作る道が 2026-09-18 の「ファイルを選ぶを畳む」以降 1 本も無かった。

     ⚠️ 顧客未定のときの入口は同じ識別行の右端の「iPad へ渡す」。 */
  /**
   * 読み取れたが<b>人がまだ見ていない</b>（琥珀）。控えは在るので赤ではない。
   *
   * <p>計画 §5.3b「介入感は<b>消えないこと</b>で作る」の本体 —— 人が
   * 「反映」か「変更不要」を押すまで降りない。降ろす手段があることが前提で、
   * 無いと常時鳴る警報に化ける（V77 の確認印がその出口）。</p>
   */
  | { kind: 'unconfirmed' }
  | { kind: 'copied'; dateText: string };

/**
 * 伝票画面・顧客詳細の顧客名の横に何を出すか。
 *
 * <p><b>順番に意味がある。</b></p>
 * <ol>
 *   <li>顧客が決まっていない（車号だけ打った・新規客の途中）→ 何も出さない。
 *       状態が残っていても出さない — 前の客の札が新しい伝票へ残る形になる</li>
 *   <li><b>読み取り中 → 「読み取り中」</b>（裁定 §2.5）。控えの有無より先に見る</li>
 *   <li>まだ取れていない かつ 取得中 → 「確認中」</li>
 *   <li><b>取れなかった → 何も出さない。</b>ここを「未コピー」に倒すと、
 *       通信が切れているだけの日に全客が赤くなり、現場は在るコピーを取り直す</li>
 *   <li>控えが在る → 日付つきで済</li>
 *   <li>それ以外 → 未コピー</li>
 * </ol>
 */
export function resolveIdDocumentBadge(input: {
  customerId?: number | null;
  /**
   * 複合機が使えるか。<b>顧客未定の誘いの文言だけ</b>がこれで変わる
   * （{@code offer} ↔ {@code offerUpload}）。渡さなければ従来どおり {@code offer} ——
   * 一键を持たない画面（顧客詳細）はそれでよい。
   */
  availability?: ScannerAvailability;
  status?: IdDocumentStatus | null;
  loading?: boolean;
  /**
   * この顧客あての読み取りが走っている（第 2 便 2-B）。
   * <b>控えの有無より先に見る</b> —— 撮り直しの最中に前の控えの「✓」を出すと、
   * 走っている便が画面から消えたように見える。
   */
  scanning?: boolean;
  /**
   * 顧客区分の<b>合成済みの値</b>（`resolveCustomerKind(...).value`）。
   *
   * <p>🔴 <b>ここで名前から推定しない。</b>推定は後端の `CustomerCategoryResolver`
   * ただ 1 つが持っている。呼び出し側が「人の上書き ?? 後端の推定」を合成して渡す。</p>
   */
  customerKind?: string | null;
}): IdDocumentBadgeState {
  if (input.customerId == null) {
    // 🔴 <b>状態は見ない。</b>顧客が決まっていないのに前の客の控えを出すと、
    //    新しい伝票に他人の「済 ✓」が残る（規則 1 の理由はこれで不変）。
    //    <b>規則は消さず、見る先を変える</b> —— 顧客マスタではなく、
    //    このタブが自分で起こした便だけを見る。
    if (input.scanning === true) return { kind: 'scanning' };
    /* 🔴 <b>顧客が決まっていない間は、小札を出さない</b>（当窓の裁定 2026-09-20）。

       <h3>これは裁定 2026-09-05 を覆していない</h3>

       あの日決まったのは「<b>車号も名前も条件にするな</b>」だった ——
       大王の言い分は「法人なら名刺を受け取った第一時間にスキャン＆コピーする。
       その時点では車牌も名前もまだ入れていない」で、<b>門を付けるな</b>という話。
       いまも門は 1 つも無い。無くなったのは<b>誘った先</b>のほうで、
       複合機を消した（2026-09-20 の裁定）ことで、顧客未定のときに押せる入口は
       <b>1 つも残っていない</b>。門を閉じたのではなく、扉の向こうの部屋が無くなった。

       <h3>出口は塞いでいない —— 同じ行の右端に在る</h3>

       顧客が決まっていない受付の入口は <b>`CounterHandoffButton`（iPad へ渡す）</b>で、
       これは<b>同じ識別行の右端</b>に居る（置き場所は大王の裁定 2026-09-18・案 A）。
       しかも<b>車号だけの受付でも押せる</b> —— 釦は宛先を名乗らず、新規か常連かは
       iPad の上で客が選ぶ（`resolveCounterEntry` の口径）。
       そして「毎単 iPad へ渡す」は裁定 2026-09-17 そのもの。
       ⚠️ だから、ここで小札を消しても<b>行き止まりは生まれない</b>。
       生まれるとしたら、それは `CounterHandoffButton` が消えた日で、その時はこの判断も見直す。

       <h3>顧客が決まってからの道は全部生きている</h3>

       「コピー済にする」・預かり一覧からの紐付け・顧客詳細からの登録 —— どれも従来どおり。
       消したのは<b>顧客未定の 1 場面だけ</b>。

       ⚠️ `availability` はもう見ない（複合機が居ても居なくても同じ答え）。
          引数自体は残す —— 呼び出し側 3 か所が渡しており、型を削ると
          この便の外まで書き換えが波及する。 */
    return { kind: 'hidden' };
  }
  if (input.scanning === true) return { kind: 'scanning' };
  if (input.status == null) return input.loading ? { kind: 'loading' } : { kind: 'hidden' };
  // 🔴 控えが在ることより<b>人の判断待ち</b>が先。緑の「✓」を出してしまうと、
  //    読み取り結果を誰も見ないまま「終わったこと」になる
  if (idDocumentNeedsReview(input.status)) return { kind: 'unconfirmed' };
  if (input.status.copied) return { kind: 'copied', dateText: formatIdDocumentDate(input.status.copiedAt) };
  /* 🔴 控えが無いことを「未取得」と言う小札（赤・法人は名刺の灰）は<b>出さない</b>（大王 2026-10-06
     Q-20261006-04「一直很讨厌・直接拿掉」）。

     あの小札の唯一の出口は、手で押して「コピー済にする（紙のみ）」を立てること（markOnly）だった。
     それは複写機の時代の物で、画像は残さず、打印・伝票・台帳・本人確認書のどれも読まない空の印。
     毎回証件を読ませる運用（iPad・2026-09-19）とも矛盾するので、小札ごと拿掉した。

     ⚠️ 出さなくなったのは<b>「無い」と言う側だけ</b>。琥珀の「待確認」・緑の「済 ✓」・「読み取り中」は
     そのまま（確認の入口と、画像を見る入口はこの小札）。DB の `id_document_copied_at` と旧データは触らない。
     `customerKind` は呼び出し側が渡しているので型には残す（法人かどうかで言い分けていた名残）。 */
  return { kind: 'hidden' };
}

/**
 * 読み取れたのに人がまだ見ていない面が在るか。
 *
 * <p><b>`DONE` だけを数える</b> —— `FAILED` / `SKIPPED` / `PENDING` は
 * 人が見比べる材料がそもそも無い。ここを緩めると、読めなかった写しにも
 * 琥珀が付いて<b>降ろせない警報</b>になる（`applyOcr` は 1 項目も選べず 400 で弾かれ、
 * 「変更不要」だけが出口になるが、それは材料が在る前提の面）。</p>
 */
export function idDocumentNeedsReview(status: IdDocumentStatus | null | undefined): boolean {
  return firstUnreviewedSide(status) != null;
}

/**
 * 人の判断を待っている<b>面</b>。表を先に見る（伝票画面の既定が表だから）。
 *
 * <p>🔴 <b>面を決めずに「表」へ固定すると、裏面だけ未確認のとき警報が降りない。</b>
 * 押しても表の（もう確認済みの）読み取りを取りに行くので確認の面は空で終わり、
 * 琥珀の小札だけが永久に残る —— 「消えないことで介入感を作る」仕掛けが、
 * まさに<b>降ろす手段の無い常時警報</b>に化ける形。</p>
 */
export function firstUnreviewedSide(
  status: IdDocumentStatus | null | undefined
): DocumentSide | null {
  const sides = status?.sides ?? [];
  for (const want of ['FRONT', 'BACK'] as const) {
    const side = sides.find((s) => s.side === want);
    if (side && side.ocrStatus === 'DONE' && !side.ocrReviewedAt) return want;
  }
  return null;
}

/* ══════════════════ OCR の突き合わせ ══════════════════ */

/** fill = 顧客側が空なので入れる / conflict = 食い違い / same = 同じ */
export type OcrRowDecision = 'fill' | 'conflict' | 'same';

export type OcrApplyField = 'name' | 'address' | 'birthDate' | 'docNo';

export interface OcrApplyRow {
  field: OcrApplyField;
  currentValue: string;
  scannedValue: string;
  decision: OcrRowDecision;
  /** 既定でチェックが入るか。<b>fill だけ</b>が true になる */
  checked: boolean;
}

/**
 * 顧客マスタへ写せる項目。**免許証番号もここに居る**
 * （大王の裁定 2026-09-03「写进主档且画面直接显示全号」）。
 * 並び順がそのまま画面の行順になる。
 */
const APPLY_FIELDS: readonly OcrApplyField[] = ['name', 'address', 'birthDate', 'docNo'] as const;

/**
 * 読み取り結果と顧客情報を並べ、既定でどれにチェックを入れるかを決める。
 *
 * <p><b>入れるのは「顧客側が空の項目」だけ。</b>食い違っているときに既定で
 * チェックを入れると、OCR の読み違い（濁点・旧字体・番地の枝番）が
 * <b>黙って顧客マスタを書き換える</b>。人が見比べて選ぶ形にする。</p>
 *
 * <p>読み取れなかった項目は<b>行そのものを出さない</b> — 空欄の行が並ぶと
 * 「読み取れなかった」のか「そもそも欄が無い」のか見分けが付かない。</p>
 */
export function resolveOcrApplyDefaults(
  current: {
    name?: string | null;
    address?: string | null;
    birthDate?: string | null;
    /** 顧客マスタの `idDocumentNo`。読み取り側の `docNo` と突き合わせる */
    docNo?: string | null;
  },
  scanned: IdDocumentOcrFields | null | undefined
): OcrApplyRow[] {
  if (!scanned) return [];
  const rows: OcrApplyRow[] = [];
  for (const field of APPLY_FIELDS) {
    const scannedValue = (scanned[field] ?? '').trim();
    if (!scannedValue) continue;
    const currentValue = (current[field] ?? '').trim();
    const decision: OcrRowDecision = !currentValue
      ? 'fill'
      : compareKey(currentValue) === compareKey(scannedValue)
        ? 'same'
        : 'conflict';
    rows.push({ field, currentValue, scannedValue, decision, checked: decision === 'fill' });
  }
  return rows;
}

/**
 * 「同じ値か」を判定するための鍵。
 *
 * <p>全角英数・全角記号・全角空白の違いだけで conflict にすると、
 * <b>実質同じ住所が毎回「違います」と警告される</b>。この系統の正規化は
 * V32〜V38 でマスタ側にも入れてある（記号は全角へ統一）ので、
 * 比較のときだけ半角へ寄せて差を消す。</p>
 */
function compareKey(value: string): string {
  return value
    .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    // 全角空白。字をそのまま置くと eslint の no-irregular-whitespace に当たるので \u3000 で書く
    .replace(/\u3000/g, ' ')
    .replace(/[-‐‑‒–—―ー−]/g, '-')
    .replace(/\s+/g, '')
    .toLowerCase();
}

export interface OcrApplyPayload {
  name?: string;
  address?: string;
  birthDate?: string;
  /** 免許証番号の全桁 */
  docNo?: string;
}

export interface OcrApplyPlan {
  payload: OcrApplyPayload;
  /** 形が不正で送らなかった項目。呼び出し側は「これだけ入れられなかった」と言う */
  dropped: OcrApplyField[];
}

/** `YYYY-MM-DD` かつ実在する日付か。カレンダー上あり得ない日も弾く */
function isIsoDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // 時区に依存しない検算（UTC で組み立てて同じ数字に戻るか）。
  // ここは表示ではなく妥当性の判定なので Date を使ってよい
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  return back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d;
}

/**
 * チェックの入った行だけを POST の本体へ。1 つも無ければ空（呼び出し側は送らない）。
 *
 * <p><b>生年月日だけは形を検める。</b>後端の `birthDate` は `LocalDate` なので、
 * OCR が読み違えた「昭和55年1月2日」のような値をそのまま送ると Jackson が弾き、
 * <b>同じ本体に載っている氏名も住所も道連れで 400 になる</b>。
 * 落とすのはその 1 項目だけにして、残りは通す。</p>
 */
export function buildApplyPayload(rows: OcrApplyRow[]): OcrApplyPlan {
  const payload: OcrApplyPayload = {};
  const dropped: OcrApplyField[] = [];
  for (const row of rows) {
    if (!row.checked) continue;
    if (row.field === 'birthDate' && !isIsoDate(row.scannedValue)) {
      dropped.push(row.field);
      continue;
    }
    payload[row.field] = row.scannedValue;
  }
  return { payload, dropped };
}

/**
 * 🔴 <b>退役（V96・2026-09-16）。</b>読み取り結果を<b>顧客档の欄へ翻訳する</b>関数だった。
 *
 * <p>存在理由は「反映で顧客マスタが新しくなるのに、開いたままの編集モーダルの
 * `formData` が古いままだと、そのあと『保存』を押した瞬間に確定した値が
 * 古い値（多くは空＝NULL）で上書きされる」こと —— <b>反映が顧客マスタを書いていた時代</b>の話。</p>
 *
 * <p>V96 で {@code applyOcr} は顧客マスタを 1 列も書かなくなった（証件セットは
 * 写しの行に入る）。だから同期は<b>要らないだけでなく、有害</b>:
 * 証件の氏名・住所を編集フォームへ流し込むと、人が「保存」を押した瞬間に
 * <b>人が打った値の顔をして {@code customers} へ着地する</b> —— 塞いだはずの漏れが、
 * 人の手を経由して復活する。裁定 C-0 / G4b から見て、これがいちばん見つけにくい形。</p>
 *
 * <p>⚠️ <b>「空を返すようにする」ではなく、呼び出し側ごと消してある。</b>
 * 空を返す関数を残すと、次の人が「動いていないバグ」だと思って中身を書き戻す。</p>
 */

/* ══════════════════ 複合機に何をさせるか（3 通り） ══════════════════ */

/**
 * <b>画像を残す便か。</b>ここがこのファイルで一番効く 1 行。
 *
 * <p><code>COPY_ONLY</code> は「紙を 1 枚出すだけで、画像はどこにも保存しない」。
 * その約束を守るのは後端と代理だが、<b>画面もこれを見て話を変える</b> ——
 * 読み取り結果の突き合わせも「画像は保存済み」という但し書きも、
 * 画像が無い便では<b>全部嘘になる</b>。</p>
 *
 * <p><b>分からない値は「残す」に倒す。</b>後端が {@code mode} を載せていない
 * （この機能より古い版）のは、そもそも紙だけの便が存在しない世界。
 * 逆向きに倒すと、画像が在るのに「無い前提」の画面が出る。</p>
 */
export function scanModeKeepsImage(mode: ScanJobMode | undefined | null): boolean {
  return mode !== 'COPY_ONLY';
}

/** 紙のコピーが出る便か。{@code SCAN_ONLY} だけが出さない */
export function scanModePrintsCopy(mode: ScanJobMode | undefined | null): boolean {
  return mode !== 'SCAN_ONLY';
}

/**
 * 依頼 1 件が画像を残すか。
 *
 * <p>{@code mode} が無い応答（古い後端）では {@code printCopy} からは決められない ——
 * あちらは「紙を出すか」しか言っていないので、<b>常に「残す」</b>で読む。</p>
 */
export function scanJobKeepsImage(job: ScanJob | null | undefined): boolean {
  return job == null || scanModeKeepsImage(job.mode);
}

/**
 * 依頼 1 件で紙が出るか。
 *
 * <p>{@code mode} が正本。無いのは古い後端で、そのときだけ {@code printCopy} を読む
 * （あの版では「紙を出すか」だけが問題だったので、それで足りる）。</p>
 */
export function scanJobPrintsCopy(job: ScanJob | null | undefined): boolean {
  if (job == null) return false;
  return job.mode != null ? scanModePrintsCopy(job.mode) : job.printCopy === true;
}

/* ══════════════════ 弾窗に並べる入口 ══════════════════ */

export type IdDocumentActionKey =
  | 'scan'
  | 'scanOnly'
  | 'copyOnly'
  | 'upload'
  /**
   * <b>読み取った内容を確認する</b>。登録の入口ではなく<b>人の判断待ちの出口</b>。
   * 琥珀の小札が出ているときだけ現れ、そのときは主役になる ——
   * 控えが在る客に対して一键が「もう一度スキャン」だと、押した人は毎回驚く。
   */
  | 'review'
  /**
   * <b>控えの画像を見る</b>（BOARD #43・大王 2026-09-26 15:4x で草稿通過）。
   * 画像が在る客では小札を押せばこれが開く —— 開単頁から証件をいつでも見られるように。
   * 閲覧は 09-17 の裁定どおり操作員にも許し、取得のたびに後端が閲覧監査を書く。
   */
  | 'view';

/* 🔴 'counterSession'（このお客様を iPad へ）は<b>ここには居ない</b>（大王の裁定 2026-09-17）。
   「每一单都要签字，每一单必传」——毎単押す動作を ▾ の中に畳むと、一番よく使う物が
   一番深い所に居ることになる（大王「这个按钮按理说最常用的功能就是把客人传给ipad，
   而不是选择图片」）。いまは車号のすぐ右の独立した主釦
   （`components/counter/CounterHandoffButton.tsx`・判断は `resolveCounterEntry`）。
   ⚠️ ここへ戻さないこと —— 入口が 2 つになると、片方だけ直す事故になる。 */

export interface IdDocumentAction {
  key: IdDocumentActionKey;
  labelKey: TranslationKey;
  hintKey: TranslationKey;
  /** 複合機を使う組か、使わない組か。見出しはこのまとまりごとに 1 つだけ出す */
  group: 'machine' | 'manual';
  /** 複合機に頼むときの使い方。使わない入口は持たない */
  mode?: ScanJobMode;
  /** 太字・青。<b>常にちょうど 1 つ</b> */
  primary: boolean;
  disabled: boolean;
}

/**
 * 弾窗の入口を並べる。<b>順番と「どれが主役か」を決めるのはここだけ</b>。
 *
 * <p>入口は 5 つあるが、迷う場面は「複合機を使えるか」だけなので 2 組に割る:</p>
 * <ol>
 *   <li><b>複合機を使う</b> … スキャン＋コピー（主役）／スキャンだけ／コピーだけ</li>
 *   <li><b>複合機を使わない</b> … ファイルを選ぶ／コピー済にする</li>
 * </ol>
 *
 * <p>🔴 <b>複合機が居ないときは主役が入れ替わる。</b>青い釦が押せない灰色のままだと、
 * 画面の中で一番目立つものが「押せないもの」になる —— 現場は数秒それを押し続ける。
 * 使えないときに実際に使える道（写真を選ぶ）を主役へ繰り上げる。</p>
 */
export function resolveIdDocumentActions(input: {
  availability: ScannerAvailability;
  /** 標記の送信中。二度押しで 2 回書かない */
  busy?: boolean;
  /**
   * 相手の顧客がもう決まっているか（既定 true）。
   *
   * <p>🔴 <b>「コピー済にする」だけは顧客が要る</b> —— 印を立てる相手が居ないので、
   * 顧客未定の受付では押しても書き込む先が無い。<b>消さずに押せなくする</b>のは、
   * 消すと「この画面にはその機能が無い」に見えるから（畳むのであって削らない）。
   * 複合機の 3 通りと「ファイルを選ぶ」は顧客未定でも成立する（預かりへ入る）。</p>
   */
  customerKnown?: boolean;
  /**
   * 読み取り結果が<b>人の判断を待っている</b>（琥珀の小札が出ている）。
   * このとき一键は「確認する」になる —— 控えが在る客に対して
   * 一键が「もう一度スキャン」だと、押した人は毎回驚く。
   */
  needsReview?: boolean;
  /** 控えの画像が 1 面でも在る。在れば「見る」が主役（確認待ちの日を除く） */
  hasImages?: boolean;
}): IdDocumentAction[] {
  const review = input.needsReview === true;
  const view = input.hasImages === true;
  return [
    // 人の判断を待っている便が在るなら、それが主役。登録の入口は全部その次
    ...(review
      ? [{
          key: 'review' as const,
          labelKey: 'idDoc.action.review' as TranslationKey,
          hintKey: 'idDoc.action.reviewHint' as TranslationKey,
          group: 'manual' as const,
          primary: true,
          disabled: false,
        }]
      : []),
    ...(view
      ? [{
          key: 'view' as const,
          labelKey: 'idDoc.action.view' as TranslationKey,
          hintKey: 'idDoc.action.viewHint' as TranslationKey,
          group: 'manual' as const,
          primary: !review,
          disabled: false,
        }]
      : []),
    /* 🔴 <b>複合機の 3 通りは丸ごと消した</b>（大王の裁定 2026-09-20）。
       原文「不用这个功能了，不走复合机了，以后都走扫描仪，不搞这么多功能在一起，
       管理起来太复杂了，而且本身 fancy 好用的话，复合机很少用，按钮放在那里没啥用，不要了」。

       経緯: 2026-09-15 に「機械が実在する日にしか並べない」（`machineDown` なら隠す）で
       決着していたが、本番で<b>並んでしまった</b>（大王のスクリーンショット 2026-09-20）——
       隠す条件が `offline` だけで、状態が読めない `unknown` は「使える」側に落ちていたため。
       押すと存在しない機械へ依頼が飛び、赤い帯が 3 本積み上がった。
       【実測 2026-09-20・本番】代理の心跳は <b>1 行だけ</b>で、中身は
       `home-brother-test` / `Brother MFC-J5630CDW` / `scanner_status=ERROR` /
       `last_seen_at=2026-09-04 08:06`（poll_count 16,381）—— <b>大王の自宅の機械で 2 日試し、
       16 日前から音信不通</b>。事務所の複合機は一度も設置されていない。
       ⚠️ 「一度も繋がっていない」ではない（当窓が最初そう書いた）——
       繋がった実績が在るからこそ `online=false` に落ちる道と、状態が読めない道が両方在る。
       スキャン依頼 16 件中 <b>失敗 9 / 取消 4 / 成功 3</b>。

       ⚠️ <b>仕組みは消していない</b>（依頼・輪詢・印刷の骨は生きている）。消したのは
       <b>操作員に見える入口</b>だけ —— 将来 PC に読み取り機を付ける日に骨から書き直さない。
       ⚠️ だから `availability` の判定（`resolveScannerAvailability`）もそのまま残す。
       設定画面が代理の状態を出すのに使っている。 */
    /* 🔴 「ファイルを選ぶ」は<b>並べない</b>（大王の裁定 2026-09-18）。
       原文「还上传什么图片就不上传图片了这个对于我们来说太鸡肋了」。

       複合機は設置しない裁定（2026-09-15）なので、この釦は本番で
       <b>唯一残っていた登録の入口</b>だったが、証件を読むのは iPad の仕事になった
       （便6）—— 客が自分で台に置き、署名まで 1 つの流れで終わる。
       PC から手元の画像を選ぶのは、その流れの外側で同じ物をもう一度作る動作でしかない。

       ⚠️ <b>出口は残っている</b>（`guard-must-offer-an-exit`）: 下の「コピー済にする」で
       紙だけの確認を記録でき、iPad が読んだ写しが客へ移らなかった便は
       夜の自動整理（`IdDocumentIntakeTriageService`）が紐付け、決めきれない物は
       顧客管理の「使われていない身分証の写し」（ADMIN）に出る。

       ⚠️ <b>仕組みは消していない</b>。`IdDocumentDialog` のファイル選択も
       `POST /{side}` も生きている（スキャン失敗後の帯からは今も呼べる）——
       消すのは<b>常時並ぶ入口</b>だけ。複合機の 3 通りと同じ扱い。 */
    /* 🔴 `markOnly`（コピー済にする・紙のみ）は<b>消した</b>（大王 2026-10-06）。`resolveIdDocumentBadge` の注を参照。
       ⚠️ 入口が 0 件の日がある（画像が無く、確認待ちも無い客）。呼び出し側は `primary` が null でも描けること。 */
  ];
}

/**
 * 複合機の組に添える注意書き。<b>1 行だけ</b>（釦ごとに繰り返さない）。
 *
 * <p>読めない（unknown）ときは何も言わない —— 押せば後端が 409 と理由を返すので、
 * 先回りで不安を煽っても打つ手が増えない。</p>
 */
export function resolveScannerNoteKey(
  availability: ScannerAvailability
): TranslationKey | null {
  if (availability === 'offline') return 'idDoc.job.offlineHint';
  if (availability === 'stale') return 'idDoc.job.scannerStale';
  return null;
}

/* ══════════════════ 一键 + ▾（第 2 便 2-B・下半段） ══════════════════ */

/**
 * 小札を押したときに走る入口（`primary`）と、▾ に畳む残り（`overflow`）。
 *
 * <p>🔴 <b>畳むのであって削るのではない。</b>このリポジトリは一度
 * 「幅を稼ぐためにクリアボタンを廃止し、大王の使っていた機能を 4 欄から奪った」
 * ことがある（{@code utils/slipItemColumns.ts} の節）。だから入口の総数が
 * <b>5 のまま</b>であることを、画面ではなくここで担保する。</p>
 *
 * <p><b>{@code primary} は絶対に押せない釦にしない。</b>一键は「押したら何かが始まる」
 * ことが唯一の売りなので、灰色で何も起きない釦が主役に座ると機能そのものが消える
 * （複合機が居ない日は {@code resolveIdDocumentActions} が
 * 「ファイルを選ぶ」を主役へ繰り上げるので、その日も押せば必ず何かが始まる）。</p>
 */
export interface IdDocumentEntryMenu {
  /** 入口が 1 つも無い日は null（画像も確認待ちも無い客）。小札は押せない札になる */
  primary: IdDocumentAction | null;
  /** ▾ の中身。<b>並びは元のまま</b>（主役を抜いただけ） */
  overflow: IdDocumentAction[];
  /**
   * ▾ の中に出す一行。<b>複合機が使えない日は出さない</b>。
   *
   * <p>🔴 2026-09-05 に本番で踏んだ欠陥そのもの —— 代理が事務所に未導入で
   * `availability === 'offline'` なのに「先に原稿台へ証件を置き…」が出続け、
   * <b>押すとファイル選択が開く</b>。大王「你这设计的是什么狗东西？」。
   * <b>起きないことを指示していた。</b></p>
   */
  hint: 'placeFirst' | null;
}

/** 控えに画像が 1 面でも在るか（「見る」を出す材料） */
export function idDocumentHasImages(status: { sides?: ReadonlyArray<{ hasImage?: boolean }> } | null | undefined): boolean {
  return (status?.sides ?? []).some((s) => s.hasImage === true);
}

export function resolveIdDocumentEntryMenu(input: {
  availability: ScannerAvailability;
  busy?: boolean;
  customerKnown?: boolean;
  needsReview?: boolean;
  hasImages?: boolean;
}): IdDocumentEntryMenu {
  const actions = resolveIdDocumentActions(input);
  // primary はちょうど 1 つ、という不変条件は resolveIdDocumentActions 側の約束。
  // ここで見つからなかったら並びの先頭へ倒す（釦が 1 つも出ない画面を作らない）
  const primary = actions.find((a) => a.primary) ?? actions[0] ?? null;
  const overflow = actions.filter((a) => a.key !== primary?.key);
  return {
    primary,
    overflow,
    /* 原稿台の話は<b>もう出さない</b>（大王の裁定 2026-09-20・複合機は使わない）。
       「先に原稿台へ証件を置いてください」は複合機の 3 通りに添える一行だったので、
       入口が消えた以上これも出す先が無い。 */
    hint: null,
  };
}


/* ══════════════════ 預かり一覧（第 2 便 2-B） ══════════════════ */

/**
 * 預かってから何日経ったか。<b>時刻ではなく日で数える</b>（現場の言い方に合わせる）。
 *
 * <p>⚠️ 壊れた時刻・欄が無い行は {@code null}。0 を返すと「今日預かった」に化け、
 * 一番古い行が一番新しく見える。</p>
 */
export function intakeAgeDays(createdAt: string | null | undefined, now: number): number | null {
  if (!createdAt) return null;
  const at = new Date(createdAt).getTime();
  if (Number.isNaN(at)) return null;
  const days = Math.floor((now - at) / 86_400_000);
  return days < 0 ? 0 : days;
}

/**
 * 一覧の見出しに出す「<b>最古の経過日数</b>」。
 *
 * <p>計画 §5.3:「件数だけだと慣れる」—— 3 件が 3 か月置き去りなのか、
 * 今日の 3 件なのかで意味が正反対なので、<b>いちばん古いものが何日前か</b>を出す。</p>
 */
export function oldestIntakeAgeDays(
  items: ReadonlyArray<{ createdAt?: string | null }>,
  now: number
): number | null {
  let oldest: number | null = null;
  for (const item of items) {
    const days = intakeAgeDays(item.createdAt, now);
    if (days == null) continue;
    if (oldest == null || days > oldest) oldest = days;
  }
  return oldest;
}

/* ══════════════════ 預かりを顧客へ紐付ける（第 2 便 2-B） ══════════════════ */

/**
 * 顧客が決まった瞬間に、預かった写しをどうするか。
 *
 * - `none` … まだ何もしない（顧客未定のまま／預かりが無い／まだ走っている）
 * - `auto` … 黙って紐付けてよい（<b>いま登録したばかりの顧客</b>）
 * - `confirm` … 人に確かめる（既存のお客様）
 */
export type IntakeAttachDecision = 'none' | 'auto' | 'confirm';

/**
 * 大王の裁定 2026-09-05:「新客自动接上，老客在带上确认一下」。
 *
 * <p>裁定が 2 つ噛み合っている: §2.5「既存顧客への紐付けは<b>確認を挟む</b>」と
 * §5.3b「読み取りの都合で<b>焦点を奪わない</b>」。確認は弾窓ではなく<b>帯の一行</b>で出す
 * ので、両方とも成立する。</p>
 *
 * <p>🔴 <b>分からないときは `confirm` に倒す。</b>「いま作った顧客」の証拠が無い経路
 * （候補から選んだ・別の画面で作った・再読込した）で自動に倒すと、
 * <b>別人の法定記録が黙って出来上がる</b> —— 誰も気づけない側の事故になる。
 * 一手多く押させるほうの失敗は、人が気づける。</p>
 */
export function resolveIntakeAttach(input: {
  /** 走っている（走った）便。<b>顧客未定で始まった便だけ</b>が対象 */
  entry: { customerId: number | null; intakeId?: number | null; phase: IdScanPhase };
  /** いまこのタブで決まっている顧客 */
  tabCustomerId?: number | null;
  /** この画面で<b>たったいま登録した</b>顧客。証拠が無ければ渡さない */
  justRegisteredCustomerId?: number | null;
}): IntakeAttachDecision {
  const { entry } = input;
  // 顧客側で始まった便は、そもそも紐付ける相手が最初から決まっている
  if (entry.customerId != null) return 'none';
  // 預かり行が出来ていない＝まだ画像がどこにも無い（走行中・失敗・紙だけの便）
  if (entry.intakeId == null) return 'none';
  if (entry.phase !== 'done' && entry.phase !== 'printWait') return 'none';
  if (input.tabCustomerId == null) return 'none';
  return input.justRegisteredCustomerId != null
    && input.justRegisteredCustomerId === input.tabCustomerId
    ? 'auto'
    : 'confirm';
}

/* ══════════════════ 走っている便の帯（第 2 便 2-B・下半段） ══════════════════ */

/**
 * 走っている読み取り 1 件の現在地。
 *
 * <p><b>型の正本はここ</b>（{@code stores/useIdScanStore.ts} が読み込む）。
 * 2 か所に同じ union を書くと、片方に状態を足した日にもう片方の
 * {@code switch} が黙って既定へ落ちる。</p>
 */
export type IdScanPhase =
  | 'starting'
  | 'running'
  | 'printWait'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'timeout'
  | 'offline';

export type ScanBannerTone = 'running' | 'success' | 'warning' | 'danger';

/**
 * 帯 1 本に何を出すか。<b>JSX に条件を書かないための面</b>。
 */
export interface ScanBannerFace {
  tone: ScanBannerTone;
  messageKey: TranslationKey;
  /** 「中止」を出すか。<b>依頼がまだ立っていない間も出す</b>（その 1 秒に代理が動き出す） */
  cancellable: boolean;
  /** 「ファイルを選ぶ」逃げ道を出すか。<b>これが消えるとその日は写しを取る手段が無くなる</b> */
  offerUpload: boolean;
  /** 「読み取った内容を確認」へ進めるか。画像を残さない便では出せない（材料が無い） */
  offerReview: boolean;
  /** 「閉じる」（＝人が見た印を押して帯を畳む）を出すか */
  dismissible: boolean;
}

/**
 * 走っている便の帯の面を決める。
 *
 * <p>🔴 <b>{@code offerReview} は「画像を残す便か」で決める。</b>
 * {@code COPY_ONLY} は紙を出すだけで画像がどこにも無いので、確認する材料が存在しない。
 * ここを {@code phase === 'done'} だけで出すと、押しても永久に空の面が開く。</p>
 *
 * <p>🔴 <b>終わった便でも「閉じる」以外を勝手に消さない。</b>失敗・時間切れ・オフラインは
 * 「ファイルを選ぶ」が唯一の退路なので、帯からこれが消えると人が行き止まりになる。</p>
 */
export function resolveScanBannerFace(input: {
  phase: IdScanPhase;
  job?: ScanJob | null;
}): ScanBannerFace {
  const keepsImage = scanJobKeepsImage(input.job);
  switch (input.phase) {
    case 'starting':
      // POST がまだ返っていない。**この間も中止を出す** —— 押した約 3 秒後には
      // 代理が無人で原稿台を読み始めるので、止める手段の無い時間を作らない
      return face('running', 'idDoc.job.waiting', { cancellable: true });
    case 'running':
      return face(
        'running',
        describeScanJob(input.job?.status, null, input.job?.mode).messageKey,
        { cancellable: true }
      );
    case 'printWait':
      // 画像はもう上がっている。ここで中止しても紙が止まるわけではないので出さない
      return face('running', 'idDoc.print.printing', {
        offerReview: keepsImage,
        dismissible: true,
      });
    case 'done':
      return face('success', keepsImage ? 'idDoc.job.done' : 'idDoc.copyOnly.done', {
        offerReview: keepsImage,
        dismissible: true,
      });
    case 'failed':
      return face('danger', 'idDoc.job.failed', { offerUpload: true, dismissible: true });
    case 'offline':
      return face('danger', 'idDoc.job.offline', { offerUpload: true, dismissible: true });
    case 'timeout':
      return face('warning', 'idDoc.job.timeout', { offerUpload: true, dismissible: true });
    case 'cancelled':
      return face('warning', 'idDoc.job.cancelled', { dismissible: true });
  }
}

function face(
  tone: ScanBannerTone,
  messageKey: TranslationKey,
  opts: Partial<Omit<ScanBannerFace, 'tone' | 'messageKey'>> = {}
): ScanBannerFace {
  return {
    tone,
    messageKey,
    cancellable: opts.cancellable === true,
    offerUpload: opts.offerUpload === true,
    offerReview: opts.offerReview === true,
    dismissible: opts.dismissible === true,
  };
}

/**
 * 「最後に繋がっていたのは、どの機械か・いつか」。
 *
 * <p>⚠️ <b>「一度も入れていない」と「入れてあるが今は落ちている」は区別できない。</b>
 * {@code scanner_agent_heartbeat} は<b>単一行</b>（V74・`CHECK id = 1`）なので、
 * どこかの代理が一度でも繋がれば、別の PC に入れたかどうかは表から読み取れない。
 * だから断定せず、<b>事実だけを見せる</b> —— 機種名と時刻。
 * 事務所は EPSON、自宅は Brother なので、名前が出れば人はすぐ気づく。</p>
 *
 * <p>これが要る理由: 既定の文言「スキャナが見つかりません」は、
 * <b>電源が落ちているだけ</b>なのか<b>その PC にまだ入れていない</b>のかを
 * 区別できず、打つ手が決まらない（2026-09-04 オーナー指摘）。</p>
 */
export function lastSeenAgentLabel(
  agent: { lastSeenAt?: string; scannerModel?: string } | null | undefined
): { model: string; when: string } | null {
  if (agent?.lastSeenAt == null) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(agent.lastSeenAt);
  if (!m) return null;
  const model = agent.scannerModel?.trim();
  return {
    // 機種を名乗らない代理も居る。そのときは時刻だけでも十分手掛かりになる
    model: model && model.length > 0 ? model : '—',
    when: `${m[2]}/${m[3]} ${m[4]}:${m[5]}`,
  };
}

/* ══════════════════ スキャン依頼 ══════════════════ */

export type ScanJobPhase =
  | 'waiting'
  | 'scanning'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'unknown';

export interface ScanJobDescription {
  phase: ScanJobPhase;
  /** 画面に出す 1 行（i18n のキー） */
  messageKey: TranslationKey;
  /** 後端が付けた短い理由。PII を含まない約束 */
  detail?: string;
  terminal: boolean;
  /** 「中止」を出してよいか */
  cancellable: boolean;
}

const TERMINAL_STATUSES: readonly ScanJobStatus[] = ['DONE', 'FAILED', 'CANCELLED', 'EXPIRED'];

/** 終わっている状態ちょうど 4 つ。ここが緩むと輪詢が止まらない／早く止まる */
export function isScanJobTerminal(status: ScanJobStatus | undefined | null): boolean {
  return status != null && (TERMINAL_STATUSES as readonly string[]).includes(status);
}

const PHASES: Record<ScanJobStatus, { phase: ScanJobPhase; messageKey: TranslationKey }> = {
  REQUESTED: { phase: 'waiting', messageKey: 'idDoc.job.waiting' },
  CLAIMED: { phase: 'waiting', messageKey: 'idDoc.job.waiting' },
  SCANNING: { phase: 'scanning', messageKey: 'idDoc.job.scanning' },
  DONE: { phase: 'done', messageKey: 'idDoc.job.done' },
  FAILED: { phase: 'failed', messageKey: 'idDoc.job.failed' },
  CANCELLED: { phase: 'cancelled', messageKey: 'idDoc.job.cancelled' },
  EXPIRED: { phase: 'expired', messageKey: 'idDoc.job.expired' },
};

/**
 * 依頼の状態を画面の言い方へ。
 *
 * <p><b>知らない状態を「終わった」に倒さない。</b>後端が状態を増やしたとき、
 * 前端が勝手に終端扱いすると<b>成功したスキャンを取りこぼす</b>
 * （輪詢が止まり、届いた画像を誰も拾わない）。分からないときは待ち続ける。</p>
 *
 * <p><b>終わり方の文言は便によって違う。</b>紙だけの便で「読み取りが終わりました」と
 * 言うと、画像がどこかに保存された気配を作ってしまう —— そこがこの選択肢の
 * 売りそのものなので、出たのは紙だとはっきり言う。</p>
 */
export function describeScanJob(
  status: ScanJobStatus | undefined | null,
  errorMessage?: string | null,
  mode?: ScanJobMode | null
): ScanJobDescription {
  const known = status != null ? PHASES[status as ScanJobStatus] : undefined;
  const terminal = isScanJobTerminal(status);
  const messageKey =
    status === 'DONE' && !scanModeKeepsImage(mode)
      ? 'idDoc.job.doneCopyOnly'
      : (known?.messageKey ?? 'idDoc.status.unavailable');
  return {
    phase: known?.phase ?? 'unknown',
    messageKey,
    detail: errorMessage ?? undefined,
    terminal,
    cancellable: !terminal,
  };
}

/**
 * 代理が返す失敗コードを、現場の言葉へ。
 *
 * <p>後端はそのまま {@code "card_not_found: no row or column reached 2% dark pixels in 402x283"}
 * のような文字列を渡してくる。これを生で出すと、押した人には何をすればよいか分からない
 * —— <b>この失敗はほぼ全部「置き忘れ」なので、答えは 1 行で言える。</b></p>
 *
 * <p>⚠️ 知らないコードは {@code undefined} を返す。無理に当てはめると、
 * 別の原因なのに「証件を載せてください」と案内して人を空回りさせる。
 * その場合は従来どおり生の文字列が下に出る（消さない）。</p>
 *
 * <p>⚠️ 判定を JSX へ書かないこと。この画面には描画テストがまだ薄い。</p>
 */
export function scanFailureHintKey(errorMessage?: string | null): TranslationKey | undefined {
  if (errorMessage == null) return undefined;
  // 前方一致で見る。detail 側に別の語が混ざっても効くようにする
  if (errorMessage.includes('card_not_found')) return 'idDoc.job.failedCardNotFound';
  if (errorMessage.includes('region_not_honored')) return 'idDoc.job.failedRegion';
  return undefined;
}

/** 読み取りが終わったあと、弾窗が次に見せる面 */
export type ScanDoneNext = { kind: 'ocr' } | { kind: 'note'; messageKey: TranslationKey };

/**
 * 読み取りが終わった依頼の後始末。
 *
 * <p>🔴 <b>紙だけの便で OCR を待ちに行かない。</b>読み取り結果は画像に紐づくので、
 * 保存していない便では端点が 404 を返し続ける。輪詢は数秒空回りしたあげく
 * 「読み取れませんでした」に落ちる —— <b>正常に終わった仕事が失敗のように見える</b>。</p>
 */
export function resolveScanDoneNext(job: ScanJob | null | undefined): ScanDoneNext {
  return scanJobKeepsImage(job) ? { kind: 'ocr' } : { kind: 'note', messageKey: 'idDoc.copyOnly.done' };
}

/**
 * 画面側の締切。後端の `@Scheduled` 失効（30 秒ごと）を待たずに、
 * 人が固まらないよう先に諦める。原稿台へ置いて釦を押すまでを含めて 200 秒。
 */
export const SCAN_JOB_CLIENT_DEADLINE_MS = 200_000;

export function scanJobTimedOut(
  startedAt: number,
  now: number,
  limitMs: number = SCAN_JOB_CLIENT_DEADLINE_MS
): boolean {
  return now - startedAt > limitMs;
}

/* ══════════════════ 代理（複合機の面倒を見る常駐プロセス） ══════════════════ */

export type ScannerAvailability = 'online' | 'stale' | 'offline' | 'unknown';

/** これより古い応答は「動いていないかもしれない」として注意書きを出す */
export const SCANNER_STALE_MS = 120_000;

/**
 * スキャン釦を出すか、注意書きを添えるか。
 *
 * <p><b>unknown でも釦は出す。</b>状態が読めないことと複合機が死んでいることは
 * 別で、実際に押せば後端が 409 と理由を返す。読めないから先回りで塞ぐと、
 * 動いている複合機を使えなくする。</p>
 */
export function resolveScannerAvailability(
  status: ScannerAgentStatus | null | undefined,
  now: number
): ScannerAvailability {
  if (!status || status.online == null) return 'unknown';
  if (!status.online) return 'offline';
  // ⚠️ **このファイルで唯一 `Date.parse` を使う場所。**他は時区で日付がずれるのを
  // 嫌って文字列のまま扱っているが、ここだけは「どれだけ前か」という**長さ**が要る。
  // 後端が返すのは時区を持たない壁時計なので、`Date.parse` は**端末の時区で読む** ——
  // 事務所の端末が JST である前提に寄りかかっている。ずれた場合の最悪は
  // 「応答が古い」の注意書きが余計に出ることだけで、**スキャン釦は塞がらない**
  // （塞ぐ判定は online/offline 側が持つ）。
  const lastSeen = status.lastSeenAt != null ? Date.parse(status.lastSeenAt) : NaN;
  if (Number.isNaN(lastSeen)) return 'online';
  return now - lastSeen > SCANNER_STALE_MS ? 'stale' : 'online';
}

/* ══════════════════ 表示の整形 ══════════════════ */

const ISO_DATE_HEAD = /^(\d{4})-(\d{2})-(\d{2})/;

/**
 * ISO の日時から日付だけを `YYYY/MM/DD` に。
 *
 * <p><b>`Date` を通さない。</b>後端が返すのは時区を持たない JST の壁時計なので、
 * `new Date(...)` で読むと端末の時区ぶん日付がずれる（`DEFAULT CURRENT_TIMESTAMP`
 * が UTC で入る列が実在するこの系では、1 日ずれが「昨日コピーした」に化ける）。
 * 文字列の頭を切るだけなら、どの端末でも同じ日付になる。</p>
 */
export function formatIdDocumentDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const m = ISO_DATE_HEAD.exec(iso);
  return m ? `${m[1]}/${m[2]}/${m[3]}` : '';
}

/**
 * 「沿用旧证件」の小札に出す短い日付（大王 2026-11-01 問答卡）。今年なら `MM/DD`、往年は `YY/MM/DD`。
 *
 * <p>信息行は入力欄と同じ幅に縛られていて（1920 幅で小札に残るのは約 237px）、`YYYY/MM/DD` のままだと
 * 日本語で 299px になり右が切れていた。年を落とすのは<b>今年のときだけ</b>（往年の写しを今年と誤読させない）。
 * 今年かどうかは JST の今日で見る。形が `YYYY/MM/DD` でなければそのまま返す。</p>
 */
export function compactIdDocumentDate(dateText: string, now: Date = new Date()): string {
  const m = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(dateText);
  if (!m) return dateText;
  const thisYear = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric' }).format(now);
  return m[1] === thisYear ? `${m[2]}/${m[3]}` : `${m[1].slice(2)}/${m[2]}/${m[3]}`;
}

/** 連番とみなす桁数。免許証番号は 12 桁 */
const DOC_NO_RUN = /\d{12,}/g;

/**
 * 免許証番号の表示。
 *
 * <p>伏せるのは後端の仕事（`docNoMasked` として届く）で、ここは素通しでよい。
 * <b>ただし契約が破れた日の最後の砦としてだけ、全桁の連番を伏せる。</b>
 * 番号そのものが画面へ出ると、写真を撮られた 1 枚で流出する。</p>
 */
export function maskedDocNoDisplay(masked: string | null | undefined): string {
  if (!masked) return '';
  return masked.replace(DOC_NO_RUN, (run) => '*'.repeat(run.length - 4) + run.slice(-4));
}

/* ══════════════════ 紙のコピー ══════════════════ */

export type PrintOutcome = 'not-requested' | 'pending' | 'printed' | 'failed' | 'unknown';

/**
 * 紙のコピーが出たか。
 *
 * <p><b>失敗の判定は `printError` が在るかどうか。</b>`printed=false` は
 * 「まだ結果が届いていない」でもあるので、これを失敗と読むと
 * <b>正常に印刷中の 1 秒目に「印刷できませんでした」</b>が出る。
 * 先に上げるのは記録（画像）で、印刷はその後 — 印刷が転んでも控えは残る。</p>
 *
 * <p><b>DONE に届くまでは何も言わない。</b>印刷は読み取りの後に始まるので、
 * 待機中・中止・失敗の依頼に「印刷中…」と出すのは嘘になる
 * （中止した依頼は `printCopy:true` のまま終端へ行くので、状態を見ないと
 * <b>止めたはずの画面に印刷中が残り続ける</b>）。</p>
 *
 * <p><code>waitOver</code> は「結果を待つ窓（DONE から 40 秒）を過ぎた」の意。
 * ここで `pending` のまま置くと画面が永久に「印刷中…」になるので、
 * <b>分からないことを分からないと言う</b>状態へ倒す。</p>
 */
export function printOutcome(job: ScanJob | null | undefined, waitOver = false): PrintOutcome {
  // ⚠️ 紙が出る便かは **mode** で決める。`printCopy` は古い後端のための控えで、
  // SCAN_ONLY を頼んだのに紙の行が出る／出ないの食い違いはここに集める
  if (!job || !scanJobPrintsCopy(job) || job.status !== 'DONE') return 'not-requested';
  if (job.printError != null) return 'failed';
  if (job.printed === true) return 'printed';
  return waitOver ? 'unknown' : 'pending';
}

/**
 * 紙の結末に添える一行。
 *
 * <p>🔴 <b>「画像は保存済み」は紙だけの便では嘘になる。</b>
 * 口径を変えたら、同じ画面に貼ってある古い約束の文も一緒に変える ——
 * 残した文言は「変わっていません」という<b>逆向きの安全宣言</b>として働き、
 * テストが緑でも人だけが騙される。</p>
 */
export function printOutcomeMessageKey(
  outcome: Exclude<PrintOutcome, 'not-requested'>,
  job: ScanJob | null | undefined
): TranslationKey {
  const keepsImage = scanJobKeepsImage(job);
  if (outcome === 'failed') return keepsImage ? 'idDoc.print.failed' : 'idDoc.print.failedCopyOnly';
  if (outcome === 'unknown') return keepsImage ? 'idDoc.print.unknown' : 'idDoc.print.unknownCopyOnly';
  return outcome === 'printed' ? 'idDoc.print.printed' : 'idDoc.print.printing';
}

/**
 * 🔴 <b>自動の紐付けは「その相手へ、その控えを」一度だけ撃つ</b>（2026-09-19）。
 *
 * <h2>何が起きるか</h2>
 *
 * <p>伝票画面の効果は
 * {@code useEffect(() => { if (idDocAttach?.decision === 'auto') attachIntakeEntry(...) },
 * [idDocAttach, attachIntakeEntry])} と書いてある。
 * {@code attachIntakeEntry} の依存には {@code idDoc}（＝{@code useIdDocumentStatus} の戻り）が
 * 入っており、その戻りは<b>毎描画あたらしい物</b>だった。
 * ＝ 自動の紐付けが待っているあいだ、<b>描画のたびに紐付けの POST が飛ぶ</b>。</p>
 *
 * <p>通信は非同期なので、投げてから控えの状態が返るまでの間に描画が起きれば
 * 同じ預かりを<b>もう一度</b>投げる。2 本目は後端の一意制約に当たって 409 になり、
 * 成功しているのに操作員には<b>赤い「紐付けに失敗しました」</b>が出て、
 * その預かりが {@code attachRejected} へ落ちる。
 * ⚠️ 既存のコメントが「409 が毎描画ごとに飛ぶ」と書いているのは、
 * <b>失敗の側だけ</b>手当てして原因を残していたため。</p>
 *
 * <h2>形で直す</h2>
 *
 * <p>「いま auto か」ではなく「<b>まだ撃っていない組み合わせか</b>」を条件にする。
 * 効果が何度走っても、同じ相手・同じ控えなら 2 度目は起きない。</p>
 *
 * <p>⚠️ <b>鍵は控えだけにしない。</b>{@code jobId} だけで覚えると、操作員が相手を
 * 選び直した便で<b>2 人目へ自動で付かなくなる</b>（#209 の「一度きりにしない」と同じ考え方）。
 * 顧客と控えの<b>組</b>で覚える。</p>
 */
export function autoAttachKey(
  input: { jobId: number | string | null | undefined; customerId: number | null | undefined }
    | null | undefined
): string | null {
  if (!input) return null;
  if (input.customerId == null) return null;
  if (input.jobId == null || input.jobId === '') return null;
  return `${input.customerId}:${input.jobId}`;
}

/** まだ撃っていない組み合わせなら true。{@code lastFired} は直前に撃った鍵（初回は null）。 */
export function shouldFireAutoAttach(key: string | null, lastFired: string | null): boolean {
  if (key == null) return false;
  return key !== lastFired;
}

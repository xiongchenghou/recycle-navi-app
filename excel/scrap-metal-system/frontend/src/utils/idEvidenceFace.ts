import type { TranslateParams, TranslationKey } from '../i18n';
import type { Slip, SlipIdEvidence, SlipIdThumb } from '../types';

/**
 * 取引履歴の「証件」列 —— 伝票ごとの証件の状態を<b>どう見せるか</b>の唯一の出どころ
 * （2026-10-10 v8 草稿・D11 の 8 態。規格 `DESIGN-transaction-history-redesign-20261010.md` §2.6.3）。
 *
 * <p>大王 10-10「伝票No の後ろの列に、この伝票で使った客の証件の絵。有れば出す、無ければ空。
 * 重複も受け入れる」。判定（どの態か）は後端 `SlipIdEvidenceSql.STATE` が一本で持ち、
 * ここは<b>読むだけ</b>（JSX に条件を書かない —— 一覧には描画テストが薄い）。</p>
 *
 * <h3>🔴 守っていること</h3>
 * <ul>
 *   <li><b>`idEvidence` が無い行は null を返す（＝何も描かない）。</b>後端がまだ古い・充填が落ちた
 *       だけの行を「なし」と描くと、材料が届かない日に全行が赤くなる
 *      （brief §6 の硬い要件。2026-09 に「免許証 未」で同じ形を踏んでいる）。
 *       知らない値（後端に態が増えた日）も同じく描かない。</li>
 *   <li><b>既往（REUSED）を「この取引で読んだ」と書かない</b>（09-29 裁定「老客免扫描」を本日提示と
 *       書かない）。格・角標・拡大・CSV 文字のどれでも「既往」と名乗る。</li>
 *   <li><b>期限切れは色だけで伝えない</b>：赤点には `sr-only` の文字を添え、title にも書く。</li>
 * </ul>
 */

type Translate = (key: TranslationKey, params?: TranslateParams) => string;

/** 8 態（後端の正本と同じ並び） */
export const ID_EVIDENCE_STATES: readonly SlipIdEvidence[] = [
  'THIS_SLIP', 'REUSED', 'ON_FILE', 'NONE', 'CORP_QUICK', 'SALE', 'EXCEL', 'UNKNOWN',
];

/** 小図を出す 3 態（＝ `GET /slips/id-thumbs` で取りに行く対象・拡大できる対象） */
export const ID_THUMB_STATES: ReadonlySet<SlipIdEvidence> = new Set<SlipIdEvidence>([
  'THIS_SLIP', 'REUSED', 'ON_FILE',
]);

/** 格の箱の色づかい（小図を出さない態だけ） */
export type IdEvidenceBoxTone = 'none' | 'muted' | 'sale';

export interface IdEvidenceFace {
  kind: SlipIdEvidence;
  /** 小図を出す（THIS_SLIP / REUSED / ON_FILE） */
  showsThumb: boolean;
  /** 淡く出す（ON_FILE。この取引で読んだ物ではない） */
  faded: boolean;
  /** 右上の角標（REUSED「既往」・ON_FILE「控え」）。無ければ null */
  cornerTag: string | null;
  /** 角標の色（REUSED＝橙 #b25000 / ON_FILE＝灰 #636366） */
  cornerTone: 'reused' | 'onFile' | null;
  /** 右下の 2 枚目の角標（ON_FILE で控えの初回登録が取引より後「取引後」） */
  afterTag: string | null;
  /** 小図を出さない態の箱の文字（なし・法人・—・Excel・?） */
  boxText: string | null;
  boxTone: IdEvidenceBoxTone | null;
  /** NONE の小字（申告・署名 / 署名のみ） */
  subText: string | null;
  /** 受付の証件が取引日の時点で期限切れ（THIS_SLIP / REUSED だけ） */
  expired: boolean;
  /** 赤点に添える読み上げ用の文字 */
  expiredText: string;
  /** 格の title ＝ aria-label ＝ 小図の alt（触屏・鍵盤でも同じ文が読める） */
  title: string;
  /** 手機カードの小札の文字（＝ CSV の文字） */
  chip: string;
  /** 押すと拡大を開く */
  zoomable: boolean;
}

/** 読むのは証件の材料だけ（テストで伝票まるごとを組まなくてよいように） */
export type IdEvidenceSource = Pick<
  Slip,
  'idEvidence' | 'idEvidenceAt' | 'idExpired' | 'idCheckMethod' | 'idOnFileAfterTxn' | 'idBackOnly'
>;

const KNOWN = new Set<string>(ID_EVIDENCE_STATES);

/** 後端から来た値を 8 態へ。無い・知らない値は null（＝描かない） */
export function idEvidenceKind(raw: string | null | undefined): SlipIdEvidence | null {
  return raw != null && KNOWN.has(raw) ? (raw as SlipIdEvidence) : null;
}

/** この伝票の小図を取りに行くか（取りに行く 3 態のどれか） */
export function wantsIdThumb(slip: Pick<Slip, 'idEvidence'>): boolean {
  const kind = idEvidenceKind(slip.idEvidence);
  return kind != null && ID_THUMB_STATES.has(kind);
}

/**
 * 時刻の文字列 → `yyyy/MM/dd`。
 *
 * <p>後端の時刻は <b>時区の付かない LocalDateTime（JST の壁時計）</b>で来るので、
 * 日付の部分を<b>そのまま</b>読む（`new Date()` に通すと実行環境の時区で日付がずれ得る）。
 * 時区の付いた値（`Z` / `+09:00`）だけは Asia/Tokyo の日付へ直す。読めなければ null。</p>
 */
export function idEvidenceDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/.test(iso);
  if (!zoned) return `${m[1]}/${m[2]}/${m[3]}`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}/${get('month')}/${get('day')}`;
}

/** NONE の小字。古物台帳の「確認の方法」の原値から */
function noneSubKey(method: string | null | undefined): TranslationKey | null {
  if (method === 'DECLARATION_AND_SIGNATURE') return 'history.idEvidence.sub.declaration';
  if (method === 'SIGNATURE_ONLY') return 'history.idEvidence.sub.signatureOnly';
  return null;
}

function noneChipKey(method: string | null | undefined): TranslationKey {
  if (method === 'DECLARATION_AND_SIGNATURE') return 'history.idEvidence.chip.noneDeclaration';
  if (method === 'SIGNATURE_ONLY') return 'history.idEvidence.chip.noneSignatureOnly';
  return 'history.idEvidence.box.none';
}

const EMPTY: Omit<IdEvidenceFace, 'kind' | 'title' | 'chip' | 'expiredText'> = {
  showsThumb: false,
  faded: false,
  cornerTag: null,
  cornerTone: null,
  afterTag: null,
  boxText: null,
  boxTone: null,
  subText: null,
  expired: false,
  zoomable: false,
};

/**
 * 伝票 1 枚の証件の見せ方。<b>`idEvidence` が無い・知らない値なら null</b>（＝格を空にする）。
 */
export function idEvidenceFace(slip: IdEvidenceSource, t: Translate): IdEvidenceFace | null {
  const kind = idEvidenceKind(slip.idEvidence);
  if (kind == null) return null;
  const date = idEvidenceDate(slip.idEvidenceAt);
  const expiredText = t('history.idEvidence.expired');
  const base = { ...EMPTY, kind, expiredText };

  switch (kind) {
    case 'THIS_SLIP':
    case 'REUSED': {
      const expired = slip.idExpired === true;
      const titleKey: TranslationKey = kind === 'THIS_SLIP'
        ? (date ? 'history.idEvidence.title.thisSlip' : 'history.idEvidence.title.thisSlipNoDate')
        : (date ? 'history.idEvidence.title.reused' : 'history.idEvidence.title.reusedNoDate');
      const title = t(titleKey, date ? { date } : undefined)
        + (expired ? t('history.idEvidence.expiredSuffix') : '');
      const chip = t(kind === 'THIS_SLIP' ? 'history.idEvidence.chip.thisSlip' : 'history.idEvidence.tag.reused')
        + (expired ? t('history.idEvidence.chip.expiredSuffix') : '');
      return {
        ...base,
        showsThumb: true,
        zoomable: true,
        expired,
        cornerTag: kind === 'REUSED' ? t('history.idEvidence.tag.reused') : null,
        cornerTone: kind === 'REUSED' ? 'reused' : null,
        title,
        chip,
      };
    }
    case 'ON_FILE': {
      const after = slip.idOnFileAfterTxn === true;
      return {
        ...base,
        showsThumb: true,
        zoomable: true,
        faded: true,
        cornerTag: t('history.idEvidence.tag.onFile'),
        cornerTone: 'onFile',
        afterTag: after ? t('history.idEvidence.tag.afterTxn') : null,
        title: t(after ? 'history.idEvidence.title.onFileAfter' : 'history.idEvidence.title.onFile'),
        chip: t(after ? 'history.idEvidence.chip.onFileAfter' : 'history.idEvidence.tag.onFile'),
      };
    }
    case 'NONE': {
      const subKey = noneSubKey(slip.idCheckMethod);
      return {
        ...base,
        boxText: t('history.idEvidence.box.none'),
        boxTone: 'none',
        subText: subKey ? t(subKey) : null,
        title: t(slip.idBackOnly === true ? 'history.idEvidence.title.noneBackOnly' : 'history.idEvidence.title.none'),
        chip: t(noneChipKey(slip.idCheckMethod)),
      };
    }
    case 'CORP_QUICK':
      return {
        ...base,
        boxText: t('history.idEvidence.box.corpQuick'),
        boxTone: 'muted',
        title: t('history.idEvidence.title.corpQuick'),
        chip: t('history.idEvidence.box.corpQuick'),
      };
    case 'SALE':
      return {
        ...base,
        boxText: t('history.idEvidence.box.sale'),
        boxTone: 'sale',
        title: t('history.idEvidence.title.sale'),
        chip: t('history.idEvidence.box.sale'),
      };
    case 'EXCEL':
      return {
        ...base,
        boxText: t('history.idEvidence.box.excel'),
        boxTone: 'muted',
        title: t('history.idEvidence.title.excel'),
        chip: t('history.idEvidence.box.excel'),
      };
    case 'UNKNOWN':
      return {
        ...base,
        boxText: t('history.idEvidence.box.unknown'),
        boxTone: 'muted',
        title: t('history.idEvidence.title.unknown'),
        chip: t('history.idEvidence.chip.unknown'),
      };
  }
}

/** 拡大の見出しの札（3 態だけ。色は 蓝／橙／灰） */
export function idZoomStateLabel(kind: SlipIdEvidence, t: Translate): { text: string; tone: 'blue' | 'orange' | 'gray' } | null {
  if (kind === 'THIS_SLIP') return { text: t('history.idEvidence.zoom.stateThisSlip'), tone: 'blue' };
  if (kind === 'REUSED') return { text: t('history.idEvidence.zoom.stateReused'), tone: 'orange' };
  if (kind === 'ON_FILE') return { text: t('history.idEvidence.zoom.stateOnFile'), tone: 'gray' };
  return null;
}

/** 拡大の説明文（3 態だけ） */
export function idZoomDescription(slip: IdEvidenceSource, t: Translate): string | null {
  const kind = idEvidenceKind(slip.idEvidence);
  const date = idEvidenceDate(slip.idEvidenceAt);
  if (kind === 'THIS_SLIP') {
    return date
      ? t('history.idEvidence.zoom.descThisSlip', { date })
      : t('history.idEvidence.zoom.descThisSlipNoDate');
  }
  if (kind === 'REUSED') {
    return date
      ? t('history.idEvidence.zoom.descReused', { date })
      : t('history.idEvidence.zoom.descReusedNoDate');
  }
  if (kind === 'ON_FILE') {
    const head = t('history.idEvidence.zoom.descOnFile');
    return date ? `${head}${t('history.idEvidence.zoom.descOnFileSince', { date })}` : head;
  }
  return null;
}

/** マイナンバーカードの書類種別（後端 `IdDocumentOcrClient.MY_NUMBER_DOC_TYPE` と同じ値・業務データ） */
export const MY_NUMBER_DOC_TYPE = 'マイナンバーカード';

/**
 * 拡大の「裏」欄をどうするか。
 * <ul>
 *   <li>`idBackViewable=true`（後端が「個人・裏あり・表裏ともマイナンバーカードではない」と判定）だけ取りに行く</li>
 *   <li>それ以外は<b>一切取りに行かない</b>（番号法：裏面には個人番号が必ず載る）。
 *       表がマイナンバーカードなら「表示しません」、他は「すべて見る」へ案内</li>
 * </ul>
 */
export function idZoomBackPlan(
  slip: Pick<Slip, 'idBackViewable'>,
  frontDocType: string | null | undefined,
): 'fetch' | 'myNumber' | 'elsewhere' {
  if (slip.idBackViewable === true) return 'fetch';
  if (frontDocType === MY_NUMBER_DOC_TYPE) return 'myNumber';
  return 'elsewhere';
}

/** 拡大で原図を取りに行く先。受付の証件（`/id-document-intake/{id}/image`）か顧客の控え（`/customers/{id}/id-document/{side}/image`） */
export type IdZoomImageSource =
  | { kind: 'intake'; intakeId: number }
  | { kind: 'document'; customerId: number; side: 'FRONT' | 'BACK'; contactId?: number };

/**
 * 拡大の「表」の取り先。<b>小図の応答（後端が態を引き直し、表・テストでない 1 枚だけを選んだ出どころ）だけ</b>を使う。
 *
 * <p>🔴 <b>一覧の材料（`idFrontIntakeId` / `customerId`）から推さない</b>（2026-10-10 の審査で塞いだ穴）:</p>
 * <ul>
 *   <li>受付の預かりの口（`/id-document-intake/{id}/image`）は表裏を見ずに出す。台帳のもう 1 本の書き込み経路は
 *       表裏を確かめていないので、推すと<b>裏（マイナンバーカードなら個人番号）が「表」として出る</b>
 *       —— 小図の端点が `side='FRONT'` で弾いた物を、拡大が裏口から出してしまう</li>
 *   <li>顧客の控えの口は担当者を指定しないと本人の枠しか読まず、テストの写しも除かない
 *      （法人の表が担当者の枠にしか無ければ 404、本人の枠がテストの写しならそれが出る）</li>
 * </ul>
 * <p>応答が無い（総開関オフ・出せる物が無い）なら null ＝<b>取りに行かない</b>
 * （規格 §3.7「関掉时…前端只显示状态」）。拡大は「この客の証件をすべて見る」へ案内する。</p>
 */
export function idZoomFrontSource(record: SlipIdThumb | null | undefined): IdZoomImageSource | null {
  if (record?.source === 'INTAKE' && record.intakeId != null) {
    return { kind: 'intake', intakeId: record.intakeId };
  }
  if (record?.source === 'DOCUMENT' && record.customerId != null) {
    return record.contactId != null
      ? { kind: 'document', customerId: record.customerId, side: 'FRONT', contactId: record.contactId }
      : { kind: 'document', customerId: record.customerId, side: 'FRONT' };
  }
  return null;
}

/**
 * 拡大の「裏」の取り先。<b>`idBackViewable=true` のときだけ</b>（`idZoomBackPlan`）。
 * 台帳が凍結するのは表だけなので、裏は顧客の控え（現在）を出す。
 *
 * <p>🔴 <b>担当者を指定しない ＝ 顧客本人の枠</b>。後端が `idBackViewable` を判定したのは本人の枠の裏
 * （`has_personal_back` は `contact_id IS NULL`・テストでない物）だけなので、表が担当者の枠から来ていても
 * 裏をその担当者の枠から引かない（判定していない裏を出すことになる）。</p>
 */
export function idZoomBackSource(slip: Pick<Slip, 'idBackViewable' | 'customerId'>): IdZoomImageSource | null {
  if (slip.idBackViewable !== true || slip.customerId == null) return null;
  return { kind: 'document', customerId: slip.customerId, side: 'BACK' };
}

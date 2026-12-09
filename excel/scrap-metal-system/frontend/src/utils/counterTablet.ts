import { parseSplitTurn, type SplitTurn } from './slipSplitTurn';
import { snapshotUnit } from './slipItemSummary';
import { plateFromDisplaySync, type CanonicalPlate } from './counterPlateSync';
import type { CounterIdExitRoute } from './counterIdExit';
import type { ClaimedCounterSession } from '../api/counterAgent';
import type { CounterPartyKind } from './counterFlow';
import type { CounterReceptionMode } from '../api/counter';
import { formatUnitPriceDisplay } from './numberInput';

/**
 * 受付端末（iPad）の判断は全部ここ（V93・便 2）。
 *
 * <p>🔴 <b>JSX の中に判断を書かないこと。</b> この画面は客が直接触る唯一の面で、
 * 壊れても操作員には見えない（客は黙って帰る）。判断を純関数へ出して固定する
 * —— このリポジトリが「並行窓口の作法 ⑦」で決めた規則そのもの。</p>
 */

/** iPad が今どの面を出しているか。 */
export type CounterFace =
  /** 資格を持っていない。登録コードを読ませる面 */
  | 'unregistered'
  /** 資格は通ったが仕事が無い。ロゴと挨拶だけ（顧客データを 1 文字も出さない） */
  | 'idle'
  /** 接客中。客が自分の情報を確かめている */
  | 'serving'
  /** 送信し終えた。8 秒で待機へ戻る（裁定 25-3） */
  | 'done'
  /** 係員が取り消した。名乗って 3 秒で待機へ戻る（裁定 4-3） */
  | 'cancelled'
  /** 後端へ届かない。「係員にお知らせください」（裁定 B-11） */
  | 'offline';

/**
 * PC が送ってきた「この 1 回の接客で客に見せてよい内容」。
 *
 * <p>🔴 <b>ここに主档の既存 PII を入れてはいけない</b>（裁定 B-5 / 18-1）。
 * 人違いのまま他人の住所が客の目の前に出る。入ってよいのは
 * <b>本次の証件から読んだ値</b>と、本人確認のための最小限（姓・車号・前回来店日）だけ。</p>
 */
/** 司機直接署名（Q-21）の印のうち、OCR 端が使う分だけ。版・時刻・顧客 id は端末へ出さない */
export interface CounterDriverDirectSign { contactId: number; intakeId: number; driverName: string; companyName: string }

/**
 * PC の操作員が「なし」で放行した印（サーバーだけが書く）。誰がはサーバーと PC だけが持ち、平板は有無と時刻だけ読む。
 * `name`＝OCR が氏名を読み違えたとき、操作員が証明書の実物を見て「証明書と同じ」と確かめた氏名（申告がこれと同じなら通る）
 */
export interface CounterContactWaiver { phone?: { at?: string }; address?: { at?: string }; name?: { at?: string; name: string } }

export interface CounterDisplay {
  /** 拆単 B2: 「N 人目 ／ M 人」（PC が積む・utils/slipSplitTurn.ts） */
  splitTurn?: SplitTurn;
  /** 拆単の来店の合計（円・PC が積む・特典の新版が最後の 1 人で下限を測る・大王 2026-12-09 ⑩）。金額だけ・誰の分かは来ない */
  splitVisitTotalYen?: number;
  /** 計量中の品目数（G3・裁定 185 ②）。サーバーが置く・明細を送ると消える。🔴 件数だけ（金額・品名は来ない） */
  weighingItems?: number;
  /** 司機直接署名: 証件を読み直さず署名へ直行し、署名面に司機名＋会社名を大きく出す。サーバーだけが書く印（PC の要求では付かない） */
  driverDirectSign?: CounterDriverDirectSign;
  /**
   * 🔴 本人確認が要るか（大王 2026-10-11）。サーバーが PC の明細から決める印（PC の送った値は捨てる）。
   * NAME_SIGN＝銅なし・1 万円未満と判っている便（氏名と署名だけ・10-10）。無い・知らない値は厳格（FULL）へ倒す。
   */
  identityCheck?: 'FULL' | 'NAME_SIGN';
  /** 電話・住所を PC の操作員が「なし」で放行した（厳格な便の出口）。サーバーだけが書く */
  contactWaiver?: CounterContactWaiver;
  /** 販売は読み取り専用。未知値・旧JSONは従来の仕入へ倒す。 */
  mode?: 'SALE' | 'PURCHASE';
  subtotal?: string;
  tax?: string;
  taxRate?: number;
  /**
   * 明細の状態（後端が控えた detailsSync）。rev/total ＝PC が最後に送った版・合計、
   * confirmedRev/confirmedTotal ＝客が確認した版・合計。客の確認は「同じ版・同じ合計」でだけ有効
   * （大王 2026-10-06「確认＋签字」。判断は `utils/counterSaleConfirm.ts`）。販売だけ読む。
   */
  details?: { rev?: string; total?: number; confirmedRev?: string; confirmedTotal?: number; withdrawnRev?: string };
  /** Server-owned explicit recovery command. The session ID is the one-shot media generation. */
  restartScanner?: boolean;
  /** 「〇〇 様」。姓だけのことが多い */
  name?: string;
  /** 車号 4 桁。客が自分で「違う」と言えるようにするための鍵（裁定 5-2） */
  plateNo?: string;
  /**
   * ナンバーの地名・分類番号・かな（裁定 71-1、2026-09-18）。
   *
   * <p>⚠️ <b>これは上の「主档の既存 PII を送らない」（裁定 B-5 / 18-1）の明示的な例外</b>。
   * 大王が代価（人を選び違えたとき、他人の車牌が客の目に入る）を承知したうえで、
   * <b>出す</b>と裁定した。理由: 車牌は自宅住所ほど機微ではなく、
   * <b>その車は現に外に停まっていて誰でも見える</b>。
   * （⚠️ かつてここには「住所の 70-4 とは逆方向」と書いてあったが、
   * <b>その 70-4 は 2026-09-18 に大王が廃止した</b> —— 住所も同じ側に来ている。）</p>
   *
   * <p>なぜ要るか: 同じ尾号に複数人がぶら下がる問題を解くのは氏名住所ではなく
   * <b>車牌の四項</b>（裁定 38-2）。本番実測で `plate_no` は 8,927 人が持つのに
   * 地名・分類・かなは 1% 未満しか埋まっていない。</p>
   *
   * <p>🔴 <b>送り手は 2 か所ある</b>（`components/SlipForm.tsx`: session 作成時の `displayJson` と
   * `pushCounterDisplay`）。`updateDisplay` は<b>列ごと上書き</b>なので、片方が落とすと
   * iPad 上でその鍵が消える —— 明細を送った瞬間にナンバーだけ消える、という形になる。
   * `counterPlateDisplay.guard.test.ts` が<b>両方の JSON に 3 鍵が在ること</b>を釘付けにしている。</p>
   *
   * <p>客が直した値は `submittedJson.declared` で PC へ返り、`counterPlateReturn.ts` が
   * 主档へ書く分を決める（撞っても印刷は止めない・裁定 61-4）。</p>
   */
  /*
   * 🔴 ご住所（主档の控え）は<b>送らない・受け取らない</b>（根の裁定表 2026-09-25「住所・生年月日は従来どおり出さない」、
   * Q-20・大王 2026-09-26「住址、生日不显示」）。2026-09-18 の「地址也显示」で一時 PC から送っていたが、
   * 09-25 の裁定で戻した。客が住所を選ぶ／証件で読んだ住所だけが iPad に出る。白名単に鍵が無いので、
   * PC が誤って送っても iPad は落とす（漏洩の最後の門）。
   */
  plateRegion?: string;
  plateClass?: string;
  plateKana?: string;
  /**
   * 車牌の正本と、格ごとに最後に書いた側（{@code plateSync}）。PC と iPad の両側から入れる窓を
   * 一度でも使った受付だけ（大王 2026-09-27 09:3x）。判断は {@code utils/counterPlateSync.ts}。
   */
  plate?: CanonicalPlate;
  /**
   * <b>本次</b>読み取った証件の中身（便 3 / 便 6）。
   *
   * <p>🔴 主档の既存値をここへ入れない（裁定 B-5）。入ってよいのは
   * 「たった今この台の上で読んだもの」だけ。人違いのときでも、
   * 出るのは<b>客自身が今出した証件</b>なので漏洩にならない。</p>
   */
  idDoc?: CounterIdDocument;
  /*
   * 🔴 <b>電話はここに置かない。</b>
   *
   * 裁定 B-3 は「電話欄に値が有れば表示だけ、無ければ入力させる」と言うが、
   * 免許証に電話は載っていないので、値の出どころは<b>主档しか無い</b>。
   * そして裁定 B-5 / 18-1 は「主档の既存 PII を客の端末へ送らない —— 人違いの
   * まま他人の情報が出る」と言う。<b>後者を採る</b>（漏れたら取り返せない側）。
   *
   * 2026-09-25 の大王裁定で、今回読んだ証件の全名（客が直した物を優先）と生年月日が控えに一意に合うときだけ、
   * `/counter-agent/session` の読み取り結果から旧電話を返して客に確認してもらう。
   * 初回・複数候補・生年月日が読めない便は空で始まる。
   */
  /**
   * 身分証が出せない／読めない便で、<b>操作員が</b>選んだ道（裁定 2026-09-18）。
   *
   * <p>🔴 <b>これは PII ではなく画面の制御。</b>この列は元々「iPad に何を出すか」を
   * 運ぶ通路（`items` / `remarks` / `total` も同じ）なので、専用の列や端点を作らず
   * ここに乗せている —— 移行番号を取らずに済む。</p>
   *
   * <p>⚠️ <b>`updateDisplay` は列ごと上書き。</b>明細を送るときにこの鍵を落とすと、
   * 送った瞬間に iPad が読み取り画面へ戻る（ナンバー 71-1 と同じ事故の形）。
   * 送り手 2 か所は必ず揃えること。</p>
   */
  idExitRoute?: CounterIdExitRoute;
  /** PC側サーバーが記録した前回の手入力の出所。証件照合ではない。 */
  manualSourceSessionId?: string;
  /**
   * 操作員が PC で転記した申告の版（server が書く・iPad は読むだけ）。
   * 🔴 これが在る受付は<b>確認の顔</b>を出す（`idExitRoute` は `CUSTOMER_INPUT` へ寄せて渡す）。送る確認・署名・自動保存には
   * この版を載せる —— 古い画面から来た物を後端が断る（転記より前の停筆保存で転記を消さない）。
   */
  operatorTranscriptionVersion?: string;
  /** Opaque server-owned PC document choice generation, never generated by the tablet. */
  operatorDocumentChoiceVersion?: string;
  /** 明細（裁定 12: <b>金が動くものは全部客に見せる</b>） */
  items?: CounterLineItem[];
  /** 備考。控除の説明もここに出る（裁定 12: 署名してから紙で気付く形を作らない） */
  remarks?: string;
  /** 税込合計の表示用文字列。計算は PC 側の 1 か所が持つ（前端で二度計算しない） */
  total?: string;
  /** 同じ版の伝票から整形した重量計・税。計算済みの値だけを運ぶ。 */
  summary?: CounterDetailsSummary;
  /** 印紙代（表示用・例 ¥200）。出すときだけ来る —— 判断は PC の counterStampLine（大王 2026-09-27 朝） */
  stampDuty?: string;
  /** 印紙代を引いた実際のお支払額（表示用） */
  actualPayment?: string;
  /** 別収費用（裁定 138〔仮番〕）。出すときだけ来る —— 判断は PC の counterOffSlipLine */
  offSlipTotal?: string;
  offSlipDetail?: string;
  offSlipPay?: string;
  offSlipCollectNet?: string;
  offSlipInCash?: true;
  /**
   * 支払方法（PC の伝票の選択・大王 2026-10-25 飲み物のご案内の文を分ける）。客に見せる文言ではない。
   * 知らない値・無い便（法人の快速は後端が鍵を落とす）は undefined —— 判断は utils/counterDrinkPerk.ts
   */
  paymentMethod?: 'CASH' | 'MONTHLY' | 'TRANSFER' | 'PAY_LATER';
  /**
   * 続き伝票（BOARD #34）: 束が 2 枚以上のときだけ。明細は紙の順に並び、<b>各枚の行数</b>で区切って
   * 小計を出す（0 の 09-26 指示「列出每一张，再显示合计」・裁定 12 の「金が動く物は全部見せる」はそのまま）。
   */
  slips?: CounterDisplaySlip[];
  /**
   * 法人の便か（便5・大王裁定 2026-09-18）。<b>これが頁の枚数を決める</b>。
   *
   * <p>⚠️ 「company が有れば法人」と当て推量しないこと —— 会社名が空の便で
   * 頁数が静かに変わる。PC が明示的に送った値だけを見る。</p>
   */
  partyKind?: CounterPartyKind;
  /**
   * この人を<b>すでに知っているか</b>（便5・裁定 F-2）。
   *
   * <p>初回のお客様にだけ「登録形式」の 1 枚を出すために要る。
   * ⚠️ <b>顧客 id は送らない</b> —— iPad が要るのは「初めてか否か」だけで、
   * どの顧客かを知る必要は無い（裁定 B-12 の接口最小化）。設備が持ち去られても、
   * この鍵から判るのは真偽値 1 つだけ。</p>
   *
   * <p>⚠️ 知らない値・欠けている値は<b>常連</b>へ倒す。初回の人に訊き損ねても
   * 操作員が PC で直せるが、常連に毎回訊くと「この店は自分を覚えない」になる。</p>
   */
  returning?: boolean;
  /**
   * 会社そのもの（法人の 2 枚目で確かめる）。
   *
   * <p>⚠️ これは「主档の既存 PII を送らない」（裁定 B-5）の<b>例外</b>。
   * 法人の名称と本店所在地は登記されて誰でも引ける公開情報で、個人の住所（裁定 70-4 は
   * 2026-09-18 に廃止・控えの住所は出す）とは
   * 機微さが違う。しかも法令が台帳に要求している当の項目なので、客に確かめてもらう。</p>
   */
  company?: CounterCompany;
  /**
   * 今日来た担当者（法人の 3 枚目）。PC で選ばれた既登録の人なら値が入って来る。
   * 「はじめての方」なら空 —— 客が自分で入れる。
   */
  contact?: CounterContact;
}

/** PC が指定した会社。本人の住所と電話とは分ける。 */
export interface CounterCompany {
  name?: string;
  phone?: string;
}

/** 担当者の 3 項。フリガナと生年月日は任意（裁定 Q6）。 */
export interface CounterContact {
  /** 既登録の担当者を PC で選んだときだけ。新しい方なら付かない */
  id?: number;
  name?: string;
  furigana?: string;
  /** `YYYY-MM-DD`。空 = 聞いていない */
  birthDate?: string;
  /** PC で選んだ担当者の電話（担当者の頁へ先に入れる・客が直せる・大王 2026-09-27 16:0x） */
  phone?: string;
}

/** 台の上で読んだ証件の中身。 */
export interface CounterIdDocument {
  name?: string;
  kana?: string;
  address?: string;
  birthDate?: string;
  expiresOn?: string;
  docType?: string;
}

/** PDF と同じ表示だけを担当する。保存単位を使い、欠落単位は PDF と同じ kg。 */
function counterPdfMoney(n: number): string {
  return Number.isFinite(n) ? `¥${Math.trunc(n).toLocaleString('en-US')}` : '-';
}

/** PDF の単価は小数を残す。金額用 formatYen の整数化を単価に流用しない。 */
export function counterDisplayUnitPrice(value: string | number | null | undefined): string | undefined {
  if (value == null || value === '') return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) return '-';
  if (n === 0) return undefined;
  if (Number.isInteger(n)) return counterPdfMoney(n);
  return `¥${n.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 })}`;
}

/** PDF fQuantity と同じ空欄・小数第1位。単位は保存行の控えを使う。 */
export function counterDisplayQuantity(value: string | number | null | undefined, unit: string): string | undefined {
  if (value == null || value === '') return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) return '-';
  if (n === 0) return undefined;
  return `${n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}${unit}`;
}

/** 訳名を引くための商品の形（`Product` の一部）。 */
export type CounterProductNames = { name: string; nameEn?: string | null; nameZh?: string | null; nameVi?: string | null };

/** 後端の照合（`translate(name,'():','（）：')`）と同じ口径。前後の空白も落とす */
export function counterProductNameKey(name: string): string {
  return name.trim().replace(/\(/g, '（').replace(/\)/g, '）').replace(/:/g, '：');
}

function counterProductNameIndex(products?: readonly CounterProductNames[]): Map<string, Pick<CounterLineItem, 'nameEn' | 'nameZh' | 'nameVi'>> {
  const index = new Map<string, Pick<CounterLineItem, 'nameEn' | 'nameZh' | 'nameVi'>>();
  for (const p of products ?? []) {
    const en = p.nameEn?.trim(), zh = p.nameZh?.trim(), vi = p.nameVi?.trim();
    if (!en && !zh && !vi) continue;
    index.set(counterProductNameKey(p.name), { ...(en ? { nameEn: en } : {}), ...(zh ? { nameZh: zh } : {}), ...(vi ? { nameVi: vi } : {}) });
  }
  return index;
}

/**
 * OCR の明細に出す品名（10-18 大王 C 案）: 画面の言語に訳名があれば<b>訳名を主・日本語の原名を小さく下に</b>。
 * 日本語の画面・訳名の無い商品は日本語だけ（sub なし）。紙の伝票と店員の言葉は日本語なので原名は消さない。
 */
export function counterItemName(item: Pick<CounterLineItem, 'productName' | 'nameEn' | 'nameZh' | 'nameVi'>, locale: string | undefined): { main: string; sub?: string } {
  const lang = locale ?? '';
  const translated = lang.startsWith('en') ? item.nameEn : lang.startsWith('zh') ? item.nameZh : lang.startsWith('vi') ? item.nameVi : undefined;
  return translated && translated !== item.productName ? { main: translated, sub: item.productName } : { main: item.productName };
}

export function counterDisplayItems(
  items: ReadonlyArray<{ productName?: string; grossWeight?: string; emptyWeight?: string;
                         dustDeduction?: string; weightDeduction?: string; netWeight?: string; unitPrice?: string;
                         amount?: string | number | null; unit?: string | null; priceTaxMode?: string | null }>,
  sale = false,
  /** 商品マスタ（V151 の多言語名）。明細は品名しか持たないので名前で引く。無ければ訳名を付けない */
  products?: readonly CounterProductNames[],
): CounterLineItem[] {
  const names = counterProductNameIndex(products);
  return items
    .filter((it) => (it.productName ?? '').trim() !== '')
    .map((it) => ({ it, unit: snapshotUnit(it) }))   // 単位の口径は一か所（空は kg・品名にタイヤなら本・10-09）
    .map(({ it, unit }) => ({
      productName: it.productName ?? '',
      ...names.get(counterProductNameKey(it.productName ?? '')),
      ...(sale ? { priceTaxMode: it.priceTaxMode === 'INCL' ? 'INCL' as const : 'EXCL' as const } : {}),
      grossWeight: counterDisplayQuantity(it.grossWeight, unit),
      emptyWeight: counterDisplayQuantity(it.emptyWeight, unit),
      dustDeduction: counterDisplayQuantity(it.dustDeduction, unit),
      weightDeduction: counterDisplayQuantity(it.weightDeduction, unit),
      netWeight: counterDisplayQuantity(it.netWeight, unit),
      unitPrice: sale ? (it.unitPrice ? formatUnitPriceDisplay(it.unitPrice) : undefined) : counterDisplayUnitPrice(it.unitPrice),
      // 保存金額を表示するだけ。正味重量 × 単価から金額を作り直さない。
      amount: it.amount != null && it.amount !== '' && Number(it.amount) !== 0 ? counterPdfMoney(Number(it.amount)) : undefined,
    }));
}

/** 合計・税も PDF と同じ表記。0 は ¥0、欠落値は空（架空のゼロにしない）。 */
export function counterDisplayTotal(v: number | string | null | undefined): string | undefined {
  if (v == null || v === '') return undefined;
  return counterPdfMoney(Number(v));
}

/**
 * iPad へ送る明細の<b>印</b>（Q-20260926-21）。送った後に明細・合計・備考を直したかを見分けるためだけの文字列 ——
 * 送る中身（{@link counterDisplayItems}・{@link counterDisplayTotal}・備考）と<b>同じ物</b>から作る。
 */
export function counterDetailsRevision(
  items: Parameters<typeof counterDisplayItems>[0], total: number | null | undefined, remarks: string | null | undefined,
  /** 印紙代の一行（counterStampLine の結果）。🔴 これも送る中身なので印に入れる —— 現金で送ってから振込へ直したら再送を促す（A の査読 #370） */
  stampLine?: { stampDuty: string; actualPayment: string } | undefined,
  summary?: CounterDetailsSummary | { mode: 'SALE'; subtotal?: string; tax?: string; taxRate?: number },
  slips?: CounterDisplaySlip[],
  /** 送る明細と同じ商品マスタ。🔴 訳名も客に見せる中身なので印に入れる（訳名が後から届いたら再送・再確認・#946 Codex 審査） */
  products?: readonly CounterProductNames[],
  /** 別収費用の一行（counterOffSlipLine の結果）。送る中身なので印に入れる。無ければ鍵ごと無い（今までの版と同じ） */
  offSlip?: object,
): string {
  const sale = summary && 'mode' in summary ? summary : summary?.slipType === 'SALE'
    ? { mode: 'SALE' as const, subtotal: summary.subtotal, tax: summary.taxAmount, taxRate: Number(summary.taxRate) } : undefined;
  return JSON.stringify({ i: counterDisplayItems(items, sale?.mode === 'SALE', products), ...(sale ? { sale } : {}), t: counterDisplayTotal(total), r: remarks || '',
    s: stampLine ? `${stampLine.stampDuty}/${stampLine.actualPayment}` : '', summary, slips, ...(offSlip ? { o: offSlip } : {}) });
}

/** iPad に見せる束の 1 枚。total は表示用文字列（{@link counterDisplayTotal}） */
export interface CounterDisplaySlip {
  seq: number;
  itemCount: number;
  total: string;
}

/**
 * 明細 v2: 行番号 → その行の<b>上</b>に出す組頭（その枚の最初の行）。紙の伝票と同じ切り方
 * （PC が後端 `GET /slips/continuation-plan` の答えで割った `slips`）をそのまま使い、ここでは割らない。
 * 1 枚だけ・行数が合わない便は空（組頭を出さない）。
 */
export function counterSlipGroupStarts(slips: CounterDisplaySlip[] | undefined, itemCount: number)
  : Map<number, CounterDisplaySlip> {
  const m = new Map<number, CounterDisplaySlip>();
  if (!slips || slips.length <= 1) return m;
  if (slips.reduce((a, s) => a + s.itemCount, 0) !== itemCount) return m;
  let at = 0;
  for (const s of slips) {
    if (s.itemCount > 0) m.set(at, s);
    at += s.itemCount;
  }
  return m;
}

/** 客に見せる伝票の脚。税・金額の再計算はせず、PC の確定値を白名単で運ぶ。 */
export interface CounterDetailsSummary {
  slipType: 'PURCHASE' | 'SALE';
  taxRate?: string;
  weightTotal?: string;
  taxAmount?: string;
  subtotal?: string;
  adjustment?: string;
}

function pickDetailsSummary(raw: unknown): CounterDetailsSummary | undefined {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  if (o.slipType !== 'PURCHASE' && o.slipType !== 'SALE') return undefined;
  const str = (k: string): string | undefined => typeof o[k] === 'string' ? o[k].trim() || undefined : undefined;
  return { slipType: o.slipType, taxRate: str('taxRate'), weightTotal: str('weightTotal'),
    taxAmount: str('taxAmount'), subtotal: str('subtotal'), adjustment: str('adjustment') };
}

export interface CounterLineItem {
  productName: string;
  /** 商品マスタの訳名（V151）。無ければ鍵ごと無い */
  nameEn?: string;
  nameZh?: string;
  nameVi?: string;
  grossWeight?: string;
  emptyWeight?: string;
  dustDeduction?: string;
  weightDeduction?: string;
  netWeight?: string;
  unitPrice?: string;
  amount?: string;
  priceTaxMode?: 'EXCL' | 'INCL';
}

/**
 * `display_json` を客に見せられる形へ。
 *
 * <p>🔴 <b>壊れた JSON で画面を落とさない。</b> ここで throw すると iPad が白画面になり、
 * 客の前で復旧できない（操作員からは「送ったのに何も出ない」に見え、原因はどこにも出ない）。
 * 読めなければ<b>空の表示</b>へ倒す —— 名前が出ないだけで、客は「違います」を押せる。</p>
 *
 * <p>⚠️ 知らない鍵は<b>捨てる</b>。後から PC 側が住所や電話を積んでも、
 * この関数を通らない限り画面には出ない（白名単＝漏洩の最後の門）。</p>
 */
/** server が書いた転記の版。形が違えば「転記なし」へ倒す（値が化けた便で確認の顔を出さない） */
function pickOperatorTranscriptionVersion(raw: unknown): string | undefined {
  if (raw === null || typeof raw !== 'object') return undefined;
  const version = (raw as Record<string, unknown>)['version'];
  return typeof version === 'string' && version.length > 0 ? version : undefined;
}

function pickCompany(raw: unknown): CounterCompany | undefined {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const str = (key: string): string | undefined => {
    const v = obj[key];
    if (typeof v !== 'string') return undefined;
    return v.trim() || undefined;
  };
  const name = str('name');
  return name ? { name, ...(str('phone') ? { phone: str('phone') } : {}) } : undefined;
}

/** 白名単: 司機名・会社名が文字で、司機 id・預かり id が正の整数のときだけ。崩れていれば無い物として扱う（画面を直行させない） */
function pickDriverDirectSign(raw: unknown): CounterDriverDirectSign | undefined {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const id = (v: unknown): number | undefined => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : undefined;
  const text = (v: unknown): string | undefined => typeof v === 'string' && v.trim() ? v.trim() : undefined;
  const contactId = id(o['contactId']), intakeId = id(o['newIntakeId']), driverName = text(o['driverName']), companyName = text(o['companyName']);
  return contactId && intakeId && driverName && companyName ? { contactId, intakeId, driverName, companyName } : undefined;
}

function pickContact(raw: unknown): CounterContact | undefined {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const str = (key: string): string | undefined => {
    const v = obj[key];
    if (typeof v !== 'string') return undefined;
    return v.trim() || undefined;
  };
  const id = typeof obj['id'] === 'number' && Number.isInteger(obj['id']) && (obj['id'] as number) > 0
    ? (obj['id'] as number) : undefined;
  const contact: CounterContact = {
    // 🔴 生年月日は<b>読まない</b>（主档の生年月日を客の端末へ出さない・Q-20 / 根の裁定表 2026-09-25）
    id, name: str('name'), furigana: str('furigana'), phone: str('phone'),
  };
  return id != null || contact.name || contact.furigana || contact.phone ? contact : undefined;
}

/** 束の白名単（数と文字列だけ・20 枚まで）。形が崩れていれば出さない（1 枚の表示に倒す） */
function parseDisplaySlips(v: unknown): CounterDisplaySlip[] | undefined {
  if (!Array.isArray(v) || v.length <= 1 || v.length > 20) return undefined;
  const out: CounterDisplaySlip[] = [];
  for (const x of v) {
    if (x == null || typeof x !== 'object') return undefined;
    const r = x as Record<string, unknown>;
    if (typeof r.seq !== 'number' || typeof r.itemCount !== 'number' || typeof r.total !== 'string') return undefined;
    out.push({ seq: r.seq, itemCount: r.itemCount, total: r.total });
  }
  return out;
}

function pickContactWaiver(raw: unknown): CounterContactWaiver | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const one = (v: unknown) => v && typeof v === 'object' && !Array.isArray(v)
    ? { at: typeof (v as Record<string, unknown>)['at'] === 'string' ? (v as Record<string, string>)['at'] : undefined } : undefined;
  const out: CounterContactWaiver = {};
  const phone = one(r['phone']); const address = one(r['address']);
  const rawName = r['name'] && typeof r['name'] === 'object' && !Array.isArray(r['name']) ? r['name'] as Record<string, unknown> : null;
  const name = rawName && typeof rawName['name'] === 'string' && rawName['name'].trim() !== ''
    ? { at: typeof rawName['at'] === 'string' ? rawName['at'] : undefined, name: rawName['name'] } : undefined;
  if (phone) out.phone = phone;
  if (address) out.address = address;
  if (name) out.name = name;
  return phone || address || name ? out : undefined;
}

export function parseCounterDisplay(displayJson?: string | null, receptionMode: CounterReceptionMode = 'STANDARD'): CounterDisplay {
  if (!displayJson || !displayJson.trim()) return {};
  try {
    const raw: unknown = JSON.parse(displayJson);
    if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const obj = raw as Record<string, unknown>;
    const quick = receptionMode === 'CORPORATE_QUICK';
    const pick = (key: string): string | undefined => {
      const v = obj[key];
      if (typeof v !== 'string') return undefined;
      const trimmed = v.trim();
      return trimmed ? trimmed : undefined;
    };
    // ⚠️ 知らない鍵はここで落ちる。新しい項目を客に見せたくなったら
    //    <b>この関数に足す</b>のが唯一の道（白名単＝漏洩の最後の門）
    return {
      ...(obj.mode === 'SALE' || obj.mode === 'PURCHASE' ? { mode: obj.mode } : {}),
      ...(parseSplitTurn(obj.splitTurn) ? { splitTurn: parseSplitTurn(obj.splitTurn) } : {}),
      ...(typeof obj.splitVisitTotalYen === 'number' && Number.isFinite(obj.splitVisitTotalYen) && obj.splitVisitTotalYen >= 0
        ? { splitVisitTotalYen: obj.splitVisitTotalYen } : {}),
      ...(obj.mode === 'SALE' ? { subtotal: pick('subtotal'), tax: pick('tax'),
        taxRate: typeof obj.taxRate === 'number' && Number.isFinite(obj.taxRate) ? obj.taxRate : undefined } : {}),
      // 確認済みの印（再読込・再接続で常駐へ戻る根拠）。販売・買取どちらも読む
      details: pickDetailsSync(obj.detailsSync),
      name: quick ? undefined : pick('name'),
      ...(obj.restartScanner === true ? { restartScanner: true } : {}),
      plateNo: pick('plateNo'),
      // 裁定 71-1。送り手は SlipForm の 2 か所（上の型の注記を読むこと）
      plateRegion: pick('plateRegion'),
      plateClass: pick('plateClass'),
      plateKana: pick('plateKana'),
      // 車牌の正本と格ごとの書き手（大王 2026-09-27 09:3x「两边录入」）。判断は counterPlateSync
      plate: plateFromDisplaySync(obj) ?? undefined,
      // 🔴 ご住所・電話は<b>足さない</b>（主档の控えを客の端末へ出さない・上の型の注記）
      // 🔴 前回ご来店は読まない（裁定 71-8・45-4 を廃止）—— PC が送っても客の iPad には出さない。操作員だけが PC で見る
      remarks: typeof obj.remarks === 'string' && obj.remarks.trim() ? obj.remarks : undefined,
      total: pick('total'),
      summary: pickDetailsSummary(obj.summary),
      stampDuty: pick('stampDuty'),
      actualPayment: pick('actualPayment'),
      offSlipTotal: pick('offSlipTotal'),
      offSlipDetail: pick('offSlipDetail'),
      offSlipPay: pick('offSlipPay'),
      offSlipCollectNet: pick('offSlipCollectNet'),
      ...(obj.offSlipInCash === true ? { offSlipInCash: true as const } : {}),
      ...(obj.paymentMethod === 'CASH' || obj.paymentMethod === 'MONTHLY' || obj.paymentMethod === 'TRANSFER'
        || obj.paymentMethod === 'PAY_LATER' ? { paymentMethod: obj.paymentMethod } : {}),
      slips: parseDisplaySlips(obj.slips),
      idDoc: quick ? undefined : pickIdDocument(obj['idDoc']),
      items: pickItems(obj['items']),
      weighingItems: pickWeighingItems(obj['weighingItems']),
      // 制御鍵（裁定 2026-09-18）。知らない値は<b>道なし</b>へ倒す —— 値が化けた便で
      // 勝手に申告の頁が出ると、身分証を持っている客にまで職業を聞くことになる。
      operatorDocumentChoiceVersion: !quick && typeof obj['operatorDocumentChoiceVersion'] === 'string'
        && obj['operatorDocumentChoiceVersion'].length > 0 ? obj['operatorDocumentChoiceVersion'] : undefined,
      manualSourceSessionId: quick ? undefined : typeof obj['manualSourceSessionId'] === 'string' ? obj['manualSourceSessionId'] : undefined,
      operatorTranscriptionVersion: quick ? undefined : pickOperatorTranscriptionVersion(obj['operatorTranscription']),
      // 操作員が転記を渡し済みなら、客の側は「確認して署名する」顔（WAIT の待ち顔ではない）
      idExitRoute: quick ? undefined : obj['idExitRoute'] === 'CUSTOMER_INPUT' ? 'CUSTOMER_INPUT'
        : obj['idExitRoute'] === 'OPERATOR_INPUT'
          ? (pickOperatorTranscriptionVersion(obj['operatorTranscription']) ? 'CUSTOMER_INPUT' : 'OPERATOR_INPUT')
        : undefined,
      // 便5。⚠️ 知らない値は個人へ倒す —— 値が化けた便で法人の頁が出ると、
      //    個人客の目の前に「会社名」の欄が並ぶ
      partyKind: obj['partyKind'] === 'CORPORATE' ? 'CORPORATE' : undefined,
      // 便5。⚠️ 既定は常連（true 以外は全部 true へ倒さない ―― 明示的に false のときだけ初回）
      returning: !quick && obj['returning'] === false ? false : undefined,
      company: pickCompany(obj['company']),
      contact: quick ? undefined : pickContact(obj['contact']),
      driverDirectSign: quick ? undefined : pickDriverDirectSign(obj['driverDirectSign']),
      identityCheck: obj['identityCheck'] === 'NAME_SIGN' ? 'NAME_SIGN' : obj['identityCheck'] === 'FULL' ? 'FULL' : undefined,
      contactWaiver: quick ? undefined : pickContactWaiver(obj['contactWaiver']),
    };
  } catch {
    return {};
  }
}


/** 計量中の品目数。1〜99 の整数だけ（0・壊れた値は「数を出さない」へ倒す） */
export function pickWeighingItems(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 99 ? raw : undefined;
}

/** 後端が控えた明細の状態を白名単で拾う。壊れていれば undefined（画面を落とさない） */
function pickDetailsSync(raw: unknown): CounterDisplay['details'] {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const str = (k: string) => typeof o[k] === 'string' && o[k] !== '' ? o[k] as string : undefined;
  const num = (k: string) => typeof o[k] === 'number' && Number.isFinite(o[k]) ? o[k] as number : undefined;
  return { rev: str('rev'), total: num('total'), confirmedRev: str('confirmedRev'), confirmedTotal: num('confirmedTotal'),
    withdrawnRev: str('withdrawnRev') };
}

/** 快速署名の復元/署名payloadにも、個人資料を含む生JSONを残さない。 */
export function sanitizeQuickCounterDisplayJson(displayJson?: string | null): string {
  const display = parseCounterDisplay(displayJson, 'CORPORATE_QUICK');
  let raw: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(displayJson ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed as Record<string, unknown>;
  } catch { /* 壊れた表示は空のまま。 */ }
  const { plate } = display;
  return JSON.stringify({ plateNo: display.plateNo, plateRegion: display.plateRegion,
    plateClass: display.plateClass, plateKana: display.plateKana, company: display.company ? { name: display.company.name } : undefined,
    items: display.items, total: display.total, remarks: display.remarks, slips: display.slips,
    stampDuty: display.stampDuty, actualPayment: display.actualPayment,
    offSlipTotal: display.offSlipTotal, offSlipDetail: display.offSlipDetail, offSlipPay: display.offSlipPay,
    offSlipCollectNet: display.offSlipCollectNet, offSlipInCash: display.offSlipInCash, receptionMode: 'CORPORATE_QUICK', partyKind: 'CORPORATE',
    ...(plate ? { plateSync: { rev: plate.rev, who: plate.who } } : {}),
    ...(typeof raw.detailsRev === 'string' ? { detailsRev: raw.detailsRev } : {}),
    ...(typeof raw.detailsTotalYen === 'number' && Number.isFinite(raw.detailsTotalYen)
      ? { detailsTotalYen: raw.detailsTotalYen } : {}),
    // 会社名の確認（10-19 草稿 v2）: サーバが書く門の状態。落とすと快速だけ「確認済み／係員待ち」が OCR に届かない
    ...quickCompanyCheck(raw.companyCheck),
  });
}

function quickCompanyCheck(raw: unknown): { companyCheck?: { state: string; companyId?: number; staffFixed?: true } } {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const o = raw as Record<string, unknown>;
  if (o.state !== 'CONFIRMED' && o.state !== 'DISPUTED' && o.state !== 'PENDING') return {};
  return { companyCheck: { state: o.state,
    ...(typeof o.companyId === 'number' && Number.isSafeInteger(o.companyId) ? { companyId: o.companyId } : {}),
    ...(o.staffFixed === true ? { staffFixed: true as const } : {}) } };
}


/** 証件の中身を白名単で拾う。壊れていれば undefined（画面を落とさない）。 */
function pickIdDocument(raw: unknown): CounterIdDocument | undefined {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const str = (k: string): string | undefined => {
    const v = o[k];
    if (typeof v !== 'string') return undefined;
    const t = v.trim();
    return t ? t : undefined;
  };
  const doc: CounterIdDocument = {
    name: str('name'), kana: str('kana'), address: str('address'),
    birthDate: str('birthDate'), expiresOn: str('expiresOn'), docType: str('docType'),
  };
  return Object.values(doc).some((v) => v !== undefined) ? doc : undefined;
}

/**
 * 明細を白名単で拾う。
 *
 * <p>⚠️ <b>品名が無い行は捨てる</b> —— 空行が「¥0 の何か」として客の画面に並ぶと、
 * 客は「これは何ですか」と聞き、操作員は答えられない。</p>
 */
function pickItems(raw: unknown): CounterLineItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const str = (o: Record<string, unknown>, k: string): string | undefined => {
    const v = o[k];
    if (typeof v !== 'string') return undefined;
    const t = v.trim();
    return t ? t : undefined;
  };
  const items = raw
    .filter((r): r is Record<string, unknown> => r != null && typeof r === 'object' && !Array.isArray(r))
    .map((o) => ({
      productName: str(o, 'productName') ?? '',
      ...(str(o, 'nameEn') ? { nameEn: str(o, 'nameEn') } : {}),
      ...(str(o, 'nameZh') ? { nameZh: str(o, 'nameZh') } : {}),
      ...(str(o, 'nameVi') ? { nameVi: str(o, 'nameVi') } : {}),
      grossWeight: str(o, 'grossWeight'),
      emptyWeight: str(o, 'emptyWeight'),
      dustDeduction: str(o, 'dustDeduction'),
      weightDeduction: str(o, 'weightDeduction'),
      netWeight: str(o, 'netWeight'),
      unitPrice: str(o, 'unitPrice'),
      amount: str(o, 'amount'),
      ...(o.priceTaxMode === 'INCL' || o.priceTaxMode === 'EXCL' ? { priceTaxMode: o.priceTaxMode as 'INCL' | 'EXCL' } : {}),
    }))
    .filter((i) => i.productName !== '');
  return items.length ? items : undefined;
}

/**
 * どの面を出すか。
 *
 * <p>順序に意味がある: <b>資格 → 通信 → 仕事</b>。
 * 資格が無い端末に「オフライン」と出すと、原因（未登録）が判らないまま
 * 電波を疑わせることになる。</p>
 */
export function resolveCounterFace(input: {
  hasCredential: boolean;
  online: boolean;
  session: ClaimedCounterSession | null;
  justFinished: boolean;
  /** 係員が取り消した直後（裁定 4-3）。3 秒だけ名乗ってから待機へ戻る */
  justCancelled?: boolean;
}): CounterFace {
  if (!input.hasCredential) return 'unregistered';
  // ⚠️ 取消は done より先に見る。同時に立つことは無いが、順序を決めておかないと
  //    「送信し終えた」と「取り消された」が入れ替わって客に見える余地が残る。
  if (input.justCancelled) return 'cancelled';
  if (input.justFinished) return 'done';
  // ⚠️ offline より先に見る理由 —— 取消を知った時点では繋がっていた。
  //    その後に切れても、客には「取り消された」と伝え切るほうが親切。
  if (!input.online) return 'offline';
  return input.session ? 'serving' : 'idle';
}

/**
 * 客が席を離れたときの扱い（裁定 62-1）。
 *
 * <p>🔴 <b>3 分で消さない・10 分まで捨てない。</b> 客は車のナンバーを見に出るだけで、
 * 戻ってくる。消すと入力をやり直させることになる。3 分で<b>覆い</b>、
 * 後の客に前の客の字を見せない。10 分でようやく捨てる。</p>
 *
 * <p>⚠️ 「まだ入力中ですか？」の弾窓は<b>置かない</b> —— 席に居ない人には押せない
 * （旧 15-3 はこの理由で 62-1 に置き換わった）。</p>
 */
export const COUNTER_VEIL_AFTER_MS = 3 * 60_000;
export const COUNTER_DISCARD_AFTER_MS = 10 * 60_000;

export type CounterIdleState = 'active' | 'veiled' | 'discarded';

export function resolveIdleState(idleMs: number): CounterIdleState {
  if (idleMs >= COUNTER_DISCARD_AFTER_MS) return 'discarded';
  if (idleMs >= COUNTER_VEIL_AFTER_MS) return 'veiled';
  return 'active';
}

/**
 * 誰も居ない机の上で、説明の短片を流し始めるまで（大王の裁定 2026-09-20）。
 *
 * <p>🔴 <b>{@link COUNTER_VEIL_AFTER_MS} の無操作とは別物。</b> あちらは<b>接客中</b>に
 * 客が席を外した時間を測り、前の客の字を隠すためのもの。こちらは<b>誰も接客していない</b>
 * 時間を測り、空いた画面を宣伝に使うためのもの。混ぜて 1 本の計測にすると、
 * 接客中に動画が出るか、待機中に覆いが出るかのどちらかが必ず起きる。</p>
 *
 * <p>30 秒なのは「前の客がまだ机の前に居るうちに広告が始まらない」ため。
 * 0 秒（即座）は接客を終えた直後の画面に広告を出すことになり、2 分では客が入って来る
 * あいだ一度も出ない。</p>
 */
export const COUNTER_IDLE_VIDEO_AFTER_MS = 30_000;

/**
 * 待機の面で短片を流してよいか。
 *
 * <p>⚠️ <b>{@code face === 'idle'} 以外では絶対に true を返さない。</b> 接客・完了・取消・
 * オフライン・未登録のどの面でも、画面は業務のために在る。ここが緩むと、客が署名している
 * 最中に宣伝が被さる。</p>
 */
export function shouldPlayIdleVideo(face: CounterFace, idleMs: number): boolean {
  return face === 'idle' && idleMs >= COUNTER_IDLE_VIDEO_AFTER_MS;
}

/**
 * iPad の「ご確認」頁に出すご住所。<b>客がいま選んだ値 → 証件で一意に当たった老客の主档 → 今回の証件</b>の順
 * （大王 2026-09-26 問答卡「带出上次的住址，客人可改（09-18 说法）」）。
 *
 * <p>🔴 主档の住所は<b>後端の一意照合の結果</b>（{@code /counter-agent/session} の {@code idDocument.returning.address}）
 * だけから来る。PC が手で選んだ客・証件を出せない客（Q-20「住址不显示」）には来ない —— PC の displayJson は住所を運ばない。
 * 控えが証件より先なのは裁定 11（2026-09-15）「客人改过就以改过的为主」: 控えはその客が以前に確かめた／直した物だから。
 * 生年月日は出さない（{@link shownContactBirthDate}）。</p>
 */
export function shownCustomerAddress(
  // ⚠️ null も受ける: 画面側の「客が直した値」は null 初期値で持っている
  edited: string | null | undefined,
  fromUniqueMatch: string | null | undefined,
  fromIdDocument: string | null | undefined,
): string {
  return pickFirstFilled(edited, fromUniqueMatch, fromIdDocument);
}

/**
 * 法人の担当者の生年月日（iPad の担当者の頁）。<b>その場の入力 → 今回の証件</b>の順。
 * 主档（担当者の控え）の値は使わない —— 理由は {@link shownCustomerAddress} と同じ。
 */
export function shownContactBirthDate(
  edited: string | null | undefined,
  fromIdDocument: string | null | undefined,
): string {
  return pickFirstFilled(edited, fromIdDocument);
}

/** 空白だけの値は「無い」として扱い、最初に中身のある値を返す（空欄が勝ってしまう形を塞ぐ） */
function pickFirstFilled(...values: (string | null | undefined)[]): string {
  for (const v of values) {
    const t = (v ?? '').trim();
    if (t) return t;
  }
  return '';
}

/**
 * ナンバープレートの「面」の見せ方 — 判断を JSX から出しておく。
 *
 * きっかけ（大王 2026-08-15）: 取引履歴の詳細で「分類番号（100/200/300）の機能が無い」と言われた。
 * 実際には在る。地名も分類番号も押せば入力できる。ただし**空の枠が灰色の「—」1 文字**で、
 * 鉛筆アイコンは `opacity-0 group-hover:opacity-100` — 触ってみるまで存在が分からない。
 * 一方かなだけは枠と▾を持つ独立した部品だったので、そこだけが「押せる物」に見えていた。
 *
 * 本番ミラー実測: 顧客 9,014 人中 分類番号あり 79 人(0.9%) / かなあり 80 人。
 * **枠のあるかなも、枠の無い分類番号も、入力された数はほぼ同じ**。
 * つまり見た目を直しても入力が増えるとは限らない — 直すのは「在るのに見えない」ことだけ。
 */

export type PlateSlot = 'region' | 'plateClass' | 'plateKana' | 'plateNo';

/**
 * 空欄に出す例示。「—」は情報が無いという意味にしかならないので、
 * **その枠に何が入るのか**を名乗らせる（分類番号なら 100、かななら あ）。
 */
export const PLATE_SLOT_GHOST: Record<PlateSlot, string> = {
  region: '地名',
  plateClass: '100',
  plateKana: 'あ',
  plateNo: '・・-・・',
};

/**
 * 空白だけの値は「無い」と同じ扱い。VBA 由来のデータには全角空白が入ることがあるが、
 * JS の `\s` は U+3000（全角空白）も含むのでこれ一つで足りる。
 */
export function isPlateSlotFilled(value?: string | null): boolean {
  return !!value && value.replace(/\s/g, '') !== '';
}

/**
 * 点線のゴースト枠を出すか。
 * **編集できない場所では出さない** — 押せないのに「入りますよ」と誘うことになるため
 * （出納帳の詳細は読むだけの PlateCard で、そこは従来どおり「—」のまま）。
 */
export function shouldShowPlateGhost(editable: boolean, value?: string | null): boolean {
  return editable && !isPlateSlotFilled(value);
}

/**
 * 地名を保存するときに書く列。
 *
 * `customers` にはナンバーの地名が **2 列**ある（`region` と `plate_region`）。
 * 実測すると中身は同じ物で、どちらも「相模」「湘南」「横浜」…しか入っていない。
 * ところが **読みは 5 画面すべてが `plateRegion` 優先**、**書きは `region` だけ**だったので、
 * `plate_region` を持つ顧客（本番ミラーで 77 人）は直しても画面が変わらなかった。
 * 「保存しました」と言いながら表示は古いまま、という一番たちの悪い形。
 *
 * 片方だけ書くのはどちらを選んでも壊れる —
 * `region` だけなら表示が変わらず、`plate_region` だけなら顧客管理の地域絞り込み
 * （`CustomerService.advancedWrapper` が `region` で eq）から外れて探せなくなる。
 * 同じ物なのだから **両方に同じ値を入れて、二度と割れないようにする**。
 *
 * これは新しい流儀ではない。書き込み口の地図（2026-08-15 時点）:
 *
 * | 書き込み口 | region | plate_region |
 * |---|---|---|
 * | `CustomerSearchDropdown.savePlate`（伝票入力の顧客検索） | ✅ | ✅ ← 既にこの形 |
 * | `CustomerManagement.saveInlinePlate` | ✅ | ← ここを揃えた |
 * | `TransactionHistory` のナンバー編集 | ✅ | ← ここを揃えた |
 * | `SlipForm` の事前入力マージ（`SlipForm.tsx` 内） | — | ✅ **未対応** |
 *
 * `SlipForm` の 1 件だけ残してある。あそこは `!c.plateRegion` のときだけ動くので、
 * 両方書きにすると**既存の `region` を上書きして消す**ことになり、
 * 顧客管理の地域絞り込みの結果が黙って変わる。1 行だが影響はデータ側なので、
 * 見た目の修正と一緒に混ぜず単独で判断すべき。
 *
 * ⚠️ `plate_region` は `uk_customer_plate_full`
 * （COALESCE(plate_region,''), plate_class, plate_kana, plate_no, name — plate_no が空でない行）
 * に入っている。つまり地名を書くと理論上は一意制約に当たり得る。
 * 本番ミラー実測では **当たり得る組（名前・車号・分類・かなが同じで地名だけ違う顧客）は 0 組**。
 * また `CustomerSearchDropdown` は以前から plate_region を書いているので、
 * この露出自体は新しく持ち込んだものではない。
 */
/**
 * 顧客レコードから「ナンバーの地名」を読む。表示している 5 画面すべてがこの順
 * （plate_region 優先）で、ここだけが正しい読み方。
 *
 * **書き戻す画面は必ずこれで種を作ること。** region 列だけを見て種を作り、
 * 保存で 2 列とも書くと、plate_region に入っていた地名が空文字で消える。
 * 実際に一度作り込んだ（2026-08-15、査読で発見）:
 * 顧客管理のインライン車牌編集が `c.region` だけで種を作っていたため、
 * 伝票入力から地名付きで登録された顧客（`region:''` + `plate_region:'相模'` を
 * SlipForm が明示送信する。本番ミラーで 21 人）のかなを直しただけで、
 * 地名が全画面から消える経路ができていた。画面には手掛かりが一切出ない。
 */
export function readPlateRegion(
  c?: { region?: string | null; plateRegion?: string | null } | null
): string {
  if (!c) return '';
  return c.plateRegion || c.region || '';
}

/**
 * 🔴 車号で探して当たった行は、探した車号だけを見せる（大王 2026-11-04「查谁你就出谁」「那些车都不用被查出来」）。
 * 詳細はその車のもの（伝票から）だけ。档案の詳細は別の車なので流用しない。表示専用 —— 選ぶ・直すは元の客を渡す。
 */
export function plateAsSearched<T extends {
  plateNo?: string | null;
  slipPlateNo?: string | null;
  slipPlateRegion?: string | null;
  slipPlateClass?: string | null;
  slipPlateKana?: string | null;
}>(c: T): T {
  const searched = c.slipPlateNo?.trim();
  if (!searched || searched === (c.plateNo ?? '').trim()) return c;
  return {
    ...c,
    plateNo: searched,
    region: '',
    plateRegion: c.slipPlateRegion ?? '',
    plateClass: c.slipPlateClass ?? '',
    plateKana: c.slipPlateKana ?? '',
  };
}

export function plateRegionUpdate(value: string): { region: string; plateRegion: string } {
  const v = value.trim();
  return { region: v, plateRegion: v };
}

/**
 * 空欄のゴースト枠の見た目。PlateCard と KanaPicker が同じ物を使う
 * （かなだけ枠付き・他は「—」という食い違いが、そもそもの原因だった）。
 * 色はナンバーの脇役の灰（款 2「精致简洁」・大王 2026-10-25 で緑をやめた）。**空欄は警告ではない**ので、
 * 配色憲法の意味づけを守り琥珀・赤は使わない。
 *
 * 色は目分量ではなく、プレート面（明 #fff / 暗 #1c1c1e）に対するコントラストで決めてある:
 *   文字  明 #6e6e73 → 5.07:1 ／ 暗 #a1a1a6 → 6.61:1   （文字の目安 4.5:1）
 *   点線枠 明 #8e8e93 → 3.26:1 ／ 暗 #8e8e93 → 5.22:1   （非文字の目安 3:1）
 * （緑の頃、最初は明色が 3.40:1 / 2.04:1 で、**空欄が「何も無い枠」に見える**ところだった。）
 *
 * `h-[26px]` は地名枠と分類番号枠の高さを揃えるため（26px と 30px で上下 2px ずれていた）。
 */
export const PLATE_GHOST_BOX =
  'h-[26px] border border-dashed rounded-[5px] ' +
  'border-[#8e8e93] dark:border-[#8e8e93] ' +
  'bg-black/[0.02] dark:bg-white/[0.04]';
export const PLATE_GHOST_TEXT =
  'text-[#6e6e73] dark:text-[#a1a1a6]';

/**
 * ナンバー 1 枠ぶんの部分更新 patch。**画面と DB の両方にこれを使う。**
 *
 * 空文字は「消す」という意思表示なので、そのまま載せる。
 * `value || undefined` にすると `JSON.stringify` が鍵ごと落とし、後端には `{}` が届く。
 * それでも 200 が返るので画面は消えたまま「保存しました」と言い、
 * 開き直すと値が戻ってくる — **やっていないことを報告する**形になる
 * （実測 2026-08-15: かなの「✕ クリア」と分類番号の全消しがどちらもこれだった）。
 * 後端 `CustomerService.update` は `!= null` 判定なので、空文字はクリアとして通る。
 *
 * 地名だけは 2 列（[[plateRegionUpdate]] 参照）なので分岐する。
 */
export function platePatch(field: PlateSlot, value: string): Record<string, string> {
  if (field === 'region') return plateRegionUpdate(value);
  return { [field]: value };
}

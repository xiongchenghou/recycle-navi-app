/**
 * 重量の画面鍵盤。2 つの姿がある:
 * - 浮き（今まで・D 草稿 (1)・一格一事 BcR4GFore3xSWM3UQuymtp v3）: 品名の列の上に浮かぶ（表は縮めない・大王 10-23）。box は列の実寸。
 *   鍵は C 版: 7 8 9 ⌫ / 4 5 6 . / 1 2 3 .5（縦 2 段）/ 0（横 3 列）。鍵盤の外を押すと取消（FieldPage が戻す）。
 * - 全画面の電卓（手套版 PR4・D 草稿 KhBhxsTwDTxJV5ApcJZmxm・大王 11-08 卡答＋11-10 Q1〜Q4）: full を渡した時だけ。
 *   画面いっぱい＝「鍵盤の外」が無いので取消の釦を持つ。鍵は電卓の並び（fullPadKeys）・「.5」は無い・総重量だけ「＋」で足す（書くのは合計）。
 *   底に「決定」「決定→次の品目」「決定して送信」。送信は sendEnabled が false なら灰で、釦の中に「車番を入れると送れます」（裁定 249）。
 *   鍵盤が表を覆うので、子行の皮重の格を隠して押せなくなる事が無い（PR2 の残り）。送信釦も覆うので「送信を押して打った字が消える」も起きない。
 * 「決定」で書いて閉じる（次の欄へは飛ばない）。押した欄は fieldWeightPad の規則で変わる。
 * dust があればダスト欄: 上に「％」「kg」の切替。kg で基礎重量が無い時は数字を押せない（blocked・決定は押せる＝変えない）。
 * 紙のメモ版（大王 11-12 問答卡・D 稿 N5AezGf8kMWAM3mH4T1BP3）: 全画面の頭の下に札「総重量｜引く」。皮重・ダスト・重量引は行から外し、引くの札の中の 3 択で打つ
 *   （259 ⑤ の「行の ▸ 引く」を覆す）。札・3 択・％／kg の切替は値の欄の大きさと位置を変えない（111）—— 3 択と切替は値の欄の左に重ねる。
 * 🔴 全画面でも根の class に fm-wpad を残す: FieldPage の「外を押したら取消」は .fm-wpad の内側かどうかで見ている（FieldPage は 2.3 の持ち物で触らない）。
 */
import type { ScaleSource } from '../api/scale';
import { fieldTakeFontPx } from '../utils/scaleTake';
import { type FieldCopy, type FieldLang } from './fieldCopy';
import { fullPadKeys, padProcessText, padTotal, type DustMode, type WeightField } from './fieldWeightPad';
import { FIELD_WEIGHT_PAD_COPY } from './fieldWeightPadCopy';
import './fieldWeightPad.css';

/** 秤の「↓」1 枡（fieldTakeSlotView が作る）。ready と moving（大秤の揺れ＝押すと予約）が押せる・wait は予約中・taken は薄く・manual は「手で入力」 */
export type FieldTakeSlot = { source: ScaleSource; state: 'ready' | 'moving' | 'wait' | 'taken' | 'manual'; text: string; note: string | null };

/** 引くの 3 択の 1 つ（皮重・ダスト・重量引）。enabled＝打てる（ゴミの行はダスト・重量引が無い）・changed＝内場が変えた（黄）・glyph＝⚖／複 */
export type FieldDedChip = { field: 'tare' | 'dustRate' | 'deduction'; label: string; enabled: boolean; changed: boolean; glyph: string | null };
/** 全画面の頭の下の札「総重量｜引く」。札の小字は今の値（総重量 kg／引いた合計）。押すと onPick（その欄へ移る・取消で全部戻る） */
export type FieldPadTabs = { gross: string; ded: string | null; chips: FieldDedChip[]; grossChanged: boolean; onPick: (field: WeightField) => void };

/** 鍵盤の頭の 1 行目: 「9997 ・ 1 行目 雑線」（車番が無ければ今までどおり） */
export function padHeading(vehicle: string, title: string): string {
  return vehicle ? `${vehicle} ・ ${title}` : title;
}

export function FieldWeightPad({
  title, value, unit, dust, blocked, copy, onKey, onDone, box = null, sub = '', takes = [], onTake, copyUp = null, office = null, gone = null,
  full = null, plus = false, onDecideNext, onDecideSend, sendEnabled = false, lang = 'ja', field = 'gross', tabs = null, vehicle = '',
}: {
  title: string;
  /** 頭の行の先に出すこの車の車番（vehicleLabel の答え）。頭は 1 行の省略なので長くなっても高さは変わらない（裁定 278〔仮番〕・D v2 場面 11・111） */
  vehicle?: string;
  value: string; unit: string; dust: { mode: DustMode; onMode: (m: DustMode) => void } | null; blocked: boolean;
  copy: FieldCopy; onKey: (k: string) => void; onDone: () => void; box?: { left: number; width: number } | null; sub?: string;
  /** 「決定」の左に並べる秤の「↓」（鍵盤を開いた時に数が決まり、開いている間は増減しない・裁定 111）。空なら今までどおり */
  takes?: FieldTakeSlot[]; onTake?: (source: ScaleSource) => void;
  /** 「上の皮重と同じ」。開いた時に決まり、開いている間は出入りしない（裁定 111） */
  copyUp?: { label: string; onPress: () => void } | null;
  /** 開いている格を内場が変えた（「内場が ○○ に変更」）。値の欄の左に重ねる —— 何も動かさない（裁定 111・2.0 11-09 ②） */
  office?: string | null;
  /** 打っている行を内場が消した: 「決定」の席を「新しい行に入れる／捨てる」の 2 つに分ける（同じ幅・2.0 11-09 ③）。数字は押せない */
  gone?: { onNewRow: () => void; onDiscard: () => void } | null;
  /** 全画面の電卓にする。取消の釦が onCancel を呼ぶ（FieldPage の cancelPad を渡す）。無ければ今までの浮き鍵盤 */
  full?: { onCancel: () => void } | null;
  /** 「＋」の鍵（総重量だけ: padPlusAllowed(欄)）。全画面の時だけ。false でも枡は空けておく（111） */
  plus?: boolean;
  /** 「決定→次の品目」。渡した時だけ出す。打った字を書いてから次へ進むのは呼ぶ側（closePad と同じ書き方をすること） */
  onDecideNext?: () => void;
  /** 「決定して送信」。渡した時だけ出す。書いてから送るのは呼ぶ側。sendEnabled が false なら押せない（車番が空・裁定 249） */
  onDecideSend?: () => void;
  sendEnabled?: boolean;
  /** 新しい文言（fieldWeightPadCopy）の言語 */
  lang?: FieldLang;
  /** いま打っている欄（札と 3 択の選ばれた方） */
  field?: WeightField;
  /** 札「総重量｜引く」（全画面の時だけ）。無ければ札を出さない */
  tabs?: FieldPadTabs | null;
}) {
  const frozen = blocked || !!gone;
  const takeButtons = takes.map((t) => (
    // 幅 96px 固定・2 段（秤の名前／数）。数は桁を消さず字を縮める（大王 10-24「不截断」）。小秤は表示に入るだけで書くのは「決定」、大秤は格へ直接書いて閉じる（FieldPage の onTake）
    <button
      key={t.source} className={`tk ${t.state}`} disabled={(t.state !== 'ready' && t.state !== 'moving') || !!t.note}
      onClick={() => onTake?.(t.source)} data-testid={`field-take-${t.source}`}
    >
      <small>↓ {t.source === 'small' ? copy.scaleSmall : copy.scaleTruck}</small>
      {t.note ? <span className="nt">{t.note}</span>
        : t.state === 'manual' ? <span className="mn">{copy.scaleManual}</span>
          : t.state === 'wait' ? <span className="nt">{copy.scaleWaitStable}</span>
            : t.state === 'moving' ? <span className="mv">{copy.scaleMoving} <span className="fm-num">{t.text}</span></span>
          : <b className="fm-num" style={{ fontSize: fieldTakeFontPx(t.text) }}>{t.text}</b>}
    </button>
  ));
  const decide = gone
    ? (
      <span className="gn">
        <button className="nw" onClick={gone.onNewRow} data-testid="field-weight-gone-new">{copy.padNewRow}</button>
        <button className="dc" onClick={gone.onDiscard} data-testid="field-weight-gone-discard">{copy.padDiscard}</button>
      </span>
    )
    : <button className="ok" onClick={onDone} data-testid="field-weight-done">{copy.ok}</button>;
  const dustSwitch = dust && (
    <div className="sg" role="group">
      {(['pct', 'kg'] as const).map((m) => (
        <button key={m} className={dust.mode === m ? 'on' : ''} aria-pressed={dust.mode === m} onClick={() => dust.onMode(m)} data-testid={`field-dust-${m}`}>
          {m === 'pct' ? '％' : 'kg'}<small>{m === 'pct' ? copy.kpDustPct : copy.kpDustKg}</small>
        </button>
      ))}
    </div>
  );
  const officeTag = office && <span className="ofc" data-testid="field-weight-pad-office">{office}</span>;
  const copyUpButton = copyUp && <button className="cu" onClick={copyUp.onPress} data-testid="field-copy-up">{copyUp.label}</button>;

  if (full) {
    const pc = FIELD_WEIGHT_PAD_COPY[lang];
    const process = padProcessText(value);
    const onDed = field !== 'gross';
    // 札は押せるか: 打っている行を内場が消した間は動かない（「新しい行／捨てる」を先に選ぶ）
    const tabLocked = !!gone;
    return (
      <div className="fm-wpad fwp" data-testid="field-weight-pad" data-full="1">
        <div className="lb fwp-hd">
          <button className="fwp-x" onClick={full.onCancel} data-testid="field-weight-cancel">{pc.cancel}</button>
          <span className="fwp-tt"><span className="fwp-t1" data-testid="field-weight-pad-title">{padHeading(vehicle, title)}</span>{sub ? <small data-testid="field-weight-pad-sub">{sub}</small> : null}</span>
          {copyUpButton}
          <button className="fwp-cl" onClick={() => onKey('clear')}>{copy.kpClear}</button>
        </div>
        {tabs && (
          <div className="fwp-tabs" role="tablist" data-testid="field-pad-tabs">
            <button role="tab" aria-selected={!onDed} className={`${!onDed ? 'on' : ''}${tabs.grossChanged ? ' chg' : ''}`} disabled={tabLocked} onClick={() => { if (onDed) tabs.onPick('gross'); }} data-testid="field-pad-tab-gross">
              {copy.cols[2]}<small className="fm-num">{tabs.gross}</small>
            </button>
            <button role="tab" aria-selected={onDed} className={`${onDed ? 'on' : ''}${tabs.chips.some((c) => c.changed) ? ' chg' : ''}`} disabled={tabLocked} onClick={() => { if (!onDed) tabs.onPick('tare'); }} data-testid="field-pad-tab-ded">
              {pc.tabDed}<small className="fm-num" data-testid="field-pad-tab-ded-note">{tabs.ded ?? pc.dedNone}</small>
            </button>
          </div>
        )}
        {!tabs && dustSwitch}
        <div className={`dv fwp-dv fm-num${tabs && onDed ? ' ded' : ''}`}>
          {tabs && onDed && (
            // 引くの 3 択（選ばれた方＝濃い実心＋✓）とダストの ％／kg。値の欄の左に重ねる（欄の大きさ・位置は総重量の時と同じ・111）
            <span className="fwp-ch">
              {tabs.chips.map((c) => (
                <button
                  key={c.field} type="button" className={`${field === c.field ? 'on' : ''}${c.changed ? ' chg' : ''}`} aria-pressed={field === c.field}
                  disabled={!c.enabled || tabLocked} onClick={() => tabs.onPick(c.field)} data-testid={`field-pad-ded-${c.field === 'dustRate' ? 'dust' : c.field}`}
                >
                  {field === c.field ? '✓ ' : ''}{c.label}{c.glyph ? <span className="gl">{c.glyph}</span> : null}
                </button>
              ))}
              {dustSwitch}
            </span>
          )}
          {officeTag}
          {/* 理由は値の欄の左上に重ねる（行を取らない・隠すだけ・111） */}
          <span className="fwp-why" data-testid="field-weight-blocked" hidden={!blocked}>{copy.kpNeedGross}</span>
          {/* 足している途中の字の行は常に在る（「＋」を押した瞬間に値が下がらない・111） */}
          <span className="fwp-pr" data-testid="field-weight-pad-process">{process ?? ' '}</span>
          <span className="fwp-v">
            <span className="fwp-sum" hidden={process === null}>{pc.sum}</span>
            <span data-testid="field-weight-pad-value">{(process !== null ? padTotal(value) : value) || ' '}</span>
            <span className="u">{unit}</span>
          </span>
        </div>
        <div className="kk fwp-kk">
          {fullPadKeys(plus).map(({ k, cls }, i) => (k === null
            ? <span key={`gap${i}`} className={`fwp-gap ${cls}`} aria-hidden="true" />
            : (
              <button
                key={k} className={`fm-num ${cls}`.trim()} disabled={frozen} onClick={() => onKey(k)}
                aria-label={k === '⌫' ? 'key backspace' : k === '+' ? 'key plus' : `key ${k}`}
              >{k === '+' ? '＋' : k}</button>
            )))}
        </div>
        <div className="ac fwp-ac">
          {takeButtons}
          {decide}
          {onDecideNext && <button className="nx" disabled={!!gone} onClick={onDecideNext} data-testid="field-weight-decide-next">{pc.decideNext}</button>}
          {onDecideSend && (
            <button className="sd" disabled={!sendEnabled || !!gone} onClick={onDecideSend} data-testid="field-weight-decide-send">
              <span>{pc.decideSend}</span>
              <small data-testid="field-weight-send-note">{sendEnabled ? ' ' : copy.sendNeedsPlate}</small>
            </button>
          )}
        </div>
      </div>
    );
  }

  const keyBtn = (k: string, label: string, cls = '') => (
    <button key={k} className={`fm-num ${cls}`.trim()} disabled={frozen} onClick={() => onKey(k)} aria-label={`key ${label}`}>{k}</button>
  );
  return (
    <div className="fm-wpad" data-testid="field-weight-pad" style={box ? { left: box.left, width: box.width } : undefined}>
      <div className="lb"><span>{padHeading(vehicle, title)}{sub ? <small data-testid="field-weight-pad-sub">{sub}</small> : null}</span>{copyUpButton}<button onClick={() => onKey('clear')}>{copy.kpClear}</button></div>
      {dustSwitch}
      <div className="dv fm-num">{officeTag}<span data-testid="field-weight-pad-value">{value || ' '}</span><span className="u">{unit}</span></div>
      <div className="kk">
        {['7', '8', '9'].map((k) => keyBtn(k, k))}
        <button className="bs" disabled={frozen} onClick={() => onKey('⌫')} aria-label="key backspace">⌫</button>
        {['4', '5', '6'].map((k) => keyBtn(k, k))}
        {keyBtn('.', '.', 'dot')}
        {['1', '2', '3'].map((k) => keyBtn(k, k))}
        {keyBtn('.5', '.5', 'half')}
        {keyBtn('0', '0', 'zero')}
        {/* 押せない理由は鍵（押せない＝薄い）の上に浮かせる。行を足して鍵を縮めない（裁定 111・審計 06 #3） */}
        {blocked && <div className="why" data-testid="field-weight-blocked">{copy.kpNeedGross}</div>}
      </div>
      <div className="ac">
        {takeButtons}
        {decide}
      </div>
    </div>
  );
}

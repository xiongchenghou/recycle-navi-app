/**
 * 外場モードの層：車番の数字鍵盤（⓪）・重量の画面鍵盤・車両詳細（②）・品目・履歴（⑦）・備考（低い画面）。
 * 並べるだけ。判断は fieldModel.ts / fieldPlateSheet.ts。
 */
import { useMemo, useState } from 'react';
import { fieldText, type FieldCopy, type FieldLang } from './fieldCopy';
import { categoryLabel, kanaReading, productLabel, regionLabel } from './fieldDataI18n';
import { formatKg, normalizeVehicleNo, vehicleLabel, vehicleNoAutoDecides, vehicleNoValid, type FieldPlateValue } from './fieldModel';
import type { FieldCatalogItem, FieldHistoryEntry } from './fieldPort';
import { FIELD_HISTORY_FILTERS, filterHistory, groupHistoryByDate, historyChipText, historyDateLabel, historyKind, historyNote, type FieldHistoryFilter } from './fieldHistory';
import {
  FIELD_KANA_COLUMNS, FIELD_PLATE_CLASSES, FIELD_REGION_AREAS, FREQUENT_AREA, PLATE_CLASS_DIGITS, PLATE_CLASS_LETTERS,
  initialRegionArea, initialTypedClass, plateClassKeyEnabled, platePreview, plateSkipAction, typePlateClass,
} from './fieldPlateSheet';
import { FieldSheetLang } from './FieldSheetLang';
import { USUAL_GRID, catGrid, categoryOfItem, fmt, listColumns, majorGroups, sortForList, vehicleCounts, type FieldMasterCategory, type FieldUsualView } from './fieldUsualPicker';
import { gloveTileFontPx } from './fieldGlove';
import { remarkClearable, remarkPicked } from './fieldRemark';

/** 車番の鍵盤：画面いっぱい（D 草稿 (3)・大王 10-21「车号放大、不怕多点一次、就怕太挤」） */
export function FieldNumberPad({ value, onChange, onOk, onCancel, onLater, was, copy }: {
  /** onOk は決めた車番を受ける（4 桁目の自動決定では親の value がまだ古いので、ここで渡す） */
  value: string; onChange: (v: string) => void; onOk: (v: string) => void; onCancel: () => void; copy: FieldCopy;
  /** 新しい車だけ：「車番はあとで（先に量る）」＝車番を空で作る（10-26 裁定 140）。無ければ釦を出さない */
  onLater?: () => void;
  /** 車番の ×（大王 11-01 ①）で開いた時の前の車番。「前は N でした」を出す（キャンセルで N のまま） */
  was?: string;
}) {
  // 手袋版 ②（裁定 259〔仮番〕・大王 11-10 Q2）: 4 桁目を打ったその一押しで決定。1〜3 桁と 0 は「決定」を押す
  const press = (k: string) => {
    const nv = k === '⌫' ? value.slice(0, -1) : k === 'clear' ? '' : normalizeVehicleNo(value + k);
    onChange(nv);
    if (vehicleNoAutoDecides(value, nv)) onOk(nv);
  };
  return (
    <div className="fm-mask" data-testid="field-numpad">
      <div className="fm-sheet big">
        <div className="hd"><b>{copy.vehicleNo}</b><FieldSheetLang /></div>
        <div className="fm-vn">
          <div className="big"><b className="fm-num" data-testid="field-numpad-value">{value || ' '}</b><span>{onLater ? copy.lineNew : copy.lineAmend}</span>
            {/* 🔴 必ず .big の中：.fm-vn は 2 列のグリッドで、3 つ目の子にすると鍵盤が 2 行目へ落ち最下段が .ft に隠れる（1200×719 で 0 が押せなかった） */}
            {was && <div className="fm-was" data-testid="field-numpad-was">{fieldText(copy.plateWas, { n: was })}</div>}
          </div>
          <div className="fm-vkeys">
            {/* 電卓式（7 8 9 が上）＝重量の鍵盤と同じ並び（大王 11-08 卡答・外場体検 11-19 ②） */}
            {['7', '8', '9', '4', '5', '6', '1', '2', '3'].map((k) => <button key={k} className="fm-num" onClick={() => press(k)} aria-label={k}>{k}</button>)}
            <button className="s" onClick={() => press('clear')}>{copy.kpClear}</button>
            <button className="fm-num" onClick={() => press('0')} aria-label="0">0</button>
            <button className="s" onClick={() => press('⌫')} aria-label="backspace">⌫</button>
          </div>
        </div>
        <div className="ft">
          <button className="fm-btn" onClick={onCancel}>{copy.cancel}</button>
          {onLater && <button className="fm-btn fm-later" onClick={onLater} data-testid="field-plate-later">{copy.plateLater}</button>}
          <button className="fm-btn p wide" disabled={!vehicleNoValid(value)} onClick={() => onOk(value)}>{copy.keyOk}</button>
        </div>
      </div>
    </div>
  );
}

// 重量の画面鍵盤は FieldWeightPadView.tsx（手套版 PR4 で全画面の電卓を足した）。FieldPage・fieldTruck の import を変えないためここから出し直す
export { FieldWeightPad, type FieldTakeSlot } from './FieldWeightPadView';

type PlateStep = 0 | 1 | 2;

export function FieldPlateSheet({ initial, lang, copy, onCancel, onOk, onFixNo }: {
  initial: FieldPlateValue; lang: FieldLang; copy: FieldCopy;
  onCancel: () => void; onOk: (v: FieldPlateValue) => void;
  /** 手袋版（裁定 259〔仮番〕）: 新しい車で候補が無く車両詳細へ来た時だけ「車番を直す」（4 桁目を押し間違えた近道）。無ければ出さない */
  onFixNo?: () => void;
}) {
  const [v, setV] = useState<FieldPlateValue>(initial);
  const [step, setStep] = useState<PlateStep>(initial.region ? (initial.plateClass ? 2 : 1) : 0);
  const [typed, setTyped] = useState(() => initialTypedClass(initial.plateClass));
  const [area, setArea] = useState(() => initialRegionArea(initial.region));
  const ja = lang === 'ja';
  const next = (nv: FieldPlateValue) => {
    setV(nv);
    if (step < 2) setStep((step + 1) as PlateStep);
  };
  // 3 桁になったら決定を待たずにかなへ（10-26 裁定 134）
  const press = (k: string) => {
    const r = typePlateClass(typed, k);
    if (!r.done) { setTyped(r.typed); return; }
    setTyped('');
    next({ ...v, plateClass: r.typed });
  };
  const regions = FIELD_REGION_AREAS.find((a) => a.area === area)?.regions ?? [];
  const areaLabel = (a: string) => (a === FREQUENT_AREA ? copy.frequent : a);
  return (
    <div className="fm-mask" data-testid="field-plate-sheet">
      <div className="fm-sheet big">
        <div className="hd">
          <b>{copy.plateTitle}</b>
          <span className="preview">{platePreview(lang, v)}</span>
          <FieldSheetLang />
        </div>
        <div className="fm-steps">
          {copy.plateSteps.map((name, i) => {
            const val = [v.region && (ja ? v.region : `${v.region} ${regionLabel(lang, v.region)}`), v.plateClass, v.kana][i];
            return (
              <button key={name} className={i === step ? 'on' : val ? 'done' : ''} onClick={() => { setStep(i as PlateStep); setTyped(initialTypedClass(v.plateClass)); }}>
                {['①', '②', '③'][i]} {name}{val ? `：${val}` : ''}
              </button>
            );
          })}
        </div>
        {step === 0 && (
          <div className="fm-rg" data-testid="field-region">
            <div className="fm-areas">
              {FIELD_REGION_AREAS.map((a) => (
                <button key={a.area} className={a.area === area ? 'sel' : ''} onClick={() => setArea(a.area)}>{areaLabel(a.area)}</button>
              ))}
            </div>
            <div className="fm-rn">
              {regions.map((name) => {
                const sub = regionLabel(lang, name);
                return (
                  <button key={name} className={`${v.region === name ? 'on' : ''}${name.length > 3 ? ' long' : ''}`} onClick={() => next({ ...v, region: name })}>
                    {name}{!ja && sub !== name ? <i>{sub}</i> : null}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {step === 1 && (
          <div className="fm-cl">
            <div className="fm-cg">
              {FIELD_PLATE_CLASSES.map((c) => (
                <button key={c} className={`fm-num${v.plateClass === c && typed === '' ? ' on' : ''}`} onClick={() => { setTyped(''); next({ ...v, plateClass: c }); }}>{c}</button>
              ))}
            </div>
            <div className="fm-op" data-testid="field-class-pad">
              <div className="nt">{copy.classOtherTitle}</div>
              <div className="bx fm-num">{[0, 1, 2].map((i) => <i key={i} className={i === typed.length ? 'cur' : ''}>{typed[i] ?? ''}</i>)}</div>
              <div className="dg">
                {PLATE_CLASS_DIGITS.map((k) => <button key={k} className="fm-num" disabled={!plateClassKeyEnabled(typed, k)} onClick={() => press(k)} aria-label={`class ${k}`}>{k}</button>)}
              </div>
              <div className="nt">{copy.classLettersNote}</div>
              <div className="lt">
                {PLATE_CLASS_LETTERS.map((k) => <button key={k} className="fm-num" disabled={!plateClassKeyEnabled(typed, k)} onClick={() => press(k)} aria-label={`class ${k}`}>{k}</button>)}
              </div>
              <div className="ac">
                <button disabled={typed === ''} onClick={() => setTyped(typed.slice(0, -1))}>{copy.backspace}</button>
                <button className="p" disabled={typed === ''} onClick={() => { setTyped(''); next({ ...v, plateClass: typed }); }}>{copy.ok}</button>
              </div>
            </div>
          </div>
        )}
        {step === 2 && (
          <div className="fm-kana" data-testid="field-kana">
            {FIELD_KANA_COLUMNS.flatMap((col, ci) => col.map((k, ri) => {
              if (!k) return <span key={`${ci}-${ri}`} />;
              const ro = kanaReading(lang, k);
              return (
                <button key={k} className={v.kana === k ? 'on' : ''} onClick={() => setV({ ...v, kana: k })}>
                  {k}{ro ? <i>{ro}</i> : null}
                </button>
              );
            }))}
          </div>
        )}
        <div className="ft">
          {onFixNo && <button className="fm-btn" onClick={onFixNo} data-testid="field-plate-fix-no">{copy.candFix}</button>}
          <button className="fm-btn" style={{ marginRight: 'auto' }} onClick={() => (plateSkipAction(initial, v) === 'save' ? onOk(v) : onCancel())} data-testid="field-plate-skip">{copy.skip}</button>
          {/* クリア（大王 11-01 ②）：三つとも空にして地名から入れ直す。いつも出しておき、空なら押せないだけ（裁定 111） */}
          <button className="fm-btn" disabled={!v.region && !v.plateClass && !v.kana} onClick={() => { setV({ region: '', plateClass: '', kana: '' }); setStep(0); setTyped(initialTypedClass('')); }} data-testid="field-plate-sheet-clear">{copy.clearPlateSheet}</button>
          <button className="fm-btn" onClick={onCancel}>{copy.cancel}</button>
          <button className="fm-btn p" onClick={() => onOk(v)}>{copy.ok}</button>
        </div>
      </div>
    </div>
  );
}

/**
 * 品目を選ぶ（裁定 162〔仮番〕を手袋版 ③ で更新・大王 11-10 Q1「本車優先」・D 稿 KhBhxsTwDTxJV5ApcJZmxm）。検索欄なし。
 * 首頁＝いつもの 12 枡（この車の品目を先に最大 6・「この車」の札、残りは全店で埋める・usualGridView）＋下に「全部の品目（分類から）」。
 * 「全部の品目」で大分類（174 のまま・4×3 など）。大分類を押すと一覧（左に 12 分類の縦の列・右にその分類の品目。この車の品目が先頭で 🚚 N回）。品目を押せば一度で決まり明細へ戻る。
 * 判断は fieldUsualPicker.ts
 */
export function FieldProductSheet({ catalog, categories, lang, copy, currentId, canRemove, rowNo, usual, onPick, onRemove, onRemoveDenied, onCancel, vehicle = '' }: {
  catalog: FieldCatalogItem[]; lang: FieldLang; copy: FieldCopy; currentId: string | null; canRemove: boolean;
  /** 頭に出すこの車の車番（vehicleLabel の答え＝空なら「車番 未入力」）。全画面で明細が隠れても、どの車の品名かを見失わない（裁定 278〔仮番〕・D v2 場面 10） */
  vehicle?: string;
  /** PC の商品管理の分類（並び・色）。null＝読めない（品目の分類名を出てきた順に） */
  categories: readonly FieldMasterCategory[] | null;
  /** 頭の「N 行目」 */
  rowNo: number;
  /** 首頁の 12 枡の見せ方（usualGridView＋stableUsualTiles の答え） */
  usual: FieldUsualView;
  onPick: (p: FieldCatalogItem) => void; onRemove: () => void; onCancel: () => void;
  /** 渡すと「この行を消す」は灰色になり、押すと確認へ進まずこれを呼ぶ（内場の行＝外場では消さない・釦の場所は変えない） */
  onRemoveDenied?: () => void;
}) {
  // 開いた時の並び（と 🚚 N回）を固める —— いつもの答えが後から来ても、押そうとしている場所の品目を入れ替えない（裁定 111）
  const [open, setOpen] = useState<{ key: string; counts: ReadonlyMap<string, number> } | null>(null);
  const cat = open?.key ?? null;
  const [askRemove, setAskRemove] = useState(false);
  // 首頁（いつもの 12 枡）か、「全部の品目」で開いた大分類か
  const [home, setHome] = useState(true);
  const groups = useMemo(() => majorGroups(catalog, categories), [catalog, categories]);
  const grid = catGrid(groups.length);
  const counts = useMemo(() => vehicleCounts(usual), [usual]);
  const currentCat = categoryOfItem(groups, currentId);
  const current = currentId ? catalog.find((p) => p.id === currentId) : undefined;
  const group = cat ? groups.find((g) => g.key === cat) : undefined;
  const listed = useMemo(() => (group && open ? sortForList(group.items, open.counts) : []), [group, open]);
  const openCat = (key: string | null) => setOpen(key === null ? null : { key, counts });
  const name = (p: FieldCatalogItem) => {
    const label = productLabel(lang, p);
    return <>{label}{label !== p.name ? <span className="fm-jp">{p.name}</span> : null}</>;
  };
  return (
    <div className="fm-mask" data-testid="field-product-sheet">
      <div className="fm-sheet big fm-pk">
        <div className="hd">
          {group ? (
            <>
              <button className="fm-btn" onClick={() => openCat(null)} data-testid="field-pick-back">{copy.backToCats}</button>
              <b className="fm-pkcat"><i style={{ background: group.color }} />{categoryLabel(lang, group.key)}</b>
            </>
          ) : home ? <b style={{ whiteSpace: 'nowrap' }} data-testid="field-pick-title">{vehicle ? `${vehicle} ・ ${copy.productTitle}` : copy.productTitle}</b> : (
            <button className="fm-btn" onClick={() => setHome(true)} data-testid="field-pick-home">{copy.usualBackHome}</button>
          )}
          <span className="fm-pkrow" data-testid="field-pick-row">{!home || group ? (vehicle ? `${vehicle} ・ ` : '') : ''}{fmt(copy.pickerRow, { n: rowNo, x: current ? productLabel(lang, current) : copy.pickerNone })}</span>
          {askRemove ? (
            <span className="fm-ask">
              {copy.removeAsk}
              <button className="fm-btn" style={{ background: '#d70015', color: '#fff', borderColor: '#d70015' }} onClick={onRemove}>{copy.removeYes}</button>
              <button className="fm-btn" onClick={() => setAskRemove(false)}>{copy.cancel}</button>
            </span>
          ) : (
            <span className="fm-pkact">
              {canRemove && (onRemoveDenied
                ? <button className="fm-btn office" aria-disabled="true" onClick={onRemoveDenied} data-testid="field-pick-remove">{copy.removeRow}</button>
                : <button className="fm-btn" style={{ color: '#d70015' }} onClick={() => setAskRemove(true)} data-testid="field-pick-remove">{copy.removeRow}</button>)}
              <button className="fm-btn" onClick={onCancel} data-testid="field-pick-close">{copy.backToDetail}</button>
            </span>
          )}
          {/* 右端に固定（「この行を消しますか？」へ替わっても動かない・裁定 111） */}
          <FieldSheetLang />
        </div>
        {group ? (
          <div className="fm-pkb fm-pklist" data-testid="field-pick-list">
            <div className="rail" role="tablist" style={{ gridTemplateRows: `repeat(${Math.max(groups.length, 12)}, minmax(0, 1fr))` }}>
              {groups.map((g) => (
                <button key={g.key} role="tab" aria-selected={g.key === cat} className={g.key === cat ? 'on' : ''} disabled={g.items.length === 0} onClick={() => openCat(g.key)}>
                  <i style={{ background: g.color }} />{categoryLabel(lang, g.key)}
                </button>
              ))}
            </div>
            <div className="items" style={{ gridTemplateColumns: `repeat(${listColumns(listed.length)}, minmax(0, 1fr))` }}>
              {listed.map((p) => {
                const n = open?.counts.get(p.id);
                return (
                  <button key={p.id} className={currentId === p.id ? 'on' : ''} onClick={() => onPick(p)} data-testid="field-pick-item">
                    <span className="in">{name(p)}</span>
                    {currentId === p.id ? <small className="tag cur">{copy.listCurrent}</small> : n ? <small className="tag">{fmt(copy.listTimes, { n })}</small> : null}
                  </button>
                );
              })}
            </div>
          </div>
        ) : home ? (
          // 首頁（手袋版 ③・大王 11-10 Q1「本車優先」）: いつもの 12 枡（4×3）。この車の品目は左上に「この車」。
          // 枡はいつも 12 の場所を取る（読んでいる・読めない・足りない時も空の枡で・111）。下に「全部の品目（分類から）」
          <div className="fm-pkb fm-pkglove">
            <div className={`fm-ugrid ${usual.kind}`} data-testid="field-usual" data-kind={usual.kind}>
              {Array.from({ length: USUAL_GRID }, (_, i) => {
                const t = usual.kind === 'loading' || usual.kind === 'failed' ? undefined : usual.tiles[i];
                if (!t) return <span key={i} className="ph" />;
                return (
                  <button key={t.item.id} className={currentId === t.item.id ? 'on' : ''} onClick={() => onPick(t.item)} data-testid="field-usual-tile">
                    {t.source === 'vehicle' && <small className="car">{copy.usualThisCar}</small>}
                    <span className="in" style={{ fontSize: gloveTileFontPx(productLabel(lang, t.item)) }}>{name(t.item)}</span>
                  </button>
                );
              })}
              {/* 読めない時の一言は枡の上の浮き層。いつも置いておき、出し入れは hidden だけ（111：出入りで他を動かさない） */}
              <div className="why" role="status" hidden={usual.kind !== 'failed'}>{copy.usualFailedGlove}</div>
            </div>
            <button className="fm-btn fm-uall" onClick={() => setHome(false)} data-testid="field-usual-all">{copy.usualAll}</button>
          </div>
        ) : (
          <div className="fm-pkb fm-pkhome">
            <div className="fm-cats" data-testid="field-cats" data-cols={grid.cols} style={{ gridTemplateColumns: `repeat(${grid.cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${grid.rows}, minmax(0, 1fr))` }}>
              {groups.map((g) => (
                <button key={g.key} className={g.key === currentCat ? 'on' : ''} disabled={g.items.length === 0} onClick={() => openCat(g.key)} data-testid="field-cat">
                  <i style={{ background: g.color }} />
                  <b>{categoryLabel(lang, g.key)}</b>
                  <small className="n">{fmt(copy.itemsCount, { n: g.items.length })}</small>
                  <small className="ex">{g.items.slice(0, 3).map((p) => productLabel(lang, p)).join('・')}</small>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * 履歴（D 草稿 v5・大王 10-23 選 B）：⋯ の隣の釦で右に浮かぶ面板（高さ固定・中身だけ巻く）。
 * 今日／7日間・車番で探す（画面の数字鍵・系統の鍵盤は出さない）・状態の札で絞る・7日間は日付ごと。
 * 内場が印刷した時に外場がまだ打っていた来場は「外場で入力中だった内容 ›」で中身を開ける。判断は fieldHistory.ts
 */
export function FieldHistoryPanel({ range, onRange, entries, copy, onClose }: {
  range: 'today' | 'week'; onRange: (r: 'today' | 'week') => void; entries: FieldHistoryEntry[] | null; copy: FieldCopy; onClose: () => void;
}) {
  const [filter, setFilter] = useState<FieldHistoryFilter>('all');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const shown = useMemo(() => filterHistory(entries ?? [], filter, query), [entries, filter, query]);
  const groups = range === 'week' ? groupHistoryByDate(shown) : [{ date: '', entries: shown }];
  return (
    <div className="fm-hpanel" data-no-jump="float" role="dialog" aria-label={copy.history} data-testid="field-history-sheet">
      <div className="hh">
        <b>🕘 {copy.history}</b>
        <div className="seg">
          <button className={range === 'today' ? 'on' : ''} onClick={() => onRange('today')} data-testid="field-history-today">{copy.histToday}</button>
          <button className={range === 'week' ? 'on' : ''} onClick={() => onRange('week')} data-testid="field-history-week">{copy.hist7}</button>
        </div>
        <button className="x" onClick={onClose} aria-label={copy.close}>✕</button>
      </div>
      <div className="hs">
        <span className={`q${query ? '' : ' ph'}`} data-testid="field-history-query">{query || copy.histSearch}</span>
        <div className="keys">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((k) => (
            <button key={k} className="fm-num" onClick={() => setQuery((q) => (q + k).slice(0, 4))} aria-label={k}>{k}</button>
          ))}
          <button onClick={() => setQuery((q) => q.slice(0, -1))} aria-label="backspace" disabled={!query}>⌫</button>
        </div>
      </div>
      <div className="hf">
        {FIELD_HISTORY_FILTERS.map((f, i) => (
          <button key={f} className={`k-${f}${filter === f ? ' on' : ''}`} onClick={() => setFilter(f)} data-testid={`field-history-filter-${f}`}>{copy.histFilters[i]}</button>
        ))}
      </div>
      <div className="hl">
        {entries === null ? <div className="em">…</div> : shown.length === 0 ? <div className="em" data-testid="field-history-empty">{copy.histEmpty}</div> : groups.map((g) => (
          <div key={g.date || 'today'}>
            {range === 'week' && <div className="dt" data-testid="field-history-date">{historyDateLabel(g.date, copy)}</div>}
            {g.entries.map((h) => {
              const kind = historyKind(h);
              const typed = h.typed && h.typed.length > 0 ? h.typed : null;
              return (
                <div key={h.workId} className="hr" data-testid="field-history-row" data-kind={kind}>
                  <div className="r1">
                    <span className={h.vehicleNo === '0' ? 'v fm-nop' : 'v fm-num'}>{vehicleLabel(h.vehicleNo, copy)}</span>
                    <span className="t fm-num">{h.sentAt || '—'}</span>
                    <span className={`fm-chip hk k-${kind}`}>{historyChipText(h, copy)}</span>
                    <span className="n">{historyNote(h, copy)}</span>
                  </div>
                  {typed && (
                    <>
                      <button className="ty" onClick={() => setOpen((o) => (o === h.workId ? null : h.workId))} aria-expanded={open === h.workId} data-testid="field-history-typed">{copy.histTyped}</button>
                      {open === h.workId && (
                        <ul className="tl">{typed.map((t, i) => <li key={i}><span>{t.productName || '—'}</span><span className="fm-num">{formatKg(t.net)} kg</span></li>)}</ul>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

// onCancel があれば「キャンセル」は何も書かずに閉じる（開いている間に内場が直した備考を、開いた時の古い字で上書きしない・手袋版 ⑦）
export function FieldRemarkSheet({ value, remarks, copy, onDone, onCancel }: { value: string; remarks: readonly string[]; copy: FieldCopy; onDone: (v: string) => void; onCancel?: () => void }) {
  const [v, setV] = useState(value);
  return (
    <div className="fm-mask">
      {/* 横置きの DT3 では鍵盤が「決定」を覆う（10-21 実機）→ 鍵盤の確定（Enter）でも決定できるよう form で包む */}
      <form className="fm-sheet fm-remsheet" onSubmit={(e) => { e.preventDefault(); onDone(v); }}>
        <div className="hd"><b>✎ {copy.remark}</b><FieldSheetLang /></div>
        {/* × の席は常に取る（× が出ても字が動かない・裁定 111）。よく使う備考があれば鍵盤を自分からは出さない（明細の半分を隠さない） */}
        <div className="fm-reminp">
          <input className="search" autoFocus={!remarks.length} enterKeyHint="done" placeholder={copy.remarkPlaceholder} value={v} onChange={(e) => setV(e.target.value)} data-testid="field-remark-input" />
          {remarkClearable(v) && <button type="button" className="fm-remx" aria-label={copy.remarkClear} onClick={() => setV('')} data-testid="field-remark-x">×</button>}
        </div>
        {remarks.length > 0 && (
          <>
            <div className="fm-remcap">{copy.remarkCommon}</div>
            <div className="fm-remlist" data-testid="field-remark-common">
              {remarks.map((t) => (
                <button key={t} type="button" className={'fm-btn' + (remarkPicked(v, t) ? ' on' : '')} aria-pressed={remarkPicked(v, t)} onClick={() => setV(t)}>{t}</button>
              ))}
            </div>
          </>
        )}
        <div className="ft">
          <button type="button" className="fm-btn" onClick={() => (onCancel ? onCancel() : onDone(value))}>{copy.cancel}</button>
          <button type="submit" className="fm-btn p">{copy.ok}</button>
        </div>
      </form>
    </div>
  );
}

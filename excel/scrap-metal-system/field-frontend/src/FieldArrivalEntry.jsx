import { useEffect, useState, useSyncExternalStore } from 'react';
import { fieldUpdateStore } from './fieldNewVersion.mjs';
import { fastPress } from './fastPress.mjs';
import { fieldOfflineNewCarCopy } from './FieldHomeCopy.mjs';
import { T4Root, T4Lang, T4Dialog, T4Seg, T4Refresh, T4UpdateBand, t4Text } from './T4Parts.jsx';
import { plateFromDraft } from './fieldPlateDraft.mjs';
import { regionLabel, kanaLabel } from './fieldDataI18n.mjs';
import { allPlateRegions, plateKanaRows, VALID_PLATE_CLASS_LETTERS, appendPlateClass, rankPlateSuggestions, searchRegions, T4_PLATE_CLASSES, PLATE_ENTRY_SUGGESTION_LIMITS } from './FieldArrivalPlateData.mjs';

// 車牌 (v19 #plate). New-arrival mode: the work controller remains the only owner of the plate draft and the create
// command; this screen only draws the draft's panels and calls setPlate / setPlateParts / create.
// Correction mode (補改, `amend`, T4 §3.4): reached from the detail page's 「車番・車牌」 tab or plate chip. The draft is a local
// plate draft (fieldPlateDraft.mjs); the top bar shows the 「車番・車牌｜明細」 switch; 「明細へ戻る」 / 明細 = save and back to
// the detail, 「来場一覧」 = save and back to the list, as in the draft's savePlate. Saving goes through amend.save (amendPlate,
// only when something changed); a refusal keeps the person here with the input and a plain reason.
const productCopy = {
  ja: { opening: '作成中', failed: '作業を開けませんでした。入力は残っています。', backspace: '1文字消す' },
  zh: { opening: '正在建立', failed: '没能建立作业，输入已保留。', backspace: '删除一个字' },
  en: { opening: 'Creating', failed: 'Could not create the work. Your input is kept.', backspace: 'Delete one character' },
  vi: { opening: 'Đang tạo', failed: 'Không tạo được công việc. Dữ liệu nhập vẫn được giữ.', backspace: 'Xóa một ký tự' },
};
// Why a plate correction was refused, said plainly (the input stays on screen).
const amendCopy = {
  ja: { withoutChange: '直さずに戻る', saving: '保存中', FIELD_WORK_HAS_ASSOCIATIONS: '内場で処理中のため、車牌は変更できません。', FIELD_VERSION_CONFLICT: 'この来場は別の端末で更新されていました。最新の内容を読み直しました。もう一度保存してください。',
    FIELD_WORK_NOT_EDITABLE: 'この来場は締められているため、車牌は変更できません。', other: '車牌を保存できませんでした。入力は残っています。もう一度お試しください。' },
  zh: { withoutChange: '不修改，返回', saving: '正在保存', FIELD_WORK_HAS_ASSOCIATIONS: '内场正在处理，车牌不能修改。', FIELD_VERSION_CONFLICT: '这个来场已在别的终端更新，已重新读取最新内容。请再保存一次。',
    FIELD_WORK_NOT_EDITABLE: '这个来场已关闭，车牌不能修改。', other: '没能保存车牌，输入已保留。请再试一次。' },
  en: { withoutChange: 'Back without changing', saving: 'Saving', FIELD_WORK_HAS_ASSOCIATIONS: 'The office is already working on this arrival, so the plate cannot be changed.', FIELD_VERSION_CONFLICT: 'This arrival was updated on another device. It has been reloaded; please save again.',
    FIELD_WORK_NOT_EDITABLE: 'This arrival is closed, so the plate cannot be changed.', other: 'Could not save the plate. Your input is kept. Please try again.' },
  vi: { withoutChange: 'Quay lại, không sửa', saving: 'Đang lưu', FIELD_WORK_HAS_ASSOCIATIONS: 'Văn phòng đang xử lý lượt xe này nên không thể sửa biển số.', FIELD_VERSION_CONFLICT: 'Lượt xe đã được cập nhật trên máy khác và đã tải lại. Vui lòng lưu lại.',
    FIELD_WORK_NOT_EDITABLE: 'Lượt xe này đã đóng nên không thể sửa biển số.', other: 'Không lưu được biển số. Dữ liệu nhập vẫn được giữ. Vui lòng thử lại.' },
};
export const amendReason = (locale, code) => { const c = amendCopy[locale] || amendCopy.ja; return c[code === 'FIELD_STALE_EPOCH' ? 'FIELD_VERSION_CONFLICT' : code] || c.other; };
const run = (controller, method) => { try { Promise.resolve(controller[method]()).catch(() => {}); } catch { /* controller publishes the safe failure state */ } };
const missingParts = { region: '', kind: '', kana: '' };
// The draft's placeholder table (its PLACE).
const SEARCH_PLACEHOLDER = { ja: '地域名で検索…', zh: '按地域名搜索…', en: 'Search region…', vi: 'Tìm khu vực…' };
const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];

// 通信が切れたら（offline）ここでも書かない（大王 2026-10-19「断网了，外场就放弃了」）: 鍵も「来場を作る」「保存」も灰色、打ちかけの車番・車牌は捨てる。
// 補改は保存せずに明細へ戻す（明細が「切れています」を言う）。戻る口だけは押せる（書かない）。送り済みの作成要求は自分の鍵で落ち着く。
// `waiting` (#998 Codex P2): the list has not answered yet (a new shift's list still loading). Nothing is written either, but it is
// not a cut: no 「内場で伝票を」 notice and nothing typed is dropped — telling staff to hand the car to the office here would make the
// office open a slip that this page may still make once the list answers.
export function FieldArrivalEntry({ controller, locale = 'ja', onLocale, onBack, plateSuggestions, amend = null, offline = false, waiting = false }) {
  const state = useSyncExternalStore(listener => controller.subscribe(listener), () => controller.getSnapshot(), () => controller.getSnapshot());
  const T = text => t4Text(locale, text), w = productCopy[locale] || productCopy.ja;
  const [query, setQuery] = useState(''), [showAll, setShowAll] = useState(false), [letters, setLetters] = useState(false), [discarding, setDiscarding] = useState(false);
  const [refusal, setRefusal] = useState(null);
  const parts = state.plateParts || missingParts, number = state.plate || '';
  // A plate typed here lives only in memory until the visit is created or the correction is saved (it is not in the journal): 「更新」 (reload for a newer
  // build) stays grey while anything is typed, so the band's 「入力中の内容はこの端末に残ります」 stays true (A P3).
  const typing = !!(number || parts.region || parts.kind || parts.kana);
  useEffect(() => { fieldUpdateStore.setBlocked('arrival', typing); }, [typing]);
  useEffect(() => () => fieldUpdateStore.setBlocked('arrival', false), []);
  const busy = ['creating', 'loading', 'create-unknown', 'saving'].includes(state.status);
  const locked = busy || offline || waiting;
  const valid = /^[0-9]{1,4}$/.test(number);
  // 地域「よく使う」: the PC's shared list (the qualified shop-wide ranking when supplied), up to the plate entry's 20.
  const regions = rankPlateSuggestions(plateSuggestions, PLATE_ENTRY_SUGGESTION_LIMITS).regions;
  const needle = query.normalize('NFKC').trim();
  // Region names and kana are shown in the screen's language; what is stored and sent stays the Japanese value. A search in
  // another language also finds a region by its shown name (Sagami / 相模).
  const R = value => regionLabel(locale, value), K = value => kanaLabel(locale, value);
  const shownMatch = needle && locale !== 'ja' ? allPlateRegions.filter(value => R(value).normalize('NFKC').toLowerCase().includes(needle.toLowerCase())) : [];
  const list = needle ? [...new Set([...searchRegions(needle), ...shownMatch])] : showAll ? allPlateRegions : regions;
  const now = () => controller.getSnapshot();
  const settled = () => !offline && !waiting && !['creating', 'loading', 'create-unknown', 'saving'].includes(now().status);
  const setPart = (key, value) => { if (settled()) controller.setPlateParts({ ...(now().plateParts || missingParts), [key]: value }); };
  const toggle = (key, value) => setPart(key, (now().plateParts || missingParts)[key] === value ? '' : value);
  // 車番: up to 4 digits; a leading 0 (車以外) is replaced by the next digit, as in the draft.
  const numberKey = key => {
    if (!settled()) return;
    const current = now().plate || '';
    if (key === 'C') controller.setPlate('');
    else if (key === 'B') controller.setPlate(current.slice(0, -1));
    else if (key === 'Z') controller.setPlate('0');
    else if (current.length < 4) controller.setPlate((current === '0' ? '' : current) + key);
  };
  // 分類番号: the 25 fixed numbers first; the two-row keypad below for anything else. The first character is a digit,
  // letters (英字) only for the 2nd / 3rd; a full number returns to digits with every key but ⌫ disabled.
  const kind = parts.kind || '', full = kind.length >= 3, first = kind.length === 0;
  const english = letters && !first && !full;
  const classKey = key => {
    if (!settled()) return;
    const current = now().plateParts?.kind || '';
    if (key === 'B') { const next = current.slice(0, -1); setPart('kind', next); if (!next) setLetters(false); }
    else if (key === 'E') setLetters(true);
    else if (key === 'N') setLetters(false);
    else { const next = appendPlateClass(current, key); setPart('kind', next); if (next.length >= 3) setLetters(false); }
  };
  const pickClass = value => { setLetters(false); toggle('kind', value); };
  const clear = key => { if (key === 'kind') setLetters(false); setPart(key, ''); };
  // 補改: save (only a real change is sent), then go where the person asked. A refusal stays here with the reason.
  const saveThen = async target => {
    if (!amend || busy || offline || waiting) return;
    setRefusal(null); controller.setSaving(true);
    let result;
    try { result = await amend.save(plateFromDraft(now(), amend.number)); } catch { result = { ok: false, code: 'FIELD_SUBMIT_UNAVAILABLE' }; }
    finally { controller.setSaving(false); }
    if (!result?.ok) { setRefusal(result?.code || 'FIELD_SUBMIT_UNAVAILABLE'); return; }
    if (target === 'home') amend.onHome?.(); else amend.onDetail?.();
  };
  const requestBack = () => {
    if (amend) { if (offline) amend.onHome?.(); else saveThen('home'); return; }
    if (busy) return;
    const current = now(), fields = current.plateParts || missingParts;
    if (current.plate || fields.region || fields.kind || fields.kana) setDiscarding(true); else onBack?.();
  };
  const discardAndBack = () => {
    // Only a never-created local draft is cleared. An in-flight / known command cannot be discarded here,
    // so its original request stays recoverable.
    const current = now();
    if (current.workId || ['creating', 'loading', 'create-unknown'].includes(current.status) || current.pending) return;
    controller.setPlate(''); controller.setPlateParts(missingParts);
    setLetters(false); setDiscarding(false); onBack?.();
  };
  useEffect(() => {
    if (!offline) return;
    setQuery(''); setShowAll(false); setLetters(false); setRefusal(null); setDiscarding(false);
    if (amend) { amend.onDetail?.(); return; }
    // Only a never-sent local draft is dropped (as 取り消して戻る); an in-flight create settles by its own key.
    const current = controller.getSnapshot();
    if (current.workId || ['creating', 'loading', 'create-unknown', 'saving'].includes(current.status) || current.pending) return;
    controller.setPlate(''); controller.setPlateParts(missingParts);
  }, [offline]);
  const failed = state.status === 'error' && state.error || refusal;
  const hint = offline ? (fieldOfflineNewCarCopy[locale] || fieldOfflineNewCarCopy.ja) : refusal ? amendReason(locale, refusal) : failed ? w.failed : valid ? (parts.region && parts.kind && parts.kana ? '車番・車牌ともに入力済み' : '3つの欄から、わかる項目をそのまま選べます。空欄があっても保存できます。') : '車番を入れてください（車以外は 0）';
  let band = -1, alt = false;
  const classButtons = T4_PLATE_CLASSES.map(value => {
    const hundred = Math.floor(parseInt(value, 10) / 100);
    if (hundred !== band) { band = hundred; alt = !alt; }
    return <button type="button" key={value} className={`t4-c${alt ? '' : ' t4-alt'}${parts.kind === value ? ' t4-on' : ''}`} data-plate-choice="kind" aria-pressed={parts.kind === value} disabled={locked} {...fastPress(() => pickClass(value))}>{value}</button>;
  });
  const chip = (key, value) => <button type="button" key={value} className={`t4-chip${parts[key] === value ? ' t4-on' : ''}`} data-plate-choice={key} data-value={value} aria-pressed={parts[key] === value} disabled={locked} {...fastPress(() => toggle(key, value))}>{key === 'region' ? R(value) : value}</button>;
  const missing = text => <span className="t4-mis">{T(text)}</span>;
  return <T4Root locale={locale} screen="plate" data-arrival-entry="true" data-arrival-v1="" data-arrival-t4="" aria-label={T('新しい来場')}
    overlays={discarding && <T4Dialog title={T('入力中の来場を取り消しますか？')} body={T('車番・車牌の入力は保存されません。')} data={{ 'data-arrival-discard': '' }}
      cancel={{ label: T('キャンセル'), onClick: () => setDiscarding(false), data: { 'data-arrival-discard-cancel': '' } }} confirm={{ label: T('取り消して戻る'), onClick: discardAndBack, data: { 'data-arrival-discard-confirm': '' } }}/>}>
    <section className="t4-screen t4-on" id="t4-plate" data-plate-mode={amend ? 'amend' : 'new'}>
      <div className="t4-topbar"><button type="button" className="t4-backhome" data-back-home="true" disabled={busy} onClick={requestBack}>{T('‹ 来場一覧')}</button>
        {amend && <T4Seg on="plate" plateOk={amend.plateOk} detailOk={amend.detailOk} T={T} onPlate={() => {}} onDetail={busy ? undefined : () => saveThen('detail')}/>}
        <div className="t4-grow"/><span className="t4-platemode">{amend ? '' : T('新しい来場')}</span><T4Refresh T={T}/><T4Lang locale={locale} onLocale={onLocale}/></div>
      <T4UpdateBand T={T}/>
      <div className="t4-platebody">
        <div className="t4-panel" data-arrival-panel="number"><h3>{T('車番 ')}<span className="t4-req">{T('必須')}</span><button type="button" className="t4-clr" id="t4-noClr" data-arrival-clear="number" disabled={locked} {...fastPress(() => numberKey('C'))}>{T('クリア')}</button></h3>
          <div className="t4-pvw" role="img" aria-label={[R(parts.region), parts.kind, K(parts.kana), number].filter(Boolean).join(' ')}>
            <div className="t4-t" id="t4-pvT">{R(parts.region) || missing('地域 未入力')}{' '}{parts.kind || missing('分類 未入力')}</div>
            <div className="t4-b" id="t4-pvB" data-plate-number={number || undefined}><span className="t4-k">{K(parts.kana) || missing('かな未入力')}</span>{number || <span className="t4-mis" style={{ fontSize: '.5em' }}>{T('車番を入力')}</span>}</div>
          </div>
          <input id="arrival-number" type="hidden" readOnly value={number}/>
          <div className="t4-kp" id="t4-kp">
            {['7', '8', '9', '4', '5', '6', '1', '2', '3'].map(k => <button type="button" key={k} data-number-key={k} disabled={locked} {...fastPress(() => numberKey(k))}>{k}</button>)}
            <button type="button" className="t4-fn" data-number-key="C" disabled={locked} {...fastPress(() => numberKey('C'))}>{T('クリア')}</button>
            <button type="button" data-number-key="0" disabled={locked} {...fastPress(() => numberKey('0'))}>0</button>
            <button type="button" className="t4-fn" data-number-key="B" aria-label={w.backspace} disabled={locked} {...fastPress(() => numberKey('B'))}>⌫</button>
            <button type="button" className="t4-zero0" data-number-key="Z" disabled={locked} {...fastPress(() => numberKey('Z'))}>{T('車以外は 0')}</button>
          </div></div>
        <div className="t4-panel" data-arrival-panel="region"><h3>{T('1. 地域')}<button type="button" className="t4-clr t4-dash" data-clr="region" data-arrival-clear="region" disabled={locked} {...fastPress(() => clear('region'))}>{T('クリア')}</button></h3>
          <input className="t4-search" id="t4-rsearch" type="text" autoComplete="off" disabled={locked} placeholder={SEARCH_PLACEHOLDER[locale] || SEARCH_PLACEHOLDER.ja} aria-label={T('地域')} value={query} onChange={event => setQuery(event.target.value)}/>
          <div className="t4-lbl" id="t4-rlbl">{needle ? T(`「${query}」の候補`) : showAll ? T('すべての地域') : T('よく使う')}</div>
          <div className="t4-chips" id="t4-regions" data-arrival-region-list="">
            {needle && !list.length && <div className="t4-none" role="status">{T(`「${query}」は見つかりません`)}<button type="button" className="t4-chip t4-more" onClick={() => setQuery('')}>{T('検索をやめる')}</button></div>}
            {list.map(value => chip('region', value))}
            {!needle && <button type="button" className="t4-chip t4-more" data-all-regions="" disabled={locked} onClick={() => setShowAll(v => !v)}>{T(showAll ? 'よく使うだけ' : 'すべての地域 ＋')}</button>}
          </div></div>
        <div className="t4-panel" data-arrival-panel="kind"><h3>{T('2. 分類番号')}<span className="t4-h3sub">{T('よく使う番号（小さい順）')}</span><button type="button" className="t4-clr t4-dash" data-clr="cls" data-arrival-clear="kind" disabled={locked} {...fastPress(() => clear('kind'))}>{T('クリア')}</button></h3>
          <div className="t4-cgrid2" id="t4-clsCommon">{classButtons}</div>
          <div className="t4-kin"><div className="t4-kinh"><span className="t4-lbl">{T('一覧にない番号は直接入力')}</span>
            <span className={`t4-kdisp${T4_PLATE_CLASSES.includes(kind) ? ' t4-sel' : ''}`} id="t4-kdisp" aria-label={kind}>{[0, 1, 2].map(i => <i key={i} className={`${kind[i] ? '' : 't4-e'}${!full && i === kind.length ? ' t4-cur' : ''}`.trim() || undefined}>{kind[i] || '·'}</i>)}</span></div>
            <div className={`t4-kpad${english ? ' t4-eng' : ''}`} id="t4-kpad">
              {(english ? [...VALID_PLATE_CLASS_LETTERS] : DIGITS).map(k => <button type="button" key={k} data-class-key={k} disabled={locked || full || (english && first)} {...fastPress(() => classKey(k))}>{k}</button>)}
              <button type="button" className="t4-fn" data-class-key="B" aria-label={w.backspace} disabled={locked || first} {...fastPress(() => classKey('B'))}>⌫</button>
              {english ? <button type="button" className="t4-fn" data-class-key="N" disabled={locked} {...fastPress(() => classKey('N'))}>123</button>
                : <button type="button" className="t4-fn" data-class-key="E" disabled={locked || first || full} {...fastPress(() => classKey('E'))}>{T('英字')}</button>}
            </div></div></div>
        <div className="t4-panel" data-arrival-panel="kana"><h3>{T('3. かな')}<button type="button" className="t4-clr t4-dash" data-clr="kana" data-arrival-clear="kana" disabled={locked} {...fastPress(() => clear('kana'))}>{T('クリア')}</button></h3>
          <div id="t4-kanas">{plateKanaRows.map(row => <div className="t4-krow" key={row.label}><span className="t4-rl">{T(row.label)}</span>{row.chars.map(value => <button type="button" key={value} className={`t4-kana${parts.kana === value ? ' t4-on' : ''}`} data-plate-choice="kana" data-value={value} aria-pressed={parts.kana === value} disabled={locked} {...fastPress(() => toggle('kana', value))}>{K(value)}</button>)}</div>)}</div></div>
      </div>
      <div className="t4-foot"><button type="button" className="t4-left" data-return-arrivals="true" disabled={busy} onClick={requestBack}>{T('← 来場一覧')}</button>
        <div className={`t4-mid${valid && !failed && !offline ? '' : ' t4-warn'}`} id="t4-plateHint" role={failed ? 'alert' : offline ? 'status' : undefined} data-zero-hint="true" data-incomplete={!valid || undefined} data-amend-refused={refusal || undefined} data-arrival-offline={offline || undefined}>{failed || offline ? hint : T(hint)}
          {refusal && amend && <button type="button" className="t4-chip t4-more" data-amend-without-change="" onClick={() => { setRefusal(null); amend.onDetail?.(); }}>{(amendCopy[locale] || amendCopy.ja).withoutChange}</button>}</div>
        {amend
          ? <button type="button" className="t4-go" id="t4-plateGo" data-amend-save="true" disabled={!valid || locked} onClick={() => saveThen('detail')}>{busy ? (amendCopy[locale] || amendCopy.ja).saving : T('明細へ戻る')}<small>{T('車牌を保存して戻る')}</small></button>
          : <button type="button" className="t4-go" id="t4-plateGo" data-arrival-open="true" disabled={!valid || locked} onClick={() => { if (!offline && !waiting) run(controller, 'create'); }}>{busy ? w.opening : T('来場を作る')}<small>{T('来場一覧に車が出ます')}</small></button>}</div>
    </section>
  </T4Root>;
}

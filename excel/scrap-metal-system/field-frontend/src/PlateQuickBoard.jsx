import { useEffect, useRef, useState } from 'react';
import { useLocale, useT } from './Locale.jsx';
import { plateKana, plateRegionGroups, plateRegions } from './plateLists.mjs';
import './PlateQuickBoard.css';

const kanaCells = [...'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもや_ゆ_よらりるれろわ___を'];
const kinds = ['00', '01', '30'].flatMap(tail => ['1', '3', '4', '5', '8'].map(head => head + tail));
const copy = {
  ja: { nation: '全国・検索', other: 'その他の番号', undo: '一つ戻す', search: '地名を検索', all: '全国', none: '一致する地名がありません', use: 'この番号を使う', close: '閉じる', clear: '消す' },
  zh: { nation: '全国地名・搜索', other: '其他分类号', undo: '撤回一步', search: '搜索地名', all: '全国', none: '没有匹配的地名', use: '使用此分类号', close: '关闭', clear: '清空' },
  en: { nation: 'All regions · search', other: 'Other class number', undo: 'Undo one step', search: 'Search region', all: 'All regions', none: 'No matching region', use: 'Use this number', close: 'Close', clear: 'Clear' },
  vi: { nation: 'Tất cả · tìm kiếm', other: 'Số phân loại khác', undo: 'Hoàn tác một bước', search: 'Tìm địa danh', all: 'Tất cả', none: 'Không có địa danh phù hợp', use: 'Dùng số này', close: 'Đóng', clear: 'Xóa' },
};
const normalizeKind = value => value.normalize('NFKC').toUpperCase().replace(/[^0-9ACFHKLMPXY]/g, '').slice(0, 3);

// V15 presentation only. The existing parent still owns the current visit, plate
// draft, candidate check, cancel, save and feature tags. No standalone fixture or
// local-storage business write is introduced here.
export function PlateQuickBoard({ plate, setField, openFeature }) {
  const t = useT(), { locale } = useLocale(), words = copy[locale] || copy.ja;
  const [sheet, setSheet] = useState(''), [query, setQuery] = useState(''), [group, setGroup] = useState(-1);
  const [undo, setUndo] = useState([]), [replaceKind, setReplaceKind] = useState(false);
  const dialog = useRef(null);
  useEffect(() => {
    if (!sheet) return;
    const previous = document.activeElement;
    dialog.current?.querySelector('input')?.focus();
    const dismiss = event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setSheet(''); }
    };
    window.addEventListener('keydown', dismiss, true);
    return () => { window.removeEventListener('keydown', dismiss, true); if (previous?.isConnected) previous.focus(); };
  }, [sheet]);
  const pick = (key, value) => {
    if (plate[key] === value) return;
    setUndo(previous => [...previous, { key, value: plate[key] }].slice(-30));
    setField(key, value);
  };
  const choices = (values, key) => values.map(value => <button type="button" key={value} data-plate-choice={key} aria-pressed={plate[key] === value} onClick={() => {
    pick(key, value); if (sheet) setSheet('');
  }}>{value}</button>);
  const clear = key => <button type="button" className="c-plate-quick-clear" aria-label={`${t(key === 'region' ? '地名' : key === 'kind' ? '分類番号' : 'かな')} ${words.clear}`} onClick={() => pick(key, '')}>{words.clear}</button>;
  const needle = query.normalize('NFKC').trim();
  const regions = needle ? plateRegions.filter(value => value.includes(needle)) : group < 0 ? plateRegions : plateRegionGroups[group].names;
  const keyKind = key => {
    const value = normalizeKind(replaceKind ? key : plate.kind + key);
    pick('kind', value); setReplaceKind(false);
    if (value.length === 3) setSheet('');
  };
  return <div className="c-plate-quick" data-plate-version="15">
    <div className="c-plate-quick-board">
      <section aria-label={t('地名')}><header><h2>{t('地名')}</h2>{clear('region')}</header>
        <div className="c-plate-quick-regions">{choices(plateRegionGroups[0].names, 'region')}</div>
        <button type="button" className="c-plate-quick-more" onClick={() => { setQuery(''); setGroup(-1); setSheet('region'); }}>{words.nation}</button>
      </section>
      <section aria-label={t('分類番号')}><header><h2>{t('分類番号')}</h2>{clear('kind')}</header>
        <div className="c-plate-quick-kinds">{choices(kinds, 'kind')}</div>
        <button type="button" className="c-plate-quick-more" onClick={() => { setReplaceKind(Boolean(plate.kind)); setSheet('kind'); }}>{words.other}</button>
      </section>
      <section aria-label={t('かな')}><header><h2>{t('かな')}</h2>{clear('kana')}</header>
        <div className="c-plate-quick-kana">{kanaCells.map((value, index) => plateKana.includes(value) ? choices([value], 'kana') : <span key={`gap-${index}`} aria-hidden="true"/>)}</div>
      </section>
    </div>
    <div className="c-plate-quick-tools">
      <button type="button" disabled={!undo.length} onClick={() => {
        const previous = undo.at(-1); if (!previous) return;
        setField(previous.key, previous.value); setUndo(values => values.slice(0, -1));
      }}>{words.undo}</button>
      {openFeature&&<button type="button" onClick={openFeature}>{t('車の特徴')}</button>}
    </div>
    {sheet && <div className="c-plate-quick-backdrop" onClick={event => { if (event.target === event.currentTarget) setSheet(''); }}>
      <section ref={dialog} className="c-plate-quick-dialog" role="dialog" aria-modal="true" aria-label={t(sheet === 'region' ? '地名を選ぶ' : '分類番号を入れる')} onKeyDown={event => {
        if (event.key !== 'Tab') return;
        const controls = [...dialog.current.querySelectorAll('button:not(:disabled),input')].filter(node => node.getClientRects().length), first = controls[0], last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }}>
        <header><h2>{t(sheet === 'region' ? '地名を選ぶ' : '分類番号を入れる')}</h2><button type="button" onClick={() => setSheet('')}>{words.close}</button></header>
        {sheet === 'region' ? <>
          <input type="search" aria-label={words.search} value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => {
            if (event.key === 'Enter' && plateRegions.includes(needle)) { event.preventDefault(); pick('region', needle); setSheet(''); }
          }}/>
          <nav aria-label={t('地方')}><button type="button" aria-pressed={group < 0} onClick={() => { setGroup(-1); setQuery(''); }}>{words.all}</button>
            {plateRegionGroups.map((item, index) => <button type="button" key={item.label} aria-pressed={group === index} onClick={() => { setGroup(index); setQuery(''); }}>{t(item.label)}</button>)}
          </nav><div className="c-plate-quick-national">{regions.length ? choices(regions, 'region') : <p role="status">{words.none}</p>}</div>
        </> : <>
          <input aria-label={t('分類番号')} value={plate.kind} maxLength={3} onFocus={event => { event.target.select(); setReplaceKind(Boolean(plate.kind)); }} onChange={event => { pick('kind', normalizeKind(event.target.value)); setReplaceKind(false); }} onKeyDown={event => {
            if (event.key === 'Enter') { event.preventDefault(); setSheet(''); }
          }}/>
          <div className="c-plate-quick-keyboard"><div className="c-plate-quick-digits">
            {[...'789456123'].map(key => <button type="button" key={key} onClick={() => keyKind(key)}>{key}</button>)}
            <button type="button" onClick={() => { pick('kind', ''); setReplaceKind(false); }}>{words.clear}</button>
            <button type="button" onClick={() => keyKind('0')}>0</button>
            <button type="button" aria-label={t('1文字消す')} onClick={() => { pick('kind', plate.kind.slice(0, -1)); setReplaceKind(false); }}>⌫</button>
          </div><div className="c-plate-quick-letters">{[...'ACFHKLMPXY'].map(key => <button type="button" key={key} onClick={() => keyKind(key)}>{key}</button>)}</div></div>
          <button type="button" className="c-plate-quick-use" onClick={() => setSheet('')}>{words.use}</button>
        </>}
      </section>
    </div>}
  </div>;
}

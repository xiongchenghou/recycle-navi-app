import { useT } from './Locale.jsx';
import { LanguageButton } from './ui/LanguageButton.jsx';
import { useState } from 'react';
import { CatalogPicker } from './CatalogPicker.jsx';
import { catalog, unitOf } from './catalog.mjs';
import { NavBar } from './ui/NavBar.jsx';
import { VisitChip } from './ui/VisitChip.jsx';
import { Keypad } from './ui/Keypad.jsx';
import { AlertIcon, CheckIcon, ChevronRight, LockIcon, PersonIcon } from './ui/icons.jsx';

// C-O3 (pick an item) / C-O4 (value + keypad): the office records an item and weight, full screen.
// No menu here; its own 言語 button. The first page is the catalog, the value page can go back to it.
export function OfficeRecordEntry({visit,item,setItem,weight,setWeight,save,close,blocked,actor}) {
  const t = useT();
  const [choosing,setChoosing]=useState(true);
  const [error,setError]=useState('');
  const unit=unitOf(item);
  const valid=item&&Number.isFinite(Number(weight))&&Number(weight)>0;
  const type=next=>{setError('');setWeight(next);};
  return <section className="c-editor c-office-entry" role="dialog" aria-modal="true" aria-label={t('内場で品目・重量を記録')}>
    <NavBar back={{label:'キャンセル',onClick:close,plain:true}} title={choosing?'品目を選ぶ':'重量・数量を入れる'} subtitle="内場で品目・重量を記録"
      right={<><VisitChip visit={visit}/><LanguageButton/></>}/>
    {choosing?<>
      <CatalogPicker visit={visit} select={name=>{setItem(name);setChoosing(false);setError('')}}
        note={<>{t('内場マスタ由来の演示用スナップショット')} · <span className="c-num">{catalog.length}</span> {t('品目')}</>}/>
      <footer className="c-office-entry-foot">
        <p role={blocked?'alert':undefined}>{t(blocked?'正式単の処理中です。更正方法は連携確認待ちです。':'分類から商品を選んでください。')}</p>
        <p>{t('実際のマスタとの自動連携は未接続です。')}</p>
      </footer>
    </>:<div className="c-entry-body">
      <section className="c-entry-main" aria-label={t(item)}>
        <button type="button" className="c-office-entry-item" aria-label={t(`品目 ${item} を変更`)} onClick={()=>setChoosing(true)}>
          <span><small>{t('品目')}</small><span><strong>{t(item)}</strong><span className="c-unit">{t(unit)}</span></span></span>
          <span className="c-office-entry-change">{t('変更')}<ChevronRight size={18}/></span>
        </button>
        <output className="c-entry-value" data-editing="" aria-label={`${t('内場入力値')} ${weight||'0'} ${t(unit)}`}>
          <span className="c-reading-chip" data-tone="action">{t(unit==='kg'?'原始重量':'数量')}</span>
          <span className="c-entry-figure"><span className="c-num" data-empty={weight?undefined:''}>{weight||'0'}</span><span>{t(unit)}</span></span>
        </output>
        <div className="c-office-entry-by"><span>{t('この来場に追加します。入力者：')}</span><span><PersonIcon/>{t(actor)}</span></div>
        {error?<p className="c-inline-error" role="alert"><AlertIcon/>{t(error)}</p>
          :blocked?<p className="c-readonly-note" role="status"><LockIcon/>{t('正式単の処理中です。更正方法は連携確認待ちです。')}</p>
          :<p className="c-office-entry-message">{t('品目と入力値を確認して記録してください。')}</p>}
        <button type="button" className="c-entry-save" disabled={!valid||blocked} onClick={()=>{const result=save();setError(result.error||'')}}><CheckIcon size={24}/><span>{t('この内容を記録')}</span></button>
      </section>
      <Keypad onKey={key=>type(key==='.'&&weight.includes('.')?weight:weight+key)} onClear={()=>type('')} onBackspace={()=>type(weight.slice(0,-1))}/>
    </div>}
  </section>;
}

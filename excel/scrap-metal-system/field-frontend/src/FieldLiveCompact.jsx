import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {freezeOffline} from './fieldOfflineFreeze.mjs';
import {Keypad} from './ui/Keypad.jsx';
import {WeightReadout} from './ui/WeightReadout.jsx';
import {JapanesePlate} from './JapanesePlate.jsx';
import {liveCopy} from './FieldLiveCopy.mjs';
import {T4Detail} from './T4Detail.jsx';
import {readingDisplay,readingTotals} from './fieldReadingSummary.mjs';
import {filterCatalogItems,categoryOf} from './fieldCatalogFilter.mjs';
import {homeLoadAction} from './fieldHomeLoad.mjs';
import {AbandonDialog} from './AbandonDialog.jsx';
import {bumpItemUsage,recentItems} from './fieldItemUsage.mjs';
import './FieldLiveCompact.css';
import './FieldItemPickerLayout.css';

// Reuse the arrivals labels already used by the handoff page.
const arrivalsLabel={ja:'来場一覧',zh:'来场列表',en:'Arrivals',vi:'Danh sách xe'};
const leaveDraftCopy={ja:'未記録の入力を保持しています',zh:'未记录的输入已保留',en:'Unrecorded input kept',vi:'Giữ dữ liệu chưa ghi'};
// Presentation only: preserve the original decimal draft and its precision.
const displayWeight=value=>typeof value==='string'&&value.startsWith('.')?`0${value}`:value;
const weightLimitCopy={
 ja:{limit:'上限超過：99999.9',retry:'⌫ / クリアで修正'},
 zh:{limit:'超过上限 99999.9',retry:'⌫ / 清空后重输'},
 en:{limit:'Over max 99999.9',retry:'⌫ / Clear to edit'},
 vi:{limit:'Vượt mức 99999.9',retry:'⌫ / Xóa để sửa'},
};

// Pure presentation. Parent supplies guarded, identity-bound actions. No
// controllers are allocated, queried or persisted during rendering/effects.
export function FieldLiveNotice({notice,locale='ja',actions={}}){
 const t=liveCopy[locale]||liveCopy.ja;
 const action=notice.action&&actions[notice.action];
 const actionEnabled=action?.enabled===true&&typeof action.run==='function';
 const pending=!['ready','readonly','restoredReadonly','qualification','resumeDraft'].includes(notice.kind);
 const abandon=notice.abandon&&actions[notice.abandon];
 const replay=notice.replay&&actions[notice.replay],replayOn=replay?.enabled===true&&typeof replay.run==='function';
 // Once a resend is offered the text says to resend (and that it cannot be recorded twice), not to check again.
 const body=replayOn&&t[`${notice.kind}Replay`]?<>{t[`${notice.kind}Replay`]} {t.replayNoDuplicate}</>:t[notice.kind];
 if(notice.kind==='ready'||notice.kind==='draftDurable'||notice.kind==='pending'&&notice.activity==='input')return null;
 return <aside className="live-state" data-tone={notice.tone} data-kind={notice.kind} data-flow={['pending','draft','draftDurable'].includes(notice.kind)?'float':'flow'} aria-live="polite">
   <div><p>{body}{notice.reason&&<span> {notice.reason}</span>}</p>
     {pending&&<details><summary>{t.details}</summary><p>{t.noReload}</p>{notice.kind==='readingUnknown'&&<p>{t.localQueue}</p>}</details>}
   </div>
   {replayOn&&<button type="button" data-variant="primary" data-replay={notice.replay} onClick={()=>replay.run(notice.scope)}>{t[notice.replay]}</button>}
   {notice.action&&<button type="button" data-variant={replayOn?'secondary':'primary'} data-query={notice.action} disabled={!actionEnabled} onClick={()=>actionEnabled&&action.run(notice.scope)}>{t[notice.action]}</button>}
   {abandon?.enabled===true&&typeof abandon.run==='function'&&<AbandonDialog copy={t} kind={notice.abandon} onAbandon={()=>abandon.run(notice.scope)}/>}
 </aside>;
}
// The connection mark in the title bar: only the colour changes when something is wrong (staff are told what to do in the bar).
const connectionState=kind=>['qualification','sequenceConflict'].includes(kind)?'down':['createUnknown','readingUnknown','removalUnknown','pending','needsReview','resumeDraft','restricted','viewUnverified','readingUnverified','removalUnverified'].includes(kind)?'check':'ok';
function Header({identity,t,actions,capabilities,notice,page,sent,locale,hideNew=false}){
 return <header className="b-flow-header live-header">
   <div className="b-flow-back"><button type="button" aria-label={page==='detail'&&actions.home?(arrivalsLabel[locale]||arrivalsLabel.ja):t.back} data-back-home={page==='detail'&&actions.home?'true':undefined} onClick={()=>page==='detail'&&actions.home?actions.home():actions.navigate?.('detail')}>‹</button><span>{t.call} <b>{identity.callNumber??'—'}</b><small>{identity.callDate??''}</small></span></div>
   <h1>{t.work}</h1>
   <div className="b-flow-header-right">{sent&&<span className="live-sent" data-sent-badge="true">{t.sentBadge}</span>}<span className="live-conn" data-conn-dot={connectionState(notice?.kind)}><i></i>{connectionState(notice?.kind)==='ok'?t.connOk:connectionState(notice?.kind)==='check'?t.connCheck:t.connDown}</span><button type="button" className="b-flow-vehicle" aria-label={t.plate} onClick={()=>actions.navigate?.('plate')}><small>{t.vehicle}</small><strong>{identity.plate?.number??'—'}</strong>{hideNew&&<em className="b-flow-plate-detail" data-plate-detail="true">{[identity.plate?.region,identity.plate?.class,identity.plate?.kana].filter(Boolean).join(' ')}</em>}</button>
     {page==='detail'&&!hideNew&&<button type="button" className="live-new" disabled={capabilities.newWork!==true} onClick={()=>capabilities.newWork===true&&actions.newWork?.({workId:identity.workId})}>{t.newWork}</button>}</div>
 </header>;
}
function IdentityDetails({row,t}){return <details className="live-origin"><summary>⋯</summary><dl><div><dt>workId / lineId / readingId</dt><dd>{row.scope.workId} / {row.scope.lineId} / {row.scope.readingId}</dd></div><div><dt>productId / masterRevision</dt><dd>{row.productId??'—'} / {row.original?.masterRevision??'—'}</dd></div><div><dt>{t.raw}</dt><dd>{row.raw.weight??t.empty} · {row.raw.deductionWeight??t.empty} · {row.raw.unitCode??t.missingUnit}</dd></div></dl></details>;}
const totalsCopy={ja:{items:'品目',gross:'記録済み重量',deduction:'控除合計',net:'正味合計'},zh:{items:'品目',gross:'已记录重量',deduction:'扣重合计',net:'净重合计'},en:{items:'Items',gross:'Recorded weight',deduction:'Deduction total',net:'Net total'},vi:{items:'Mặt hàng',gross:'Khối lượng đã ghi',deduction:'Tổng khấu trừ',net:'Tổng thực'}};
function TableTotals({rows,locale}){const totals=readingTotals(rows),w=totalsCopy[locale]||totalsCopy.ja;return <p className="live-totals" data-live-totals="table"><span>{totals?totals.items:0} {w.items}</span><span>{w.gross} <strong>{totals?totals.gross:'0.0'}</strong> kg</span></p>;}
function EmptyTotals({locale}){const w=totalsCopy[locale]||totalsCopy.ja;return <p className="live-totals" data-live-totals="empty"><span>{w.net} <strong>0.0</strong> kg</span></p>;}
function Totals({rows,locale}){
 const totals=readingTotals(rows),w=totalsCopy[locale]||totalsCopy.ja;
 if(!totals)return null;
 return <p className="live-totals" data-live-totals="true"><span>{totals.items} {w.items}</span><span>{w.gross} <strong>{totals.gross}</strong> {totals.unit}</span><span>{w.net} <strong>{totals.net}</strong> {totals.unit}</span></p>;
}
function Rows({rows,rowCapabilities={},t,actions,showIds=false}){
 return <ul className="b-detail-cards b-fifth-table live-rows">{rows.map(row=>{
  const cap=rowCapabilities[row.key]||{},d=readingDisplay(row),name=d.name||(!row.productId?t.missingItem:t.nameMissing);
  const editable=!row.recorded&&cap.select===true,select=()=>editable&&actions.selectReading?.(row.scope);
  const unit=d.unit||t.missingUnit;
  return <li key={row.key} className="b-detail-card b-fifth-row live-row" data-line-id={row.scope.lineId} data-reading-id={row.scope.readingId}>
    <span className="b-detail-number">{row.ordinal}</span>
    <button type="button" className={`b-fifth-name${d.missingItem?' b-missing':''}`} disabled={!editable} aria-label={`${t.reading} ${row.ordinal} · ${name}`} onClick={select}>{name}</button>
    {row.needsReview&&<span className="live-review" data-needs-review="true">{t.needsReviewBadge}<button type="button" data-review-ack="true" onClick={()=>actions.acknowledgeReview?.(row.scope)}>{t.reviewAck}</button></span>}
    <div className="b-fifth-reading" data-adjusted={d.deduction?'':undefined}>
      {d.missingWeight
        ?<button type="button" className="b-fifth-gross b-missing" disabled={!editable} aria-label={`${t.weight} · ${t.reading} ${row.ordinal}`} onClick={select}>{t.missingWeight}</button>
        :<button type="button" className="b-fifth-gross" disabled={!editable} aria-label={`${t.weight} · ${t.reading} ${row.ordinal}`} onClick={select}><span className="b-fifth-field-label">{t.gross}</span> <span className="b-fifth-amount"><strong>{d.gross}</strong> {unit}</span></button>}
      {d.deduction&&<span className="b-fifth-deduct"><span className="b-fifth-field-label">{t.deduction}</span> <span className="b-fifth-amount"><b>{d.deduction}</b> {unit}</span></span>}
      {d.deduction&&d.net!==null&&<output className="b-fifth-net"><span className="b-fifth-field-label">{t.net}</span> <span className="b-fifth-amount"><strong>{d.net}</strong> {row.net?.unit||unit}</span></output>}
      {showIds&&<IdentityDetails row={row} t={t}/>}
    </div>
    {((row.recorded&&cap.correct===true)||cap.remove===true)&&<div className="b-fifth-actions">
      {row.recorded&&cap.correct===true&&<button type="button" className="b-field-delete" onClick={()=>actions.correctReading?.(row.scope)}>{t.correct}</button>}
      {cap.remove===true&&<button type="button" className="b-field-delete b-reading-delete" onClick={()=>actions.removeReading?.(row.scope)}>{t.remove}</button>}
    </div>}
  </li>;
 })}</ul>;
}
function Catalog({state,t,capabilities,actions,scope}){
 const [category,setCategory]=useState(null),[query,setQuery]=useState('');
 const categories=[...new Map(state.items.map(p=>[categoryOf(p),p.category])).entries()];
 const failed=state.status==='error',loading=state.status==='loading';
 const products=filterCatalogItems(state.items,category,query);
 // The page reads the catalog by itself on arrival (and the following pages): no "read" tap before choosing an item.
 const load=homeLoadAction(state);
 useEffect(()=>{if(load&&typeof actions.catalogRead==='function')actions.catalogRead(load);},[load,state.items.length]);
 const note=failed||(!state.complete&&!loading&&state.status!=='partial');
 return <section className="b-fifth-catalog c-catalog live-catalog">
   <div className="live-catalog-tools"><input type="search" data-catalog-search="true" value={query} placeholder={t.catalogSearch} aria-label={t.catalogSearch} onChange={event=>setQuery(event.target.value)}/></div>
   <div className="c-catalog-categories"><button className="c-catalog-category" aria-pressed={category===null} onClick={()=>setCategory(null)}>{t.all}</button>{categories.map(([id,name])=><button key={id} className="c-catalog-category" aria-pressed={category===id} onClick={()=>setCategory(id)}>{name??t.catalogUncategorized}</button>)}</div>
   {note&&<div className="live-catalog-note"><p>{failed?t.catalogFailed:t.catalogPartial}</p><button disabled={loading} onClick={()=>!loading&&actions.catalogRead?.(failed||state.status==='idle'?'loadFirst':'loadMore')}>{failed?t.catalogReload:state.status==='idle'?t.catalogRead:t.catalogMore}</button></div>}
   {state.items.length>0&&products.length===0&&<p className="live-catalog-empty" role="status">{t.catalogNoMatch}</p>}
   <div className="c-catalog-products"><div className="c-catalog-grid">{products.map(product=><button key={product.productId} type="button" className="c-catalog-tile" data-product-id={product.productId} disabled={failed||loading||capabilities.selectProduct!==true||!product.unitCode} onClick={()=>!failed&&!loading&&capabilities.selectProduct===true&&product.unitCode&&actions.selectProduct?.(scope,product)}><span className="c-catalog-name"><span>{product.name||t.nameMissing}</span></span>{product.unitCode!=='kg'&&<span className="c-catalog-unit">{product.unitCode||t.missingUnit}</span>}</button>)}</div></div>
 </section>;
}

// The item sheet of the entry table (PC 「商品を選択」 without prices): this terminal's eight recently selected products first,
// then one column per category (colour bar, name, count) with the item tiles stacked inside. One tap picks and closes. 前と同じ is the
// full-width first button; typing is last (検索 opens the box). Everything is read from the already loaded catalog; no prices anywhere.
const KANBAN_COLORS=['#0b63d1','#d97706','#0f9d58','#9333ea','#dc2626','#0891b2','#be185d','#65a30d','#475569','#b45309'];
const itemPickerScrollCopy={ja:'上下にスクロールして続きを見る',zh:'上下滚动查看后面的分类和品目',en:'Scroll to see more categories and items',vi:'Cuộn để xem các danh mục và mặt hàng tiếp theo'};
function ItemPicker({state,t,locale='ja',capabilities,actions,scope,previousProduct,onClose,searchOpen,setSearchOpen,onQueue,onChosen}){
 const [query,setQuery]=useState(''),searchInput=useRef(null),searchFocusRequested=useRef(false);
 // Focus after the user's tap reveals the field, before painting. Mounting,
 // catalog updates and navigation never request the software keyboard.
 useLayoutEffect(()=>{
  if(!searchOpen||!searchFocusRequested.current)return;
  searchFocusRequested.current=false;
  searchInput.current?.focus({preventScroll:true});
 },[searchOpen]);
 const toggleSearch=()=>{
  searchFocusRequested.current=!searchOpen;
  setSearchOpen(v=>!v);
 };
 const failed=state.status==='error',loading=state.status==='loading';
 const load=homeLoadAction(state);
 // The sheet reads the catalog by itself on arrival (and the following pages): no "read" tap before choosing an item.
 useEffect(()=>{if(load&&typeof actions.catalogRead==='function')actions.catalogRead(load);},[load,state.items.length]);
 const note=failed||(!state.complete&&!loading&&state.status!=='partial');
 const ready=capabilities.selectProduct===true&&!failed&&!loading;
 const pick=(sc,product)=>{bumpItemUsage(product.productId);return actions.selectProduct?.(sc,product);};
 const tile=(product,extra)=><button key={`${extra}-${product.productId}`} type="button" className={`c-catalog-tile${extra==='prev'?' c-pick-prev':''}`} data-product-id={product.productId} data-pick={extra} disabled={failed||loading||!product.unitCode} onClick={()=>{if(!product.unitCode||failed||loading)return;if(typeof onChosen==='function')onChosen(product);if(ready)pick(scope,product);else if(typeof onQueue==='function'){bumpItemUsage(product.productId);onQueue({scope,product});}}}><span className="c-catalog-name"><span>{extra==='prev'?`${t.sameAsPrev}　${product.name||t.nameMissing}`:(product.name||t.nameMissing)}</span></span>{product.unitCode!=='kg'&&<span className="c-catalog-unit">{product.unitCode||t.missingUnit}</span>}</button>;
 const visible=filterCatalogItems(state.items,null,query);
 const recent=recentItems(visible);
 const groups=[...new Map(visible.map(p=>[categoryOf(p),p.category])).entries()];
 const boardRef=useRef(null),[canScroll,setCanScroll]=useState(false);
 useLayoutEffect(()=>{
  const board=boardRef.current;if(!board)return;
  const measure=()=>setCanScroll(board.scrollHeight>board.clientHeight+1);
  measure();
  const observer=new ResizeObserver(measure);observer.observe(board);
  for(const column of board.children)observer.observe(column);
  return()=>observer.disconnect();
 },[state.items,query,searchOpen]);
 return <>
  <div className="c-et-sheet-head">
   {previousProduct?<div className="c-pick-same">{tile(previousProduct,'prev')}</div>:<h2 className="b-flow-title">{t.catalogTitle}</h2>}
   <button type="button" className="c-et-sheet-search" data-open-search="true" aria-pressed={searchOpen} onClick={toggleSearch}>{t.searchBtn}</button>
   <button type="button" className="c-et-sheet-close" onClick={onClose}>{t.close}</button>
  </div>
  <section className="b-fifth-catalog c-catalog live-catalog c-kanban c-item-picker">
   <div className="live-catalog-tools"><input ref={searchInput} type="search" data-catalog-search="true" value={query} placeholder={t.catalogSearch} aria-label={t.catalogSearch} onChange={event=>setQuery(event.target.value)}/></div>
   {note&&<div className="live-catalog-note"><p>{failed?t.catalogFailed:t.catalogPartial}</p><button disabled={loading} onClick={()=>!loading&&actions.catalogRead?.(failed||state.status==='idle'?'loadFirst':'loadMore')}>{failed?t.catalogReload:state.status==='idle'?t.catalogRead:t.catalogMore}</button></div>}
   {state.items.length>0&&visible.length===0&&<p className="live-catalog-empty" role="status">{t.catalogNoMatch}</p>}
   {canScroll&&<p className="c-item-picker-scroll-hint" data-item-picker-scroll="true">{itemPickerScrollCopy[locale]||itemPickerScrollCopy.ja} <span aria-hidden="true">↓</span></p>}
   <div ref={boardRef} className="c-kanban-board" data-cols={groups.length} style={{'--cols':groups.length>10?Math.ceil(groups.length/2):Math.max(groups.length,1)}}>
    {recent.length>0&&<section className="c-kanban-col" data-recent-items="true" aria-label={t.recentItems}><header style={{'--bar':KANBAN_COLORS[0]}}><b>{t.recentItems}</b></header><div className="c-kanban-tiles c-catalog-grid">{recent.map(p=>tile(p,'recent'))}</div></section>}
    {groups.map(([id,name],index)=>{const items=visible.filter(p=>categoryOf(p)===id);return <section key={id} className="c-kanban-col" aria-label={name??t.catalogUncategorized}><header style={{'--bar':KANBAN_COLORS[index%KANBAN_COLORS.length]}}><b>{name??t.catalogUncategorized}</b></header><div className="c-kanban-tiles c-catalog-grid">{items.map(p=>tile(p,'list'))}</div></section>;})}
   </div>
  </section>
 </>;
}
// In-page confirmation for 内場へ送信 (never a native dialog). With rows that have no weight it says they are not sent.
export function FieldSendDialog({t,empty,onConfirm,onCancel}){
 return <div className="live-send-backdrop" role="presentation"><section className="live-send-dialog" role="alertdialog" aria-modal="true" aria-labelledby="live-send-title" data-send-dialog={empty?'empty':'plain'}>
  <h2 id="live-send-title">{t.sendTitle}</h2><p>{empty?t.sendBodyEmpty:t.sendBody}</p>
  <div><button type="button" data-send-cancel="true" onClick={onCancel}>{empty?t.sendBackEmpty:t.sendBack}</button><button type="button" className="live-send-go" data-send-confirm="true" onClick={onConfirm}>{empty?t.sendDoEmpty:t.sendDo}</button></div>
 </section></div>;
}
// In-page confirmation for deleting a reading (never a native dialog: a shell may swallow it and the tap would do nothing).
export function FieldRemoveDialog({t,onConfirm,onCancel}){
 return <div className="live-send-backdrop" role="presentation"><section className="live-send-dialog" role="alertdialog" aria-modal="true" aria-labelledby="live-remove-title" data-remove-dialog="true">
  <h2 id="live-remove-title">{t.removeTitle}</h2><p>{t.removeBody}</p>
  <div><button type="button" data-remove-cancel="true" onClick={onCancel}>{t.removeBack}</button><button type="button" className="live-remove-go" data-remove-confirm="true" onClick={onConfirm}>{t.removeDo}</button></div>
 </section></div>;
}

// The PC-style entry screen (2.0 ruling 2026-10-07): ONE screen is the entry table (# | 品名 | 重量 | 净重 | 削除, five rows by default), the keypad is
// resident on the right, and the item picker is a sheet over it. It only presents: every tap calls the same guarded actions as before.

// The PC-style information strip (one 64px line): back, 車号, 車牌詳細, connection dot, 重量合計. There is no "change the plate" write
// on a created work (the plate is fixed when the visit is created), so both summaries are read-only.
const plateEmptyCopy={ja:'未入力（任意）',zh:'未录入（选填）',en:'Not entered (optional)',vi:'Chưa nhập (không bắt buộc)'};
const ET_ROWS=5;
function InfoStrip({identity,t,actions,notice,page,sent,rows,locale}){
 const state=connectionState(notice?.kind),totals=readingTotals(rows),w=totalsCopy[locale]||totalsCopy.ja;
 const plate=identity.plate||{},detail=[plate.region,plate.class,plate.kana].filter(Boolean).join(' ');
 return <header className="b-flow-header live-header c-et-strip">
  <div className="b-flow-back"><button type="button" aria-label={page==='detail'&&actions.home?(arrivalsLabel[locale]||arrivalsLabel.ja):t.back} data-back-home={page==='detail'&&actions.home?'true':undefined} onClick={()=>page==='detail'&&actions.home?actions.home():actions.navigate?.('detail')}>‹</button></div>
  <div className="c-et-field" data-plate-number="true"><small>{t.vehicle}</small><strong>{plate.number??'—'}</strong></div>
  <div className="c-et-field c-et-field-wide" data-plate-detail="true" data-plate-detail-empty={detail?'false':'true'}><small>{t.plateDetail}</small><strong>{detail||plateEmptyCopy[locale]||plateEmptyCopy.ja}</strong></div>
  <div className="c-et-strip-right">
   {sent&&<span className="live-sent" data-sent-badge="true">{t.sentBadge}</span>}
   <span className="live-conn" data-conn-dot={state}><i></i>{state==='ok'?'':state==='check'?t.connCheck:t.connDown}</span>
   <p className="live-totals" data-live-totals="table"><span>{w.gross} <strong>{totals?totals.gross:'0.0'}</strong> kg</span></p>
  </div>
 </header>;
}

function EntryTable({page,locale,t,identity,notice,sent,rows,rowCapabilities,reading,raw,catalog,capabilities,actions,inputError,showIds,
  input,inputTarget,entryToken,entryWorkToken,entryScopeValid,canInput,value,product,mayRecord,hasSendable,currentRow,weightEnabled,setSendOpen,removeConfirm,sendOpen,sendDialog}){
 const [searchOpen,setSearchOpen]=useState(false);
 const [weightLimitReached,setWeightLimitReached]=useState(false);
 const limitCopy=weightLimitCopy[locale]||weightLimitCopy.ja;
 // Local-first entry: while the reading is still syncing (item just picked, lease/line requests in flight) the keys are never dropped and
 // the screen answers at once; the typed value is handed to the controller as soon as it can take it. Nothing here touches the network.
 const [buf,setBuf]=useState(null),[queued,setQueued]=useState(null),[opt,setOpt]=useState(null);
 const [recordIntent,setRecordIntent]=useState(null),[recordBusy,setRecordBusy]=useState(false),[recordFailed,setRecordFailed]=useState(false),[leavePending,setLeavePending]=useState(false);
 const leaveFlight=useRef(false);
 const leaveRevision=useRef(0);
 const inputFlight=useRef(null);
 const recordRef=useRef(null),recordFlight=useRef(false);
 const cancelRecord=()=>{recordRef.current=null;setRecordIntent(null);};
 const pendingEntry=(reading?.pendingCount||0)>0||['creating','syncing'].includes(reading?.status);
 // The sheet closes at once when an item is tapped; the pick runs behind it (several round trips) while the row already shows the item.
 const optimistic=!!opt&&page==='catalog';
 const inWeight=page==='weight'||optimistic;
 useEffect(()=>{setLeavePending(false);return ()=>{leaveRevision.current++;};},[page,entryToken,entryWorkToken]);
 useEffect(()=>{setWeightLimitReached(false);},[identity.workId,reading?.lineId,reading?.readingId,inWeight]);
 useEffect(()=>{if(opt&&page==='weight')setOpt(null);},[opt,page]);
 useEffect(()=>{if(!opt)return undefined;const id=setTimeout(()=>setOpt(null),6000);return ()=>clearTimeout(id);},[opt]);
 // Keep the same draft buffer when switching between weight and detail.
 // The typed value lives here first (instant, never stale, never dropped); it is handed to the controller whenever the controller can take it
 // and is dropped once the controller shows the same value.
 const [tick,setTick]=useState(0),handed=useRef({value:null,at:0});
 useEffect(()=>{if(buf===null){handed.current={value:null,at:0};return undefined;}
  if(buf===value){handed.current={value:null,at:0};setBuf(null);return undefined;}
  // Hand each typed value over ONCE, from a fresh task (never from inside the controller's own notification: it is still finishing the
  // previous answer then and would queue the value without sending it); hand over again only if it still has not shown up after a while.
  const stale=Date.now()-handed.current.at>1500;
  let handoff=null;
  if(canInput&&!pendingEntry&&(handed.current.value!==buf||stale)){handed.current={value:buf,at:Date.now()};handoff=setTimeout(()=>send(buf),0);}
  const id=setTimeout(()=>setTick(n=>n+1),400);return ()=>{clearTimeout(id);if(handoff!==null)clearTimeout(handoff);};},[buf,canInput,pendingEntry,value,tick]);
 // A key press: show it at once and, when the controller can take it right now, hand it over in the same click (like a person typing);
 // otherwise it waits in the buffer above and is handed over as soon as the controller is ready.
 const send=v=>{
  const promise=Promise.resolve().then(()=>input(v)).then(ok=>{const m=document.querySelector('[data-entry-table]');if(m)m.dataset.lastInput=`${v}:${ok}`;return ok;}).catch(()=>false);
  inputFlight.current={value:v,entryToken,entryWorkToken,promise};return promise;
 };
 const typeNow=next=>{const correcting=reading?.correcting===true;
  // Capture each permitted key in the existing raw queue before a rejection can
  // close its input gate. Corrections still stay in that controller's local draft.
  const free=canInput;if(correcting&&!canInput)return;leaveRevision.current++;setLeavePending(false);cancelRecord();setRecordFailed(false);setWeightLimitReached(false);setBuf(next);if(free){handed.current={value:next,at:Date.now()};send(next);}};
 useEffect(()=>{if(queued&&capabilities.selectProduct===true){actions.selectProduct?.(queued.scope,queued.product);setQueued(null);}},[queued,capabilities.selectProduct]);
 const current=currentRow||(inWeight?[...rows].reverse().find(row=>!row.recorded)||null:null);
 const unit=raw.unitCode||t.missingUnit;
 const placeholders=Math.max(0,Math.max(ET_ROWS,rows.length+1)-rows.length);
 // Any empty row, at any time, starts the next reading: it carries the last item (change it on the row's 品名) or asks for the item first.
 // If the controller cannot take it this very moment (a request settling) the tap is remembered and runs as soon as it can.
 const [wantRow,setWantRow]=useState(false);
 const startRow=()=>{
  if(rows.length>0&&weightEnabled){actions.nextReading?.({workId:identity.workId});return;}
  if(rows.length===0&&capabilities.selectProduct===true){actions.navigate?.('catalog');return;}
  setWantRow(true);
 };
 // A remembered tap runs as soon as the controller can take it (for a work with rows: when the next reading may start), at most a few seconds.
 useEffect(()=>{
  if(!wantRow)return undefined;
  if(rows.length>0?weightEnabled:capabilities.selectProduct===true){setWantRow(false);if(rows.length>0)actions.nextReading?.({workId:identity.workId});else actions.navigate?.('catalog');return undefined;}
  const id=setTimeout(()=>setWantRow(false),5000);return ()=>clearTimeout(id);
 },[wantRow,weightEnabled,rows.length,capabilities.selectProduct]);
 const pickFor=row=>()=>{
  const cap=rowCapabilities[row.key]||{};
  if(row.recorded){if(cap.correct===true)actions.correctReading?.(row.scope);return;}
  if(current&&row.key===current.key){actions.navigate?.('catalog');return;}
  if(cap.select===true)actions.selectReading?.(row.scope);
 };
 const weightFor=row=>()=>{
  const cap=rowCapabilities[row.key]||{};
  if(row.recorded){if(cap.correct===true)actions.correctReading?.(row.scope);return;}
  if(current&&row.key===current.key){actions.navigate?.('weight');return;}
  if(cap.select===true)actions.selectReading?.(row.scope);
 };
 const overlay=page==='catalog'&&!opt;
 const typedValue=buf!==null?buf:value;
 // What is on screen must be what gets recorded: while a typed value has not reached the controller yet, recording and 確定 wait.
 const typedSynced=buf===null||buf===value;
 // Remember a tap, not a business request. The existing lease/journal/record
 // guards still decide when recording is allowed; unknown results never retry.
 const visibleDraft={itemId:raw.itemId,unitCode:raw.unitCode,
  weight:inputTarget==='weight'?typedValue:raw.weight,
  deductionWeight:inputTarget==='deductionWeight'?typedValue:raw.deductionWeight};
 const recordKey=JSON.stringify({workId:identity.workId,lineId:reading?.lineId,readingId:reading?.readingId,inputTarget,...visibleDraft});
 const acceptRecord=inWeight&&!optimistic&&entryScopeValid&&!!reading?.lineId&&!!reading?.readingId&&
  reading?.canEdit===true&&!reading?.correcting&&['ready','syncing'].includes(reading?.status)&&!inputError&&
  !!visibleDraft.itemId&&!!visibleDraft.unitCode&&Number(visibleDraft.weight)>0;
 const recordNow=typedSynced&&mayRecord;
 const recordLatest=useRef(null);
 recordLatest.current={key:recordKey,entryToken,entryWorkToken,entryScopeValid,typedSynced,acceptRecord,recordNow,next:capabilities.next===true,actions,
  scope:{workId:identity.workId,lineId:reading?.lineId,readingId:reading?.readingId}};
 const returnHome=async()=>{
  cancelRecord();
  const flight=inputFlight.current;
  const waiting=typedSynced&&pendingEntry&&['creating','syncing'].includes(reading?.status)&&
   flight?.value===value&&flight.entryToken===entryToken&&flight.entryWorkToken===entryWorkToken;
  if(!typedSynced||waiting){
   setLeavePending(true);
   if(leaveFlight.current){if(typedSynced)actions.home?.();return;}
   if(!entryScopeValid||!canInput)return;
   // The controller already journals queued raw input while an original is in
   // flight. Transfer this last local value before the table can unmount; an
   // unknown/rejected original retains its existing recovery and record gate.
   const leaving=recordLatest.current,revision=leaveRevision.current;leaveFlight.current=true;
   handed.current={value:buf,at:Date.now()};
   try{
    const ok=await (waiting?flight.promise:send(buf)),now=recordLatest.current;
    if(ok&&leaveRevision.current===revision&&now.key===leaving.key&&now.entryToken===leaving.entryToken&&now.entryWorkToken===leaving.entryWorkToken&&now.entryScopeValid&&now.typedSynced)now.actions.home?.();
   }catch{/* The guarded input publishes its failure; retain this screen. */}
   finally{leaveFlight.current=false;}
   return;
  }
  actions.home?.();
 };
 const requestRecord=kind=>{
  const now=recordLatest.current;
  if(!now.acceptRecord||recordRef.current||recordFlight.current)return;
  const intent={kind,key:now.key,entryToken:now.entryToken,entryWorkToken:now.entryWorkToken};
  recordRef.current=intent;setRecordFailed(false);setRecordIntent(intent);
 };
 useEffect(()=>{
  const intent=recordRef.current,now=recordLatest.current;
  if(!intent)return undefined;
  const same=s=>s.acceptRecord&&s.key===intent.key&&s.entryToken===intent.entryToken&&s.entryWorkToken===intent.entryWorkToken;
  if(!same(now)){cancelRecord();return undefined;}
  if(!now.recordNow||intent.kind==='next'&&!now.next)return undefined;
  // A fresh task lets the controller finish its own ACK notification first.
  const timer=setTimeout(()=>{
   const current=recordLatest.current;
   if(recordRef.current!==intent)return;
   if(!same(current)||!current.recordNow||intent.kind==='next'&&!current.next){cancelRecord();return;}
   recordRef.current=null;setRecordIntent(null);recordFlight.current=true;setRecordBusy(true);
   const run=intent.kind==='next'?current.actions.recordAndNext:current.actions.recordReading;
   Promise.resolve().then(()=>run?.(current.scope)).catch(()=>{if(same(recordLatest.current))setRecordFailed(true);}).finally(()=>{recordFlight.current=false;setRecordBusy(false);});
  },0);
  return ()=>clearTimeout(timer);
 },[recordIntent,recordKey,entryToken,entryWorkToken,acceptRecord,recordNow,capabilities.next]);
 useEffect(()=>()=>{recordRef.current=null;},[]);
 const lastWithItem=[...rows].reverse().find(row=>row.productId);
 const previousProduct=lastWithItem?catalog.items.find(p=>p.productId===lastWithItem.productId&&p.unitCode)||null:null;
 const usable=(row,kind)=>{const cap=rowCapabilities[row.key]||{};if(row.recorded)return cap.correct===true;if(current&&row.key===current.key)return true;return cap.select===true;};
 // 確定: a filled but not yet recorded row (item + weight > 0) is recorded first; only when that succeeds does the question open.
 const pendingFilled=inWeight&&mayRecord&&!reading?.correcting&&typedSynced;
 const canConfirm=(hasSendable||pendingFilled)&&typedSynced;
 const confirmAll=async()=>{
  if(capabilities.sendOffice!==true||!canConfirm)return;
  if(pendingFilled){const ok=await actions.recordReading?.({workId:identity.workId,lineId:reading?.lineId,readingId:reading?.readingId});if(!ok)return;}
  setSendOpen(true);
 };
 return <main className="c-entry-table" data-design="b" data-flow="fifth" data-live-compact="" data-entry-table="true" data-page={page} data-in-weight={inWeight?"true":"false"} data-reading-status={reading?.status} data-pending={reading?.pendingCount||0} data-can-record={String(reading?.canRecord===true)} data-correcting={String(reading?.correcting===true)} data-raw-weight={raw.weight} data-raw-item={raw.itemId} data-buf={buf===null?undefined:buf} data-can-input={String(canInput)} lang={locale==='zh'?'zh-Hans':locale}>
  <InfoStrip identity={identity} t={t} actions={{...actions,home:typeof actions.home==='function'?returnHome:undefined}} notice={notice} page={page} sent={sent} rows={rows} locale={locale}/>
  <FieldLiveNotice notice={notice} locale={locale} actions={actions.status}/>
  {inputError&&<p className="c-field-work-warning" role="alert">{inputError}</p>}
  {recordFailed&&<p className="c-field-work-warning" role="alert">{({ja:'記録できませんでした。入力は残っています。状態を確認してください。',zh:'未能记录，输入已保留。请确认当前状态。',en:'Could not record. Your input is retained. Check the current status.',vi:'Không thể ghi nhận. Dữ liệu nhập vẫn được giữ. Hãy kiểm tra trạng thái.'})[locale]||'Could not record. Your input is retained. Check the current status.'}</p>}
  {sent&&<p className="c-detail-sent" data-detail-sent="true">{t.sentBadge}</p>}
  <div className="c-detail-body c-et-body">
   <section className="c-et-left" aria-label={t.detailTitle}>
    {rows.length===0&&!inWeight&&<p className="c-et-hint c-et-empty-hint" data-empty-detail-guidance="true">{t.tapRow}</p>}
    {inWeight&&<p className="live-field-note c-weight-hint-slot" data-weight-hint-slot="true" role="status" aria-live="polite" aria-atomic="true">{!raw.itemId?t.missingItem:!(Number(typedValue)>0)?t.weightHint:''}</p>}
    <ul className="c-et-rows live-rows" data-et-rows="true">
     <li className="c-et-row c-et-headrow" aria-hidden="true"><span>#</span><span>{t.itemCol}</span><span>{t.gross}</span><span/></li>
     {rows.map((row,i)=>{
      const cap=rowCapabilities[row.key]||{},d=readingDisplay(row),isCur=!!current&&row.key===current.key&&inWeight;
      const name=(isCur&&optimistic&&opt?.name)||d.name||(!row.productId?t.missingItem:t.nameMissing);
      const shownWeight=isCur||current&&row.key===current.key&&buf!==null?(typedValue||''):d.gross;
      const shownUnit=isCur?unit:(d.unit||t.missingUnit);
      return <li key={row.key} className="c-et-row live-row" data-current={isCur?'true':undefined} data-failed={isCur&&(inputError||notice?.tone==="warning"&&["readingUnknown","readingUnverified","invalidInput","sequenceConflict"].includes(notice?.kind))?'true':undefined} data-recorded={row.recorded?'true':undefined} data-line-id={row.scope.lineId} data-reading-id={row.scope.readingId}>
       <span className="c-et-no">{i+1}</span>
       <button type="button" className={`c-et-cell c-et-name${isCur?' c-weight-pick':''}${d.missingItem?' b-missing':''}`} data-et-name="true" disabled={!usable(row,"name")} onClick={pickFor(row)} aria-label={`${t.reading} ${i+1} · ${name}`}>{name}</button>
       <button type="button" className={`c-et-cell c-et-weight${isCur?' c-et-active':''}`} data-et-weight="true" disabled={!usable(row,"weight")} onClick={weightFor(row)} aria-label={`${t.weight} · ${t.reading} ${i+1}`}>
        {shownWeight!==null&&shownWeight!==undefined&&shownWeight!==''?<><b>{displayWeight(shownWeight)}</b> <small>{shownUnit}</small></>:<span className="c-et-ph">0 <small>{shownUnit}</small></span>}</button>
       {cap.remove===true?<button type="button" className="c-et-del b-reading-delete" onClick={()=>actions.removeReading?.(row.scope)}>{t.remove}</button>:<span/>}
       {row.needsReview&&<span className="live-review c-et-review" data-needs-review="true">{t.needsReviewBadge}<button type="button" data-review-ack="true" onClick={()=>actions.acknowledgeReview?.(row.scope)}>{t.reviewAck}</button></span>}
       {showIds&&<IdentityDetails row={row} t={t}/>}
      </li>;
     })}
     {Array.from({length:placeholders},(_,k)=>k===0&&optimistic&&!current?<li key="optimistic" className="c-et-row live-row" data-current="true" data-optimistic="true"><span className="c-et-no">{rows.length+1}</span><button type="button" className="c-et-cell c-et-name c-weight-pick" disabled>{opt.name}</button><button type="button" className="c-et-cell c-et-weight c-et-active" disabled>{typedValue?<><b>{typedValue}</b> <small>{unit}</small></>:<span className="c-et-ph">0 <small>kg</small></span>}</button><span/></li>:<li key={`empty-${k}`} className="c-et-row c-et-empty" data-empty-row="true" data-row-open="1">
      <span className="c-et-no">{rows.length+k+1}</span>
      <button type="button" className="c-et-cell c-et-name" data-et-name="true" data-open-weight={k===0?'true':undefined} onClick={startRow}>{k===0?t.pickItem:''}</button>
      <button type="button" className="c-et-cell c-et-weight" data-add-weight={k===0?"true":undefined} onClick={startRow}><span className="c-et-ph">0 <small>kg</small></span></button>
      <span/>
     </li>)}
    </ul>
   </section>
   <aside className="c-et-right" aria-label={t.weightTitle}>
    <div className="c-et-now">{inWeight?<><strong className="live-item-name">{product?product.name||t.nameMissing:t.missingItem}</strong>{current&&<span className="live-nth" data-reading-number={current.ordinal}>{t.nth.replace('{n}',current.ordinal)}</span>}</>:rows.length>0&&<span className="c-et-hint">{t.tapRow}</span>}</div>
    {inWeight&&<output className="c-entry-value c-et-sr" aria-label={typedValue||t.empty}>{typedValue||t.empty} {unit}</output>}
    <input className="live-raw-keyboard" aria-label={t.gross} value={value} type="text" inputMode="decimal" readOnly={!canInput} onChange={event=>input(event.target.value)}/>
    <Keypad locale={locale} disabled={!inWeight||(reading?.correcting===true?!canInput:(!canInput&&!pendingEntry&&buf===null&&!optimistic))} onKey={key=>{const next=key==='.'&&typedValue.includes('.')?typedValue:typedValue+key;if(Number(next)>99999.9){leaveRevision.current++;setLeavePending(false);cancelRecord();setWeightLimitReached(true);return;}typeNow(next);}} onClear={()=>typeNow('')} onBackspace={()=>typeNow(typedValue.slice(0,-1))}/>
    {inWeight&&<nav className="c-et-record">{reading?.correcting
     ?<><button type="button" data-cancel-correction="true" onClick={()=>actions.cancelCorrection?.({workId:identity.workId,lineId:reading.lineId,readingId:reading.readingId})}>{t.cancelCorrection}</button><button type="button" className="c-et-go" disabled={!mayRecord||!typedSynced} onClick={()=>mayRecord&&typedSynced&&actions.recordReading?.({workId:identity.workId,lineId:reading.lineId,readingId:reading.readingId})}>{t.sendCorrection}</button></>
     :<><button type="button" data-record-back="true" disabled={!acceptRecord||!!recordIntent||recordBusy} onClick={()=>requestRecord('back')}>{recordIntent?.kind==='back'?t.pending:t.recordGo}</button><button type="button" className="c-et-go" data-record-next="true" disabled={!acceptRecord||!!recordIntent||recordBusy} onClick={()=>requestRecord('next')}>{recordIntent?.kind==='next'?t.pending:t.recordNext}</button></>}</nav>}
   </aside>
  </div>
  <footer className="c-et-foot">
   {typeof actions.home==='function'&&<button type="button" className="c-et-home" data-return-arrivals="true" onClick={returnHome}><span aria-hidden="true">← </span>{arrivalsLabel[locale]||arrivalsLabel.ja}</button>}
   {(typeof actions.sendToOffice==='function'||weightLimitReached||leavePending)&&<p className="c-send-reason" data-send-reason={!canConfirm?'true':undefined} data-leave-draft={leavePending?'true':undefined} data-weight-limit={weightLimitReached?'true':undefined} role={weightLimitReached||leavePending?'status':undefined} aria-live={weightLimitReached||leavePending?'polite':undefined} aria-hidden={!weightLimitReached&&!leavePending&&canConfirm?'true':undefined}>{leavePending?(leaveDraftCopy[locale]||leaveDraftCopy.ja):weightLimitReached?<>{limitCopy.limit}<br/>{limitCopy.retry}</>:!canConfirm?t.sendNeedRow:''}</p>}
   {typeof actions.sendToOffice==='function'&&<button type="button" className="c-et-send b-send-office" data-secondary="true" data-send-office="true" disabled={capabilities.sendOffice!==true||!canConfirm} onClick={confirmAll}>{t.sendOffice}</button>}
  </footer>
  {overlay&&<div className="c-et-sheet" role="dialog" aria-modal="true" aria-label={t.catalogTitle}><div className="c-et-sheet-box" data-search-open={searchOpen?'true':undefined}><ItemPicker state={catalog} t={t} locale={locale} capabilities={capabilities} actions={actions} scope={{workId:identity.workId,lineId:reading?.lineId,readingId:reading?.readingId}} previousProduct={previousProduct} onChosen={p=>setOpt({name:p.name||''})} searchOpen={searchOpen} setSearchOpen={setSearchOpen} onQueue={q=>{setQueued(q);actions.navigate?.(reading?.lineId&&reading?.status!=='recorded'?'weight':'detail');}} onClose={()=>actions.navigate?.(reading?.lineId&&reading?.status!=='recorded'?'weight':'detail')}/></div></div>}
  {removeConfirm&&<FieldRemoveDialog t={t} onCancel={removeConfirm.onCancel} onConfirm={removeConfirm.onConfirm}/>}
  {sendOpen&&sendDialog}
 </main>;
}
export function FieldLiveCompact({layout='classic',page='detail',locale='ja',onLocale,identity,notice,reading,rows=[],catalog={status:'idle',items:[],complete:false},capabilities:liveCapabilities={},rowCapabilities:liveRowCapabilities={},actions:liveActions={},inputTarget='weight',entryToken=null,entryWorkToken=null,entryScopeValid=true,inputError='',showIds=false,sent=false,autoOpenSend=false,onAutoSendDone,removeConfirm=null,offline=false,resendNeeded=false}){
 // 通信が切れたら書く口を全部止める（大王 10-19：その車は内場が作る。離線で溜めて後から送らない）。見え方は T4Detail が灰色にする
 const {capabilities,actions}=offline?freezeOffline(liveCapabilities,liveActions):{capabilities:liveCapabilities,actions:liveActions};
 const rowCapabilities=offline?{}:liveRowCapabilities;
 const [sendOpen,setSendOpen]=useState(false);
 useEffect(()=>setSendOpen(false),[identity.workId]);
 // Only a recorded row with an item and a weight can be sent; otherwise the button stays grey and says why.
 const hasSendable=rows.some(row=>row.recorded===true&&(!!row.productId||!!row.name)&&Number(row.original?.gross)>0);
 // Coming from a car on the home: the confirmation opens once the work can be sent.
 useEffect(()=>{if(autoOpenSend&&page==='detail'&&capabilities.sendOffice===true&&hasSendable){setSendOpen(true);onAutoSendDone?.();}},[autoOpenSend,page,capabilities.sendOffice,hasSendable]);
 const t=liveCopy[locale]||liveCopy.ja,scope={workId:identity.workId,lineId:reading?.lineId,readingId:reading?.readingId};
 const raw=reading?.draft||{itemId:'',unitCode:'',weight:'',deductionWeight:''};
 const canEdit=capabilities.input===true&&reading?.canEdit===true;
 const canInput=canEdit&&(inputTarget==='weight'||inputTarget==='deductionWeight'&&capabilities.deduction===true||inputTarget==='tareWeight'&&capabilities.tare===true||inputTarget==='dustRate'&&capabilities.dustRate===true);
 const value=raw[inputTarget]??'',product=catalog.items.find(p=>p.productId===raw.itemId);
 const input=value=>canInput&&actions.rawInput?.(scope,inputTarget,value);
 const mayRecord=capabilities.record===true&&reading?.canRecord===true&&reading?.status!=='unknown'&&typeof raw.itemId==='string'&&raw.itemId!==''&&typeof raw.weight==='string'&&raw.weight!==''&&Number(raw.weight)>0;
 const isDetail=page==='detail';
 const currentRow=rows.find(row=>row.scope.lineId===scope.lineId&&row.scope.readingId===scope.readingId);
 const weightEnabled=capabilities.next===true&&typeof actions.nextReading==='function';
 // The footer's weight button always adds the next reading (the item is carried); an open draft is continued by tapping its row.
 const weightAction=()=>weightEnabled&&actions.nextReading({workId:identity.workId});
 // T4 (connected FIELD): the v19 detail page. Same props, same guarded actions; see T4Detail.jsx.
 if(layout==='t4'&&page!=='plate')return <T4Detail {...{page,locale,onLocale,t,identity,notice,sent,rows,rowCapabilities,reading,raw,catalog,capabilities,actions,inputError,input,inputTarget,entryToken,entryWorkToken,entryScopeValid,canInput,value,mayRecord,hasSendable,currentRow,weightEnabled,setSendOpen,removeConfirm,sendOpen,offline,resendNeeded}}/>;
 if(layout!=='classic'&&page!=='plate')return <EntryTable {...{page,locale,t,identity,notice,sent,rows,rowCapabilities,reading,raw,catalog,capabilities,actions,inputError,showIds,input,inputTarget,entryToken,entryWorkToken,entryScopeValid,canInput,value,product,mayRecord,hasSendable,currentRow,weightEnabled,setSendOpen,removeConfirm,sendOpen}} sendDialog={<FieldSendDialog t={t} empty={rows.some(row=>!row.recorded)} onCancel={()=>setSendOpen(false)} onConfirm={()=>{setSendOpen(false);actions.sendToOffice?.({workId:identity.workId});}}/>}/>;
 return <main className={isDetail?'c-detail':'c-subpage'} data-design="b" data-flow="fifth" data-live-compact="" lang={locale==='zh'?'zh-Hans':locale}>
  <Header identity={identity} t={t} actions={actions} capabilities={capabilities} notice={notice} page={page} sent={sent} locale={locale}/>
  <FieldLiveNotice notice={notice} locale={locale} actions={actions.status}/>
  {inputError&&page!=='weight'&&<p className="c-field-work-warning" role="alert">{inputError}</p>}
  {page==='weight'&&<><h2 className="b-flow-title"><span>3</span>{t.weightTitle}</h2><div className="c-entry-body"><section className="c-entry-main">{currentRow&&<span className="live-nth" data-reading-number={currentRow.ordinal}>{t.nth.replace('{n}',currentRow.ordinal)}</span>}<output className="c-entry-value" aria-label={value||t.empty}><WeightReadout text={displayWeight(value)||'0'} unit={raw.unitCode||t.missingUnit} empty={false} /></output><div className="c-weight-itemcard" data-weight-item="true">{product&&<strong className="live-item-name">{product.name||t.nameMissing}</strong>}<button type="button" className="c-weight-pick" disabled={capabilities.selectProduct!==true} onClick={()=>capabilities.selectProduct===true&&actions.navigate?.('catalog')}>{product?t.changeItem:t.missingItem}</button></div><input className="live-raw-keyboard" aria-label={inputTarget==='weight'?t.gross:t.deduction} value={value} type="text" inputMode="decimal" readOnly={!canInput} onChange={e=>input(e.target.value)}/>{inputError&&<p role="alert">{inputError}</p>}{!mayRecord&&<p className="live-field-note">{raw.itemId&&!(Number(raw.weight)>0)?t.weightHint:t.notReady}</p>}</section><Keypad locale={locale} disabled={!canInput} onKey={key=>input(key==='.'&&value.includes('.')?value:value+key)} onClear={()=>input('')} onBackspace={()=>input(value.slice(0,-1))}/></div><nav className="b-weight-footer">{reading?.correcting
   ?<><button data-cancel-correction="true" onClick={()=>actions.cancelCorrection?.(scope)}>{t.cancelCorrection}</button><button className="b-record-continue" disabled={!mayRecord} onClick={()=>mayRecord&&actions.recordReading?.(scope)}>{t.sendCorrection}</button></>
   :<><button data-record-back="true" disabled={!mayRecord} onClick={()=>mayRecord&&actions.recordReading?.(scope)}>{t.recordGo}</button><button className="b-record-continue" data-record-next="true" disabled={!mayRecord||capabilities.next!==true} onClick={()=>mayRecord&&capabilities.next===true&&actions.recordAndNext?.(scope)}>{t.recordNext}</button></>}</nav></>}
  {page==='catalog'&&<><h2 className="b-flow-title"><span>2</span>{t.catalogTitle}</h2><Catalog state={catalog} t={t} capabilities={capabilities} actions={actions} scope={scope}/><button className="live-back" onClick={()=>actions.navigate?.('weight')}>{t.back}</button></>}
  {isDetail&&<div className="c-detail-body" data-empty={rows.length===0?'true':undefined}><section className="c-detail-items"><div className="c-list-head"><h2 className="b-flow-title"><span>4</span>{t.detailTitle}</h2>{rows.length>0?<Totals rows={rows} locale={locale}/>:<EmptyTotals locale={locale}/>}</div>{rows.length>0?<>{sent&&<p className="c-detail-sent" data-detail-sent="true">{t.sentBadge}</p>}<Rows rows={rows} rowCapabilities={rowCapabilities} t={t} actions={actions} showIds={showIds}/></>:<div className="c-detail-empty"><button type="button" className="c-detail-empty-main" data-open-weight="true" disabled={capabilities.selectProduct!==true} onClick={()=>capabilities.selectProduct===true&&actions.navigate?.('catalog')}>{t.pickItem}</button><p>{t.noneYet}</p></div>}</section>{rows.length>0&&<nav className="b-detail-footer"><button type="button" className="b-add-item" data-add-item="true" disabled={!weightEnabled||capabilities.selectProduct!==true} onClick={()=>weightEnabled&&capabilities.selectProduct===true&&actions.navigate?.('catalog')}>{t.addItem}</button><button type="button" className="b-keep" data-add-weight="true" disabled={!weightEnabled} onClick={weightAction}>{t.keepWeighing}</button>{typeof actions.sendToOffice==='function'&&<button type="button" className="b-record-continue b-send-office" data-secondary="true" data-send-office="true" disabled={capabilities.sendOffice!==true||!hasSendable} onClick={()=>capabilities.sendOffice===true&&hasSendable&&setSendOpen(true)}>{t.sendOffice}</button>}{typeof actions.sendToOffice==='function'&&!hasSendable&&<p className="c-send-reason" data-send-reason="true">{t.sendNeedRow}</p>}</nav>}</div>}
  {page==='plate'&&<><h2 className="b-flow-title">{t.plate}</h2><div className="live-plate"><JapanesePlate plate={{number:identity.plate?.number??'',region:identity.plate?.region??'',kind:identity.plate?.class??'',kana:identity.plate?.kana??''}}/></div><button className="live-back" onClick={()=>actions.navigate?.('detail')}>{t.back}</button></>}
  {removeConfirm&&<FieldRemoveDialog t={t} onCancel={removeConfirm.onCancel} onConfirm={removeConfirm.onConfirm}/>}
  {sendOpen&&<FieldSendDialog t={t} empty={rows.some(row=>!row.recorded)} onCancel={()=>setSendOpen(false)} onConfirm={()=>{setSendOpen(false);actions.sendToOffice?.({workId:identity.workId});}}/>}
 </main>;
}

import { useT } from './Locale.jsx';
import { JapanesePlate } from './JapanesePlate.jsx';
import { IdentityCard } from './VisitIdentity.jsx';
import { callLabel } from './visitCallNumber.mjs';
import { useState, useEffect, useRef } from 'react';
import { BubbleBoard } from './BubbleBoard.jsx';
import { unitOf } from './catalog.mjs';
import { CorrectionHistory, ReadingEditor } from './ReadingEditor.jsx';
import { DetailRow, RailButton, REASON_ID, Totals, Weight } from './TouchScreens.jsx';
import { FieldMassTotals } from './FieldMassTotals.jsx';
import { FieldDetailCards } from './FieldDetailCards.jsx';
import { editBlockedReason, formatAmount, itemReadings } from './visitRecords.mjs';
import { MAX_ITEMS_PER_SLIP, closeBlockReason, groupPayable, mayRemoveSlip, openOfficeSteps, paymentGroups, printState, slipPrintBlockReason } from './slipRules.mjs';
import './DemoOffice.css';
import { completedVisits } from './completedVisits.mjs';
import { featureText, withFeatureFields } from './vehicleFeatures.mjs';
import { CapsuleButton } from './ui/CapsuleButton.jsx';
import { ChevronLeft, NavBar } from './ui/NavBar.jsx';
import { LanguageButton } from './ui/LanguageButton.jsx';
import { OfflineBanner } from './ui/OfflineBanner.jsx';
import { Stepper } from './ui/Stepper.jsx';
import { VisitChip } from './ui/VisitChip.jsx';
import { AddItemIcon, AlertIcon, ArrowRightIcon, AvatarIcon, BoxIcon, CheckIcon, ChevronDown, ChevronRight, ChevronUp, ClockIcon, CloseIcon, ListIcon, LockIcon, MoneyIcon, PencilIcon, PersonIcon, PlusCircleIcon, PlusIcon, PrinterIcon, ScaleIcon, ScanIcon, UndoIcon } from './ui/icons.jsx';

const sum = row => row.weights.reduce((n,v)=>n+Number(v),0);
// Office procedure (C-O5〜O10): page → step of the 7-step progress, title, and the page one step back.
const STEPS = {review:1,settlement:2,ocr:3,signature:4,confirm:5,slips:6,payment:7};
const TITLES = {home:'品目・重量',review:'現場記録・採用値',settlement:'精算内容の確認',ocr:'顧客の本人確認',signature:'署名',confirm:'明細・備考の確認',slips:'正式単・印刷',payment:'付款'};
const PREVIOUS = {review:['home','品目・重量へ'],settlement:['review','採用値へ'],ocr:['settlement','精算内容へ'],signature:['ocr','本人確認へ'],confirm:['signature','署名へ'],slips:['confirm','明細確認へ'],payment:['slips','印刷・追加単へ']};
const yen = value => `¥${Math.round(value).toLocaleString('ja-JP')}`;
const recordersOf = row => [...new Set(itemReadings(row).map(reading => reading.recorder).filter(Boolean))];

// Small labelled status mark (C-O7〜O10): colour + text, never colour alone.
function Mark({ tone = 'neutral', icon, children }) {
  return <span className="c-office-mark" data-tone={tone}>{icon}<span>{children}</span></span>;
}
// Primary "next step" capsule with the chevron after the label (C-O5〜O9 footers).
function NextButton({ children, arrow = false, ...props }) {
  return <CapsuleButton variant="primary" size={64} className="c-office-next" {...props}><span>{children}</span>{arrow ? <ArrowRightIcon/> : <ChevronRight size={22}/>}</CapsuleButton>;
}
const PRINT_MARK = {
  printed: ['ok', <CheckIcon size={16}/>, '印刷成功（模擬）'],
  unknown: ['amber', <ClockIcon/>, '印刷結果 確認待ち'],
  waiting: ['neutral', null, '印刷待ち'],
};

export function DemoOffice({actionError,requestTransfer,active,bubbles,activeId,select,create,openRequest,openEntry,editPlate,correctReading,editBlocked,vehicleLocked,adopted,setAdopted,confirmed,startConfirm,slips,addSlip,closeSplit,closed,print,removeSlip,confirmPrint,notPrinted,printBlocked,pay,done,flow={},setFlow,blocked,offline,actor,removeBubble,canRemoveBubble,removeItem,startOffice,returnToField,canReturn}) {
  const t = useT();
  const [page,setPage]=useState('board');
  const [positions,setPositions]=useState({});
  const [editing,setEditing]=useState(null);
  const [expanded,setExpanded]=useState('');
  const openReading=(row,index)=>setEditing({sourceName:row.name,index,originalWeight:row.weights[index],expectedItems:JSON.stringify(active.items)});
  const previous=useRef(activeId);
  useEffect(()=>{if(previous.current!==activeId){previous.current=activeId;setPage('home');setEditing(null);setExpanded('')}},[activeId]);
  useEffect(()=>{if(openRequest)setPage('home')},[openRequest]);
  const localAllocation=Object.keys(active.massAllocations||{}).length>0;
  const advance=(patch,next)=>{if(blocked||localAllocation)return;setFlow({...flow,...patch});setPage(next)};
  const adoptedOf=row=>adopted[`${activeId}-${row.name}`]??sum(row);
  const priceOf=row=>flow.prices?.[row.name]??100;
  const adoptedItems=active.items.map(row=>({...row,weights:[Number(adoptedOf(row))]}));
  const demoAmount=active.items.reduce((n,row)=>n+Math.round(Number(adoptedOf(row))*Number(priceOf(row))),0);
  const reason=editBlockedReason({editBlocked});

  if(page==='board')return <>
    {offline&&<OfflineBanner/>}
    <BubbleBoard actionError={actionError} requestTransfer={requestTransfer} removeBubble={removeBubble} canRemoveBubble={canRemoveBubble} bubbles={bubbles.filter(b=>!b.archived)} create={create} positions={positions} setPositions={setPositions} open={id=>{select(id);setPage('home')}}/>
  </>;

  const step=STEPS[page];
  const back=PREVIOUS[page];
  // Errors sit next to the actions they stop: under the identity card on C-O2, above the footer elsewhere.
  const problem=(blocked||actionError)&&<p className="c-inline-error c-office-problem" role="alert"><AlertIcon/>{t(actionError||'通信断・競合を解除してから進んでください。模擬手続きは停止中です。')}</p>;
  const footer=children=><div className="c-office-footer">
    <CapsuleButton variant="plain" icon={<ChevronLeft/>} onClick={()=>setPage(back[0])}>{t(back[1])}</CapsuleButton>
    {children}
  </div>;

  let body;
  if(page==='home'){
    const started=active.officeStarted||confirmed;
    const action=started
      ? <CapsuleButton variant="primary" size={64} className="c-office-next" disabled={blocked||localAllocation} onClick={()=>setPage('review')}><span>{t('精算・顧客手続きへ')}</span><ChevronRight size={22}/></CapsuleButton>
      : <CapsuleButton variant="primary" size={64} icon={<PersonIcon size={22}/>} disabled={blocked||!['内場待ち','現場作業中'].includes(active.status)} onClick={startOffice}>{t('対応を開始')}</CapsuleButton>;
    body=<>
      <IdentityCard visit={active} role="office" editPlate={editPlate} readOnly={vehicleLocked} reasonId={REASON_ID} reason={reason} action={action}/>
      {problem&&<div className="c-send-feedback">{problem}</div>}
      {localAllocation&&<p className="c-inline-error" role="status">{t('材料分出は本機デモのみです。正式採用・精算には未接続です。')}</p>}
      <div className="c-detail-body">
        <section className="c-detail-items" aria-label={t('品目')}>
          <div className="c-list-head"><h2>{t('品目')}{editBlocked&&<span> · {t('明細を確認')}</span>}</h2><FieldMassTotals visit={active}/></div>
          {localAllocation ? <FieldDetailCards visit={active} openEdit={openReading} openMass={()=>{}} readOnly/> : active.items.length ? <ul className="c-list">
            {active.items.map(row=><DetailRow key={row.name} row={row} expanded={expanded===row.name} toggle={name=>setExpanded(value=>value===name?'':name)} open={openReading} readOnly={editBlocked} remove={removeItem}/>)}
          </ul> : <div className="c-empty c-empty-card"><span>{t('まだ品目はありません。')}</span><span>{t('「品目を入れる」から始めます。')}</span></div>}
        </section>
        <nav className="c-detail-rail c-office-rail" aria-label={t('操作')}>
          <RailButton icon={<AddItemIcon/>} label="品目を入れる" tint={!editBlocked} readOnly={editBlocked} onClick={openEntry}/>
          <RailButton icon={<ScaleIcon/>} label="重量を入れる" note="品目を選んでから入力します" readOnly={editBlocked} onClick={openEntry}/>
          {(active.officeStarted||confirmed)&&<div className="c-office-rail-actions">
            {active.officeStarted&&<CapsuleButton variant="plain" icon={<UndoIcon/>} disabled={blocked||!canReturn} aria-describedby={!canReturn&&reason?REASON_ID:undefined} onClick={returnToField}>{t('修正へ戻す')}</CapsuleButton>}
            {confirmed&&<CapsuleButton variant="tint" icon={<PrinterIcon/>} onClick={()=>setPage('slips')}>{t('正式単・印刷へ')}</CapsuleButton>}
            {confirmed&&<CapsuleButton variant="tint" icon={<MoneyIcon size={22}/>} onClick={()=>setPage('payment')}>{t('付款へ')}</CapsuleButton>}
          </div>}
          {!editBlocked&&<p className="c-office-rail-note">{!active.officeStarted&&t('対応を開始する前でも、内場で品目・重量を記録できます。')}{t(`入力者：${actor}`)}</p>}
        </nav>
      </div>
    </>;
  }
  else if(page==='review'){
    const invalid=!active.items.length||active.items.some(row=>{const value=Number(adoptedOf(row));return !Number.isFinite(value)||value<=0;});
    body=<>
      <div className="c-office-body" data-layout="stack">
        <section className="c-office-card c-office-review" aria-label={t('現場記録と採用値')}>
          <div className="c-office-review-head" aria-hidden="true"><span>{t('品目')}</span><span>{t('現場の原始値')}</span><span>{t('内場の採用値')}</span></div>
          {active.items.length ? <ul>{active.items.map(row=>{const unit=unitOf(row.name),value=adoptedOf(row);return <li key={row.name}>
            <span className="c-office-review-name"><strong>{t(row.name)}</strong><small><span className="c-num">{row.weights.length}</span> {t('回の計量')} · {recordersOf(row).map(name=>t(name)).join('、')}</small></span>
            <Weight value={sum(row)} unit={unit}/>
            <span className="c-office-review-input"><input className="c-num" type="number" min="0" step="0.1" inputMode="decimal" aria-label={t(`${row.name} 採用値`)} disabled={confirmed} value={typeof value==='number'&&unit==='kg'?value.toFixed(1):value} onChange={e=>setAdopted(v=>({...v,[`${activeId}-${row.name}`]:e.target.value}))}/><span>{t(unit)}</span></span>
          </li>;})}</ul> : <p className="c-empty">{t('まだ品目はありません。')}</p>}
        </section>
        <OfficeHistory visit={active}/>
      </div>
      {problem}
      {footer(<>
        <p className="c-office-footer-note">{t(confirmed?'顧客確認後は採用値を変更できません。':'採用値は顧客確認まで変更できます。')}</p>
        <NextButton arrow disabled={blocked||invalid} onClick={()=>advance({reviewed:true},'settlement')}>{t('精算内容へ')}</NextButton>
      </>)}
    </>;
  }
  else if(page==='settlement'){
    const invalid=!Number.isFinite(demoAmount)||active.items.some(row=>Number(priceOf(row))<0);
    body=<>
      <div className="c-office-body" data-layout="settlement">
        <section className="c-office-card c-office-price" aria-label={t('内場だけに表示する精算見本')}>
          <div className="c-office-card-title"><span className="c-office-tile" aria-hidden="true"><LockIcon/></span><h2>{t('内場だけに表示する精算見本')}</h2></div>
          <p className="c-office-lead">{t('単価はすべて架空の初期値 ¥100。既存商品価格とは無関係です。')}</p>
          <div role="table" aria-label={t('精算見本')} className="c-office-price-table">
            <div role="row" className="c-office-price-row" data-head=""><span role="columnheader">{t('品目')}</span><span role="columnheader">{t('採用値')}</span><span role="columnheader">{t('模擬単価')}</span><span role="columnheader">{t('見本額')}</span></div>
            <div role="rowgroup" className="c-office-price-rows">{active.items.map(row=>{const unit=unitOf(row.name),value=Number(adoptedOf(row));return <div role="row" key={row.name} className="c-office-price-row">
              <span role="cell" className="c-office-price-name">{t(row.name)}</span>
              <span role="cell"><Weight value={value} unit={unit}/></span>
              <span role="cell" className="c-office-price-input"><span aria-hidden="true">¥</span><input className="c-num" type="number" min="0" inputMode="decimal" aria-label={t(`${row.name} 模擬単価`)} disabled={confirmed} value={priceOf(row)} onChange={e=>setFlow({...flow,prices:{...flow.prices,[row.name]:e.target.value}})}/><span>/{t(unit)}</span></span>
              <span role="cell" className="c-num c-office-price-amount">{yen(value*Number(priceOf(row)))}</span>
            </div>;})}</div>
          </div>
        </section>
        <aside className="c-office-card c-office-subtotal" aria-label={t('演示小計')}>
          <span className="c-office-label">{t('演示小計')}</span>
          <span className="c-num c-office-subtotal-figure">{Number.isFinite(demoAmount)?yen(demoAmount):'—'}</span>
          <Totals items={adoptedItems} prefix=""/>
          <hr/>
          <Mark tone="amber">{t('確定金額ではありません')}</Mark>
          <p>{t('見本は行ごとに整数円へ四捨五入。税・控除・正式な端数処理・分単金額は未接続で、確定金額ではありません。')}</p>
        </aside>
      </div>
      {problem}
      {footer(<NextButton disabled={blocked||invalid} onClick={()=>advance({},'ocr')}>{t('顧客確認を開始')}</NextButton>)}
    </>;
  }
  else if(page==='ocr'){
    body=<>
      <div className="c-office-body" data-layout="halves">
        <section className="c-office-card c-office-ocr" aria-label={t('OCR お客様画面の模擬')}>
          <Mark tone="amber" icon={<ScanIcon/>}>{t('OCR お客様画面の模擬')}</Mark>
          <h2>{t('本人確認書類を確認')}</h2>
          <p className="c-office-lead">{t('実際のカメラ・本人確認サービスは使用しません。')}</p>
          <div className="c-office-idcard" role="img" aria-label={t('本人確認書類の見本図（架空）')}>
            <div><div>{[70,92,84,60,76].map((width,index)=><span key={index} style={{width:`${width}%`}}/>)}</div><span className="c-office-idphoto"><AvatarIcon size={64}/></span></div>
            <span className="c-office-sample">{t('見本')}</span>
          </div>
          {flow.ocr ? <Mark tone="ok" icon={<CheckIcon size={16}/>}>{t('読取済み（模擬）')}</Mark>
            : <CapsuleButton variant="primary" icon={<ScanIcon size={20}/>} disabled={blocked} onClick={()=>advance({ocr:true},'ocr')}>{t('OCR 読取成功を再現')}</CapsuleButton>}
        </section>
        <section className="c-office-card c-office-result" aria-label={t('読取結果')}>
          <h2 className="c-office-label">{t('読取結果')}</h2>
          {flow.ocr ? <>
            <div className="c-office-person" data-size="l"><span className="c-office-avatar"><AvatarIcon/></span><div><strong>{t('デモ顧客 A')}</strong><Mark tone="ok" icon={<CheckIcon size={16}/>}>{t('架空の本人情報 · 照合済み（模擬）')}</Mark></div></div>
            <p className="c-office-lead">{t('氏名以外の本人情報は、この模擬では表示しません。')}</p>
          </> : <p className="c-office-lead">{t('まだ読み取っていません。')}</p>}
          <div className="c-office-hint"><PencilIcon/><span>{t('次は「署名」。お客様に署名していただきます（模擬）。')}</span></div>
        </section>
      </div>
      {problem}
      {footer(<>
        <button type="button" className="c-office-skip" disabled={blocked} onClick={()=>advance({ocr:true},'signature')}><span>{t('デモ：読取をスキップ')}</span><ChevronRight size={20}/></button>
        <NextButton disabled={!flow.ocr||blocked} onClick={()=>advance({},'signature')}>{t('署名へ')}</NextButton>
      </>)}
    </>;
  }
  else if(page==='signature'){
    body=<>
      <div className="c-office-body" data-layout="aside340">
        <section className="c-office-card c-office-sign" aria-label={t('本人情報・署名の確認')}>
          <h2>{t('本人情報・署名の確認')}</h2>
          <p className="c-office-lead">{t('デモ顧客 A ／ この来場の模擬署名です。生体情報は取得しません。')}</p>
          <div className="c-office-sign-pad" role="img" aria-label={t(flow.signed?'署名欄（署名済み・模擬）':'署名欄（未署名・模擬）')} data-signed={flow.signed?'':undefined}>
            <span className="c-office-sign-tag"><Mark tone="amber">{t('模擬')}</Mark></span>
            {flow.signed ? <span className="c-office-sign-done"><CheckIcon size={22}/>{t('デモ署名済み')}</span> : <span className="c-office-sign-empty"><PencilIcon size={24}/>{t('ここに署名欄が表示されます')}</span>}
            <span className="c-office-sign-line" aria-hidden="true"/><span className="c-office-sign-x" aria-hidden="true"><CloseIcon size={18}/></span>
          </div>
        </section>
        <aside className="c-office-card c-office-signer" aria-label={t('署名する方')}>
          <div className="c-office-person"><span className="c-office-avatar"><AvatarIcon size={30}/></span><strong>{t('デモ顧客 A')}</strong></div>
          {flow.ocr&&<Mark tone="ok" icon={<CheckIcon size={16}/>}>{t('架空の本人情報 · 照合済み（模擬）')}</Mark>}
          <hr/>
          <Totals items={adoptedItems} prefix=""/>
          <div className="c-office-hint"><AlertIcon/><span>{t('同名義の複数単への署名再利用・署名時点は旧核心との照合待ち。')}</span></div>
        </aside>
      </div>
      {problem}
      {footer(<NextButton disabled={blocked} onClick={()=>advance({signed:true},'confirm')}>{t('デモ署名を完了')}</NextButton>)}
    </>;
  }
  else if(page==='confirm'){
    body=<>
      <div className="c-office-body" data-layout="confirm">
        <section className="c-office-card c-office-show" aria-label={t('お客様に明細・備考を表示')}>
          <div className="c-office-card-title"><h2>{t('お客様に明細・備考を表示')}</h2><Mark tone="amber">{t('お客様表示の模擬')}</Mark></div>
          <ul>{active.items.map(row=><li key={row.name}><span>{t(row.name)}</span><Weight value={Number(adoptedOf(row))} unit={unitOf(row.name)}/></li>)}</ul>
          <Totals items={adoptedItems}/>
          <div className="c-office-remark-view"><span>{t('備考')}</span><span>{flow.remark||t('なし')}</span></div>
        </section>
        <section className="c-office-card c-office-remark" aria-label={t('備考の入力')}>
          <label htmlFor="office-remark">{t('備考（この演示内のみ）')}</label>
          <textarea id="office-remark" value={flow.remark||''} onChange={e=>setFlow({...flow,remark:e.target.value})} placeholder={t('お客様と紙面へ表示する備考')}/>
          <p className="c-office-lead">{t('金額・税・控除の計算は未接続です。実際の取引金額は生成しません。')}</p>
          <div className="c-office-signed">{flow.signed?<Mark tone="ok" icon={<CheckIcon size={16}/>}>{t('デモ署名済み')}</Mark>:<Mark>{t('未署名')}</Mark>}<span>{t('署名が済むと確認に進めます。')}</span></div>
        </section>
      </div>
      {problem}
      {footer(<NextButton disabled={blocked||!flow.signed} onClick={()=>{startConfirm();advance({accepted:true},'slips')}}>{t('お客様が明細を確認（模擬）')}</NextButton>)}
    </>;
  }
  else if(page==='slips'){
    const closeReason=closeBlockReason(active.items.map(row=>row.name),slips);
    const needsNumber=Boolean(printBlocked);
    body=<>
      <div className="c-office-body" data-layout="stack">
        <p className="c-office-info"><PrinterIcon size={18}/>{t('署名再利用は目標フロー。以下は紙を出さない印刷シミュレーションです。')}</p>
        <div className="c-office-slips">{slips.map(slip=>{
          const state=printState(slip),[tone,icon,label]=PRINT_MARK[state];
          const itemsText=slip.itemNames.map(name=>{const row=active.items.find(item=>item.name===name);return row?`${t(name)} ${formatAmount(Number(adoptedOf(row)),unitOf(name))} ${t(unitOf(name))}`:t(name);}).join('、');
          const unknownId=`${slip.id}-unknown`,emptyReason=slipPrintBlockReason(slip),removable=mayRemoveSlip(slip);
          const printReason=emptyReason||(needsNumber?printBlocked:''),printReasonId=emptyReason?`${slip.id}-empty`:`${slip.id}-number`;
          return <article key={slip.id} className="c-office-card c-office-slip" aria-label={slip.id}>
            <div className="c-office-slip-title"><span className="c-num">{slip.id}</span><span>· {t(slip.label)}</span></div>
            <div className="c-office-marks">
              <Mark tone={tone} icon={icon}>{t(label)}</Mark>
              <Mark tone={slip.paid?'ok':'neutral'}>{t(slip.paid?'付款済み（模擬）':'未付款')}</Mark>
              <Mark tone="outline"><span className="c-num">{slip.itemNames.length} / {MAX_ITEMS_PER_SLIP}</span> {t('品目')}</Mark>
            </div>
            <div className="c-office-slip-line" data-items=""><b>{t('品目：')}</b>{itemsText||t('なし')}</div>
            <div className="c-office-slip-line"><b>{t('備考：')}</b>{flow.remark||t('なし')}</div>
            {slip.printConfirmedBy&&<div className="c-office-slip-line"><b>{t('紙の確認：')}</b>{t(slip.printConfirmedBy)} · <span className="c-num">{slip.printConfirmedAt}</span></div>}
            {state==='unknown'&&<p id={unknownId} className="c-office-warn">{t('印刷結果が分かりません。プリンターから紙が出たかを確かめて、どちらかを選んでください。')}</p>}
            {state==='waiting'&&printReason&&<p id={printReasonId} className="c-office-warn" data-icon=""><AlertIcon/><span>{t(printReason)}</span></p>}
            <span className="c-office-spacer"/>
            {state==='printed'&&<button type="button" className="c-office-slip-done" disabled><CheckIcon size={20}/><span>{t('印刷済み')}</span></button>}
            {state==='unknown'&&<div className="c-office-slip-actions" role="group" aria-label={t(`${slip.id} の印刷結果`)}>
              <CapsuleButton variant="primary" icon={<CheckIcon size={20}/>} aria-describedby={`${unknownId} ${slip.id}-record`} disabled={blocked} onClick={()=>confirmPrint(slip.id)}>{t('紙が出た（確認）')}</CapsuleButton>
              <CapsuleButton variant="outline" icon={<PrinterIcon/>} aria-describedby={unknownId} disabled={blocked} onClick={()=>notPrinted(slip.id)}>{t('出ていない・再印刷')}</CapsuleButton>
              <span id={`${slip.id}-record`}>{t('確認者と時刻を記録します')}</span>
            </div>}
            {state==='waiting'&&<div className="c-office-slip-actions" data-single={printReason?undefined:''}>
              <CapsuleButton variant="primary" icon={printReason?<LockIcon size={20}/>:<PrinterIcon/>} disabled={!confirmed||blocked||Boolean(printReason)} aria-describedby={printReason?printReasonId:undefined} onClick={()=>print(slip.id)}>{t('印刷する（模擬）')}</CapsuleButton>
              {emptyReason?removable&&<CapsuleButton variant="outline" icon={<CloseIcon size={20}/>} disabled={blocked} onClick={()=>removeSlip(slip.id)}>{t('この追加単を取り消す')}</CapsuleButton>
                :needsNumber&&<CapsuleButton variant="tint" icon={<PlusCircleIcon/>} onClick={()=>editPlate('number')}>{t('車号を入れる')}</CapsuleButton>}
            </div>}
          </article>;
        })}</div>
        {closeReason ? <p id="slip-overflow" className="c-office-warn" data-icon="" role="status"><AlertIcon/><span>{t(closeReason)}</span></p>
          : <p className="c-office-footnote">{t('暫定演示：分単終了＋全単印刷で現場完了。完了時点の変更は確認待ち。第一単の付款前でも追加単を演示できます。')}</p>}
      </div>
      {problem}
      {footer(<>
        <p id="slip-limit" className="c-office-footer-note" data-rule=""><span>{t('1 枚の正式単は')} <b className="c-num">{MAX_ITEMS_PER_SLIP}</b> {t('品目まで。')}</span><span>{t('超える分は追加単に分けます')}</span></p>
        <CapsuleButton variant="tint" icon={<PlusIcon size={20}/>} aria-describedby={closeReason?'slip-limit slip-overflow':'slip-limit'} disabled={!confirmed||blocked} onClick={addSlip}>{t('同名義の追加単')}</CapsuleButton>
        <CapsuleButton variant="white" icon={<BoxIcon checked/>} aria-pressed={closed} aria-describedby={closeReason?'slip-overflow':undefined} disabled={!confirmed||blocked||done||Boolean(closeReason)} onClick={closeSplit}>{t('この来場の分単を終了')}</CapsuleButton>
        <NextButton disabled={!confirmed} onClick={()=>setPage('payment')}>{t('付款へ')}</NextButton>
      </>)}
    </>;
  }
  else if(page==='payment'){
    const groups=paymentGroups(slips);
    body=<>
      <div className="c-office-body" data-layout="stack">
        <div className="c-office-pay-head"><h2>{t('付款')}</h2><p>{t('別名義の単は別々に付款します。実際の送金・現金・帳簿更新は行いません。')}</p></div>
        <div className="c-office-groups" data-single={groups.length===1?'':undefined}>{groups.map(group=>{
          const ids=group.map(slip=>slip.id),key=ids.join('+'),{ok,reason:why}=groupPayable(group);
          const paid=group.every(slip=>slip.paid),many=group.length>1;
          return <article key={key} className="c-office-card c-office-group" aria-labelledby={`${key}-title`}>
            <div className="c-office-group-title"><h3 id={`${key}-title`}>{ids.map((id,index)=><span key={id}>{index>0&&<span className="c-office-plus">＋</span>}<span className="c-num">{id}</span></span>)}</h3>
              {many&&<span>{t('まとめて 1 回で付款 · 記録は単ごと')}</span>}</div>
            {many&&<p className="c-office-lead">{t('同じ名義の追加単は第一単と一緒に 1 回で付款します。システムには単ごとに付款を記録します。')}</p>}
            <ul aria-label={t(many?'まとめて付款する単':'付款する単')}>{group.map((slip,index)=>{const [tone,icon,label]=PRINT_MARK[printState(slip)];return <li key={slip.id}>
              <span className="c-num">{slip.id}</span>
              <span>{t(slip.label)}{many&&index===0&&` · ${t('第一単')}`}</span>
              <span className="c-office-marks"><Mark tone={tone} icon={icon}>{t(printState(slip)==='printed'?'印刷済み':label)}</Mark><Mark tone={slip.paid?'ok':'neutral'}>{t(slip.paid?'付款済み（模擬）':'未付款')}</Mark></span>
            </li>;})}</ul>
            {!ok&&!paid&&<p id={`${key}-reason`} className="c-office-reason"><AlertIcon/><span>{t(why)}。{t('「印刷・追加単へ」で印刷と紙の確認を済ませてください。')}</span></p>}
            <span className="c-office-spacer"/>
            <button type="button" className="c-office-pay" disabled={!ok||paid||blocked} aria-describedby={!ok&&!paid?`${key}-reason`:undefined} onClick={()=>pay(ids)}>
              {paid?<CheckIcon size={22}/>:<MoneyIcon/>}<span>{paid?t('模擬付款済み ✓'):many?<><span className="c-num">{group.length}</span> {t('枚まとめて付款を再現')}</>:t('この単の付款を再現')}</span>
            </button>
          </article>;
        })}</div>
      </div>
      {problem}
      {footer(<CapsuleButton variant="plain" icon={<ListIcon/>} className="c-office-to-detail" onClick={()=>setPage('home')}>{t(`来場 ${active.callNumber} 番の品目・重量へ`)}</CapsuleButton>)}
    </>;
  }

  return <main className="c-office" data-page={page} aria-label={t(TITLES[page])}>
    <NavBar back={{label:'作業一覧へ戻る',onClick:()=>setPage('board')}} title={TITLES[page]} subtitle="全て模擬・実接続なし"
      right={<>{page!=='home'&&<VisitChip visit={active}/>}<span className="c-navbar-menu-slot" aria-hidden="true"/></>}/>
    {offline&&<OfflineBanner/>}
    {step&&<Stepper current={step} open={openOfficeSteps(slips)}/>}
    {body}
    {editing&&<ReadingEditor edit={editing} visit={active} readOnlyReason={reason} save={correctReading} close={()=>setEditing(null)}/>}
  </main>;
}

// C-O5: corrections and deletions made to the field record, or a note that there are none.
function OfficeHistory({ visit }) {
  const t = useT();
  const corrected = visit.corrections || [], removed = visit.removedItems || [];
  const entries = [
    ...corrected.map(entry => `${t(entry.before.name)} ${formatAmount(entry.before.weight, unitOf(entry.before.name))} ${t(unitOf(entry.before.name))} → ${t(entry.after.name)} ${formatAmount(entry.after.weight, unitOf(entry.after.name))} ${t(unitOf(entry.after.name))}（${t(entry.actor)} · ${entry.time}）`),
    ...removed.map(entry => `${t(entry.item.name)}${t('（削除）')}（${t(entry.actor)} · ${entry.time}）`),
  ];
  return <section className="c-office-card c-office-history" aria-labelledby="office-history-title">
    <span className="c-office-tile" data-tone="action" aria-hidden="true"><PencilIcon/></span>
    <h2 id="office-history-title">{t('修正履歴')}{entries.length > 0 && <span className="c-count c-num">{entries.length}</span>}</h2>
    {entries.length ? <ul>{entries.map((text, index) => <li key={index}>{text}</li>)}</ul> : <p>{t('修正はありません。外場の記録のままです。')}</p>}
  </section>;
}

const periods=[['today','今日'],['yesterday','昨日'],['range','期間指定'],['all','全期間']];
// C-S10 / C-S10b: completed visits — segmented period, plate filter, rows open in place.
// A reversed date range is an inline error under the dates; the typed dates stay as they are.
export function CompletedVisits({bubbles,close,role='field',openOffice}) {
  const t = useT();
  const today=new Date().toLocaleDateString('sv-SE');
  const yesterdayDate=new Date();yesterdayDate.setDate(yesterdayDate.getDate()-1);
  const yesterday=yesterdayDate.toLocaleDateString('sv-SE');
  const [query,setQuery]=useState(''),[period,setPeriod]=useState('today'),[from,setFrom]=useState(today),[to,setTo]=useState(today),[selected,setSelected]=useState(null);
  const rows=completedVisits(bubbles,{today,yesterday,period,from,to,query});
  const rangeError=period==='range'&&from&&to&&from>to;
  const roleLabel=role==='field'?'外場':'内場';
  return <section className="c-completed" role="dialog" aria-modal="true" aria-label={t("完了した来場")}>
    <header className="c-navbar">
      <CapsuleButton variant="plain" icon={<ChevronLeft/>} onClick={close}>{t("作業中へ")}</CapsuleButton>
      <div className="c-navbar-title"><h1>{t("完了した来場")}<span className="c-completed-count"><span className="c-num">{rows.length}</span>{t("件")}</span></h1></div>
      <div className="c-navbar-right"><span className="c-completed-role" aria-label={`${t("表示中の役割")} ${t(roleLabel)}`}>{t(roleLabel)}</span><LanguageButton/></div>
    </header>
    <div className="c-completed-tools">
      <div className="c-segment" role="group" aria-label={t("期間")}>{periods.map(([key,label])=><button key={key} type="button" aria-pressed={period===key} onClick={()=>{setPeriod(key);setSelected(null)}}>{t(label)}</button>)}</div>
      <label className="c-completed-search"><SearchIcon/><input type="search" aria-label={t("車番・地名で絞り込み")} value={query} onChange={e=>{setQuery(e.target.value);setSelected(null)}} placeholder={t("車番・地名で絞り込み（任意）")}/>{query&&<button type="button" onClick={()=>setQuery('')}>{t("クリア")}</button>}</label>
    </div>
    {period==='range'&&<div className="c-completed-range">
      <label>{t("開始日")}<input type="date" value={from} aria-invalid={rangeError||undefined} onChange={e=>setFrom(e.target.value)}/></label>
      <label>{t("終了日")}<input type="date" value={to} aria-invalid={rangeError||undefined} onChange={e=>setTo(e.target.value)}/></label>
      {rangeError&&<p className="c-inline-error" role="alert"><AlertIcon/>{t("開始日と終了日を確認してください")}</p>}
    </div>}
    <section className="c-completed-list" aria-label={t("完了した来場の一覧")}>
      {rows.length>0&&<ul>{rows.map(b=><li key={b.id}>
        <button type="button" className="c-completed-row" aria-expanded={selected===b.id} onClick={()=>setSelected(selected===b.id?null:b.id)}>
          <span className="c-completed-call"><span><span>{t("来場")}</span><span className="c-num">{b.callNumber}</span>{t("番")&&<span>{t("番")}</span>}</span><span className="c-num">{b.callDate}</span></span>
          <JapanesePlate plate={b.plate} size="chip"/>
          <span className="c-completed-feature">{t(featureText(withFeatureFields(b)))}</span>
          <span className="c-completed-meta"><span className="c-num">{b.completedDate}</span>{' · '}<b className="c-num">{b.items.length}</b> {t("品目")}</span>
          <span className="c-completed-chevron" aria-hidden="true">{selected===b.id?<ChevronUp size={20}/>:<ChevronDown size={20}/>}</span>
        </button>
        {selected===b.id&&<div className="c-completed-detail">
          <h2>{t(`現場の品目・重量 · ${callLabel(b)}`)}</h2>
          <ul>{b.items.map(r=><li key={r.name}><span>{t(r.name)}</span><span><b className="c-num">{formatAmount(sum(r),unitOf(r.name))}</b> {t(unitOf(r.name))}</span></li>)}</ul>
          <CorrectionHistory visit={b}/>
          {role==='office'&&<div className="c-completed-open"><CapsuleButton variant="primary" onClick={()=>openOffice(b.id)}>{t("この来場の内場手続き・正式単を開く")}<ChevronRight size={20}/></CapsuleButton></div>}
        </div>}
      </li>)}</ul>}
      {!rows.length&&<p className="c-completed-empty">{t(query?'条件に合う来場はありません。':period==='today'?'今日の完了した来場はまだありません。':'この期間の完了した来場はありません。')}</p>}
    </section>
  </section>;
}
function SearchIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5l5 5"/></svg>;
}

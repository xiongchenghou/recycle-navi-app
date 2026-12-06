import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {idDocumentApi} from '../../api/idDocuments';
import {adoptCounterStoredFront,adoptCounterStoredFrontDriver,getCounterStoredFront,getCounterStoredFrontDriver} from '../../api/counter';
import {useI18n} from '../../i18n/useI18n';
import {driverAdoptRequest,parseDriverAdoption,parseDriverQualification,parseStoredFrontAdoption,parseStoredFrontQualification,storedFrontAdoptRequest,type StoredFrontContext,type StoredFrontQualification} from '../../utils/counterStoredFront';
import {storedFrontView,type StoredFrontAction,type StoredFrontState,type StoredFrontTone} from '../../utils/counterStoredFrontView';
import {openCounterRecovery} from '../../utils/counterRecovery';
import {Button,Modal} from '../ui';

export interface CounterStoredFrontStripProps {
 context:StoredFrontContext;accountName:string;isCurrent:()=>boolean;onClose:()=>void;onAdopted:()=>void;
 /** 既定 true（大王 2026-10-07 Q-20261007-17）: 旧写しが<b>厳密に使える</b>とき、操作員の「同じ方です・使う」を待たず自動で採用する。
  *  放宽（OCR 未完・未確認等）には効かない。試験・将来の切替のために false にできる。 */
 autoAdopt?:boolean;
 /** 自動採用の道にいる間は帯を描かない（大王 2026-11-25・最高指示 111）。長引いたときだけ今の段を親へ渡し、
  *  親は<b>高さを使わない場所</b>（証件の小札）で言う。null＝言う物が無い（終わった・帯が出た・外れた） */
 onPending?:(phase:StoredFrontPending|null)=>void;
}
/** checking＝旧写しを使えるか問い合わせ中 / adopting＝自動採用を送った */
export type StoredFrontPending='checking'|'adopting';
/** これより短い便（普段は 0.5 秒ほど）では札も替えない —— ちらつきで目を引かない */
export const STORED_FRONT_PENDING_NOTICE_MS=600;
type LoadError=Extract<StoredFrontState,{kind:'loadFailed'|'sourceChanged'|'forbidden'}>;

const TONE_CLASS:Record<StoredFrontTone,string>={
 ok:'accent-green-bg accent-green-border',warn:'accent-amber-bg accent-amber-border',
 bad:'accent-red-bg accent-red-border',info:'accent-blue-bg accent-blue-border',
};
const DOT_CLASS:Record<StoredFrontTone,string>={ok:'bg-green-600',warn:'bg-amber-500',bad:'bg-red-600',info:'bg-blue-500'};

/** 符号と HTTP の状態だけで分ける（後端の一文は画面に出さない・一画面一言語） */
function loadError(error:unknown):LoadError{
 const response=(error as {response?:{status?:number;data?:{code?:string}}})?.response;
 const code=response?.data?.code;
 if(code==='STORED_DOCUMENT_CHANGED'||code==='COUNTER_SOURCE_CHANGED')return {kind:'sourceChanged'};
 if(response?.status===403)return {kind:'forbidden'};
 return {kind:'loadFailed'};
}
/** 受付が終わった（終了・署名済み・期限切れ・伝票に結び付いた）。旧写しの話はもう無いので、帯は何も言わずに閉じる（Q-20261009-05 E1） */
function sessionClosed(error:unknown):boolean{
 return (error as {response?:{data?:{code?:string}}})?.response?.data?.code==='COUNTER_SESSION_CLOSED';
}

/**
 * 旧写しを今回の受付に使うかを、顧客名の下に 1 本の帯で出す（REQ-20261005-07 案 A）。
 * 画面も焦点も塞がない。資格は後端の判定だけに従い、理由の言い換えは {@link storedFrontView}。
 * 🔴 帯を描くのは<b>人が決める物があるときだけ</b>（目視照合・資格不足・読み取り失敗・結果不明）。自動採用は読み取りから
 * 採用済みまで何も描かない —— 以前は 0.5 秒だけ描いて外し、客区が 118px 伸びて縮んでいた（大王 2026-11-25・最高指示 111）。
 */
export default function CounterStoredFrontStrip({context,accountName,isCurrent,onClose,onAdopted,autoAdopt=true,onPending}:CounterStoredFrontStripProps){
 const {t}=useI18n();
 /* 法人の司機直接署名（Q-21）: context.contactId があれば司機の経路。判定・採用は後端の `/stored-front/driver` に従う */
 const driver=context.contactId!=null;
 const [q,setQ]=useState<StoredFrontQualification|null>(null);
 const [busy,setBusy]=useState(true),[error,setError]=useState<LoadError|null>(null),[uncertain,setUncertain]=useState(false),[closed,setClosed]=useState(false);
 /* 写しの写真（目視照合 v3）。帯が写真を出す状態のときだけ 1 回読む（読むたびに後端が閲覧監査を書く） */
 const [photo,setPhoto]=useState<string|null>(null),[zoom,setZoom]=useState(false);
 const photoAsked=useRef(false);
 /* 自動採用の道にいる間（null になるまで帯を描かない・写真も読まない）。最初の読み取りの間は、人が決める物かまだ分からない */
 const [pending,setPending]=useState<StoredFrontPending|null>(autoAdopt?'checking':null);
 const flight=useRef(false),alive=useRef(true),autoTried=useRef(false),callbacks=useRef({isCurrent,onClose,onAdopted,onPending});
 callbacks.current={isCurrent,onClose,onAdopted,onPending};
 const current=()=>alive.current&&callbacks.current.isCurrent();
 const load=async()=>{
  if(flight.current||!current())return;
  flight.current=true;setBusy(true);setError(null);
  let auto:StoredFrontQualification|null=null;
  try{
   const raw=driver?await getCounterStoredFrontDriver(context.sessionId,context.pcTabKey):await getCounterStoredFront(context.sessionId,context.pcTabKey);
   if(!current())return;
   const next=driver?parseDriverQualification(raw,context):parseStoredFrontQualification(raw,context);
   if(!next)throw Error('Invalid qualification');
   setQ(next);setUncertain(false);
   if(next.alreadyAdopted)callbacks.current.onAdopted();
   else if(next.reason==='NO_STORED_FRONT')callbacks.current.onClose();
   else if(autoAdopt&&!autoTried.current&&(driver?driverAdoptRequest(next):storedFrontAdoptRequest(next)))auto=next;
  }catch(error){if(current()){if(sessionClosed(error)){setClosed(true);callbacks.current.onClose();}else setError(loadError(error));}}
  finally{flight.current=false;if(alive.current)setBusy(false);}
  /* 厳密に使える旧写しは、選んだ時点で自動採用する（1 回だけ・失敗は結果不明として確認へ。盲目的に再送しない） */
  if(auto&&current()){autoTried.current=true;setPending('adopting');void adoptFrom(auto,false,true);}
  else if(alive.current)setPending(null);
 };
 useEffect(()=>{
  alive.current=true;void load();return()=>{alive.current=false;};
  // Original receipt context remains fixed for this mounted session.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);
 /* automatic=true は「システム自動採用」の印（後端の監査 detail に auto=1・台帳留痕）。人が押したときは付けない */
 const adoptFrom=async(source:StoredFrontQualification|null,fresh=true,automatic=false)=>{
  const request=source&&(driver?driverAdoptRequest(source,automatic):storedFrontAdoptRequest(source));
  if(flight.current||!request||!current()||(fresh&&(uncertain||error)))return;
  flight.current=true;setBusy(true);
  let adopted=false;
  try{
   const raw=driver?await adoptCounterStoredFrontDriver(context.sessionId,request as Parameters<typeof adoptCounterStoredFrontDriver>[1])
    :await adoptCounterStoredFront(context.sessionId,automatic?{...(request as Parameters<typeof adoptCounterStoredFront>[1]),automatic:true}:request as Parameters<typeof adoptCounterStoredFront>[1]);
   if(!current())return;
   if(!(driver?parseDriverAdoption(raw,context,source!):parseStoredFrontAdoption(raw,context,source!)))throw Error('Invalid adoption');
   adopted=true;callbacks.current.onAdopted();
  }catch(error){if(current()){if(sessionClosed(error)){setClosed(true);callbacks.current.onClose();}else setUncertain(true);}}
  /* 採用済みなら親が外す（帯を一瞬も描かない）。それ以外は人が決める帯へ戻す */
  finally{flight.current=false;if(alive.current){setBusy(false);if(!adopted)setPending(null);}}
 };
 /* 長引いた便だけ親の小札で言う。終わる・帯が出る・外れるときは必ず null で戻す（札に残さない） */
 const [slow,setSlow]=useState(false);
 useEffect(()=>{const timer=setTimeout(()=>setSlow(true),STORED_FRONT_PENDING_NOTICE_MS);return()=>clearTimeout(timer);},[]);
 const notice=slow?pending:null;
 useEffect(()=>{
  if(!notice)return;
  callbacks.current.onPending?.(notice);
  return()=>callbacks.current.onPending?.(null);
 },[notice]);
 const adopt=()=>adoptFrom(q);
 /* 目視照合（大王 2026-10-10 v3）: 操作員が写しの顔を見て押す。自動の印は付けない */
 const visualAdopt=async()=>{
  const request=q&&(driver?driverAdoptRequest(q,false,true):storedFrontAdoptRequest(q,true));
  if(flight.current||!request||!current()||uncertain||error)return;
  flight.current=true;setBusy(true);
  try{
   const raw=driver?await adoptCounterStoredFrontDriver(context.sessionId,request as Parameters<typeof adoptCounterStoredFrontDriver>[1])
    :await adoptCounterStoredFront(context.sessionId,request as Parameters<typeof adoptCounterStoredFront>[1]);
   if(!current())return;
   if(!(driver?parseDriverAdoption(raw,context,q!):parseStoredFrontAdoption(raw,context,q!)))throw Error('Invalid adoption');
   setZoom(false);callbacks.current.onAdopted();
  }catch(error){if(current()){if(sessionClosed(error)){setClosed(true);callbacks.current.onClose();}else setUncertain(true);}}
  finally{flight.current=false;if(alive.current)setBusy(false);}
 };
 const scan=()=>{
  if(flight.current||!current())return;
  // A failed response may conceal a completed POST. Recovery checks before restarting.
  if(uncertain||error?.kind==='sourceChanged'||q?.alreadyAdopted)openCounterRecovery(context.deviceId,context.pcTabKey);
  callbacks.current.onClose();
 };
 const dismiss=()=>{if(!flight.current)callbacks.current.onClose();};

 const state:StoredFrontState=error??(uncertain?{kind:'uncertain'}:q?{kind:'qualified',q}:{kind:'loading'});
 const view=storedFrontView(state);
 const wantPhoto=!!view?.photo&&!closed&&!pending;
 useEffect(()=>{
  if(!wantPhoto||photoAsked.current)return;
  photoAsked.current=true;
  const controller=new AbortController();
  void idDocumentApi.getSideImage(context.customerId,'FRONT',driver?context.contactId:undefined,controller.signal).then(({data})=>{
   if(!alive.current)return;
   // 画像の形が正しいものだけ出す（読めなければ写真なしで帯と出口は残す・止めない）
   if(['image/jpeg','image/png'].includes(data.mime)&&/^[A-Za-z0-9+/=]+$/.test(data.imageBase64))setPhoto(`data:${data.mime};base64,${data.imageBase64}`);
  }).catch(()=>{});
  return()=>controller.abort();
  // 写しの経路は受付の間で変わらない（context は固定）
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[wantPhoto]);
 /* 受付が終わったと後端が言った帯は、親が外すのを待たずに何も描かない */
 if(!view||closed||pending)return null;
 const date=q?.expiresOn??'—';
 const run:Record<StoredFrontAction,()=>void>={adopt:()=>void adopt(),check:()=>void load(),scan,dismiss,visualAdopt:()=>void visualAdopt()};
 const label:Record<StoredFrontAction,string>={adopt:t('storedFront.adopt'),check:t('storedFront.check'),
  scan:t('storedFront.rescan'),dismiss:t('storedFront.dismiss'),visualAdopt:t('storedFront.visualAdopt')};
 const showPhoto=!!view.photo&&!!photo;
 const buttons=()=>view.actions.map((action,i)=><Button key={action} size="sm" variant={i===0?'primary':'secondary'}
  data-stored-front-action={action} disabled={busy} onClick={run[action]}>{label[action]}</Button>);
 /* 期限は写真の左上に小さく（過ぎていれば橙・止めない。期限の扱いは既存のまま） */
 const expiryBadge=q?.expiryState==='EXPIRED'?<span className="absolute left-1 top-1 rounded bg-orange-600 px-1 text-[11px] font-bold text-white">{t('storedFront.photo.expired')}</span>
  :q?.expiryState==='VALID'&&q.expiresOn?<span className="absolute left-1 top-1 rounded bg-green-700/90 px-1 text-[11px] font-bold text-white">{t('storedFront.photo.until',{date:q.expiresOn.slice(0,7).replace('-','/')})}</span>:null;
 /* 写真を出す状態（使える写し・目視で代えられる写し）は「証件カード」の見た目にする（大王 2026-10-10・D 草稿）。
  見た目と文字だけ: 釦の作用・出る時機・資格の判定は上のまま。写真には何も重ねず（期限は文字へ）、高さは 62px を保つ */
 const card=!!view.photo;
 const expiryText=q?.expiryState==='VALID'&&q.expiresOn?{key:'storedFront.card.until' as const,cls:'text-green-700 dark:text-green-400',date:q.expiresOn.slice(0,7).replace('-','/')}
  :q?.expiryState==='EXPIRED'&&q.expiresOn?{key:'storedFront.card.expired' as const,cls:'text-red-600 dark:text-red-400',date:q.expiresOn.slice(0,7).replace('-','/')}
  :{key:'storedFront.card.expiryUnknown' as const,cls:'text-content-tertiary',date:''};
 /* 小札: 未核対は琥珀。使える写しは緑。ただし期限切れは赤い文字がもう言っているので緑の札は出さない（色が喧嘩する） */
 const pill=view.actions.includes('visualAdopt')?{key:'storedFront.card.unreviewed' as const,cls:'bg-amber-500/15 text-amber-700 dark:text-amber-300'}
  :q?.expiryState==='EXPIRED'?null
  :{key:'storedFront.card.usable' as const,cls:'bg-green-600/15 text-green-700 dark:text-green-300'};
 const CARD_EDGE:Record<StoredFrontTone,string>={ok:'border-l-green-600',warn:'border-l-amber-500',bad:'border-l-red-600',info:'border-l-blue-500'};
 if(card)return <section aria-label={t('storedFront.title')} aria-busy={busy} data-testid="stored-front-strip" data-tone={view.tone} data-card="true"
  className={`flex min-h-[62px] flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-l-4 border-line bg-surface-card px-3 py-[5px] ${CARD_EDGE[view.tone]}`}>
  {showPhoto?<button type="button" aria-label={t('storedFront.photo.zoom')} onClick={()=>setZoom(true)}
   className="relative h-[50px] w-[80px] shrink-0 cursor-zoom-in overflow-hidden rounded-md border border-line bg-surface-alt shadow-sm">
   <img src={photo} alt={t('storedFront.photo.alt')} draggable={false} className="h-full w-full object-cover"/>
   <span aria-hidden="true" className="absolute bottom-0.5 right-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-black/55 text-[10px] text-white">🔍</span>
  </button>:<span aria-hidden="true" className="h-[50px] w-[80px] shrink-0 rounded-md border border-line bg-surface-alt"/>}
  <div className="min-w-0 flex-[1_1_14rem]" aria-live="polite">
   {/* 読み上げと従来の検証用に、帯の標題は文字としても残す（見える文は下の 2 行） */}
   <p className="sr-only" data-testid="stored-front-title">{t(view.title,{date})}</p>
   {view.detail&&<p className="sr-only">{t(view.detail)}</p>}
   <p className="flex flex-wrap items-center gap-x-1 text-[15px] font-bold text-content" data-testid="stored-front-card-title">
    <span className="break-words">{driver?t('storedFront.card.titleDriver'):t('storedFront.card.title',{who:accountName})}</span>
    {pill&&<span className={`rounded px-1.5 py-px text-[11.5px] font-extrabold ${pill.cls}`}>{t(pill.key)}</span>}
   </p>
   <p className="text-[13px] text-content-secondary" data-testid="stored-front-card-sub">
    <span className={`font-bold ${expiryText.cls}`}>{t(expiryText.key,{date:expiryText.date})}</span>
    <span className="text-content-tertiary"> · {t('storedFront.card.zoomHint')}</span>
   </p>
   <p className="sr-only">{accountName} · {context.vehicle.plateNo}</p>
  </div>
  {view.actions.length>0&&<div className="flex flex-wrap gap-2">{buttons()}</div>}
  {zoom&&photo&&createPortal(<Modal title={t('storedFront.photo.alt')} maxWidth="max-w-3xl" onClose={()=>setZoom(false)}>
   <div className="flex flex-col gap-3 p-4">
    <div className="relative"><img src={photo} alt={t('storedFront.photo.alt')} draggable={false} className="max-h-[65vh] w-full object-contain"/>{expiryBadge}</div>
    <p className="text-sm font-semibold text-content">{t(view.title,{date})}</p>
    {view.detail&&<p className="text-sm text-content-secondary">{t(view.detail)}</p>}
    {view.actions.length>0&&<div className="flex flex-wrap gap-2">{buttons()}</div>}
    <div className="flex justify-end"><Button size="sm" variant="secondary" onClick={()=>setZoom(false)}>{t('storedFront.photo.close')}</Button></div>
   </div>
  </Modal>,document.body)}
 </section>;
 return <section aria-label={t('storedFront.title')} aria-busy={busy} data-testid="stored-front-strip" data-tone={view.tone}
  className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2 ${TONE_CLASS[view.tone]}`}>
  <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT_CLASS[view.tone]}`}/>
  {showPhoto&&<button type="button" aria-label={t('storedFront.photo.zoom')} onClick={()=>setZoom(true)}
   className="relative h-[44px] w-[70px] shrink-0 cursor-zoom-in overflow-hidden rounded-md border border-line bg-surface-alt">
   <img src={photo} alt={t('storedFront.photo.alt')} draggable={false} className="h-full w-full object-cover"/>
   {expiryBadge}
   <span aria-hidden="true" className="absolute bottom-0.5 right-0.5 rounded bg-black/55 px-1 text-[11px] font-bold text-white">🔍</span>
  </button>}
  {/* 🔴 一屏（1920×945・7 行で印刷釦が画面内）: 写真を出すときは帯を 1 段に保つ —— 説明文は拡大の中と読み上げだけにし、
      文字の欄の最小幅を縮めて釦が次の段へ落ちないようにする（写真 96px＋説明文で帯が 127px になり印刷釦が 38px はみ出した・2026-10-10 実測） */}
  <div className={`min-w-0 ${showPhoto?'flex-[1_1_12rem]':'flex-[1_1_16rem]'}`} aria-live="polite">
   <p className="break-words text-sm font-semibold text-content" data-testid="stored-front-title">{t(view.title,{date})}</p>
   {view.detail&&<p className={showPhoto?'sr-only':'break-words text-xs text-content-secondary'}>{t(view.detail)}</p>}
   {view.unknownReason&&<p className="text-xs text-content-tertiary">{t('storedFront.reasonCode',{code:view.unknownReason})}</p>}
   <p className="sr-only">{accountName} · {context.vehicle.plateNo}</p>
  </div>
  {view.actions.length>0&&<div className="flex flex-wrap gap-2">{buttons()}</div>}
  {zoom&&photo&&createPortal(<Modal title={t('storedFront.photo.alt')} maxWidth="max-w-3xl" onClose={()=>setZoom(false)}>
   <div className="flex flex-col gap-3 p-4">
    <div className="relative"><img src={photo} alt={t('storedFront.photo.alt')} draggable={false} className="max-h-[65vh] w-full object-contain"/>{expiryBadge}</div>
    <p className="text-sm font-semibold text-content">{t(view.title,{date})}</p>
    {view.detail&&<p className="text-sm text-content-secondary">{t(view.detail)}</p>}
    {view.actions.length>0&&<div className="flex flex-wrap gap-2">{buttons()}</div>}
    <div className="flex justify-end"><Button size="sm" variant="secondary" onClick={()=>setZoom(false)}>{t('storedFront.photo.close')}</Button></div>
   </div>
  </Modal>,document.body)}
 </section>;
}

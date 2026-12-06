import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {T4Root,T4Lang,T4Refresh,T4UpdateBand} from './T4Parts.jsx';
import {regionLabel,kanaLabel} from './fieldDataI18n.mjs';
import {isDragMove} from './boardDrag.mjs';
import {CAR_W,CAR_H,DRAG_START,t4SlotPosition,t4TruckState,t4TruckCargo} from './t4HomeLayout.mjs';

// 来場一覧 (v19 #home). Presentation only: FieldConnectedHome supplies the visits (server identity, verified card
// state, this terminal's recorded cargo) and the guarded open / create / delete actions.
const flashedVisits=new Set();
const POSITIONS='jinwa-field-home-positions-v19';
const readPositions=()=>{try{const v=JSON.parse(localStorage.getItem(POSITIONS));return v&&typeof v==='object'?v:{};}catch{return {};}};
const savePositions=value=>{try{localStorage.setItem(POSITIONS,JSON.stringify(value));}catch{/* positions stay for this visit */}};
function TruckArt(){
 return <svg width="0" height="0" style={{position:'absolute'}} aria-hidden="true"><defs><symbol id="t4-truck-art" viewBox="0 0 200 150">
  <ellipse cx="100" cy="141" rx="92" ry="6" fill="rgba(20,30,50,.14)"/>
  <rect x="8" y="112" width="182" height="9" rx="3" fill="#3a4350"/>
  <rect x="6" y="22" width="126" height="92" rx="8" fill="var(--bed)" stroke="var(--bed-d)" strokeWidth="2.5"/>
  <rect x="4" y="18" width="130" height="7" rx="3" fill="var(--bed-d)"/>
  <g stroke="var(--bed-d)" strokeWidth="1.2" opacity=".25"><line x1="48" y1="27" x2="48" y2="110"/><line x1="90" y1="27" x2="90" y2="110"/></g>
  <path d="M136 114 V54 Q136 44 146 44 H168 Q175 44 179 51 L191 74 Q194 79 194 86 V114 Z" fill="var(--cab)" stroke="var(--ink)" strokeWidth="2.5" strokeLinejoin="round"/>
  <path d="M144 52 H167 Q170 52 172 55 L183 75 H144 Z" fill="#8fc0de" stroke="var(--ink)" strokeWidth="1.5"/>
  <path d="M147 55 L156 55 L150 70 L147 70 Z" fill="#fff" opacity=".55"/>
  <line x1="142" y1="80" x2="142" y2="110" stroke="var(--ink)" strokeWidth="1.2" opacity=".5"/>
  <rect x="146" y="84" width="9" height="3" rx="1.5" fill="var(--ink)" opacity=".6"/>
  <rect x="131" y="58" width="5" height="12" rx="2" fill="var(--ink)"/>
  <rect x="186" y="88" width="7" height="9" rx="2" fill="#ffd65c" stroke="#b88a00" strokeWidth="1"/>
  <rect x="176" y="106" width="20" height="9" rx="3" fill="#59626f"/>
  <path d="M22 113 a22 22 0 0 1 44 0" fill="none" stroke="#3a4350" strokeWidth="4"/>
  <path d="M138 113 a24 24 0 0 1 48 0" fill="none" stroke="#3a4350" strokeWidth="4"/>
  <g><circle cx="44" cy="121" r="17" fill="#22272e"/><circle cx="44" cy="121" r="8.5" fill="#c9ced6"/><circle cx="44" cy="121" r="3" fill="#5b6470"/></g>
  <g><circle cx="162" cy="121" r="17" fill="#22272e"/><circle cx="162" cy="121" r="8.5" fill="#c9ced6"/><circle cx="162" cy="121" r="3" fill="#5b6470"/></g>
 </symbol></defs></svg>;
}

// Press and move 6 px to lift; the car follows the finger by a transform written once per frame and lands in one step
// where it is let go (kept inside the zone, remembered on this terminal). A tap without movement opens the visit on
// click, so the tap cannot land on the detail page drawn under the finger.
function Car({visit,locale='ja',position,zone,T,fresh,canOpen,canRemove,onOpen,onMove,onRemove,onQueryDiscard,popping=false}){
 const wrap=useRef(null),drag=useRef(null),frame=useRef(0),dragged=useRef(false);
 const [lifted,setLifted]=useState(false);
 const paint=()=>{frame.current=0;const d=drag.current;if(d?.moved&&wrap.current)wrap.current.style.transform=`translate3d(${d.dx}px,${d.dy}px,0)`;};
 const release=()=>{
  const d=drag.current;drag.current=null;if(frame.current){cancelAnimationFrame(frame.current);frame.current=0;}
  if(wrap.current)wrap.current.style.transform='';setLifted(false);
  if(d?.target.hasPointerCapture?.(d.pointerId))try{d.target.releasePointerCapture(d.pointerId);}catch{/* already gone */}
  return d;
 };
 useEffect(()=>{const key=e=>{if(e.key==='Escape'&&drag.current){dragged.current=true;release();}};window.addEventListener('keydown',key);
  return()=>{window.removeEventListener('keydown',key);if(frame.current)cancelAnimationFrame(frame.current);};},[]);
 const down=e=>{
  if(e.button>0||!e.isPrimary||e.target.closest('.t4-xbtn,[data-discard-query]'))return;
  dragged.current=false;e.currentTarget.setPointerCapture?.(e.pointerId);
  drag.current={pointerId:e.pointerId,target:e.currentTarget,x:e.clientX,y:e.clientY,dx:0,dy:0,moved:false};
 };
 const move=e=>{
  const d=drag.current;if(!d||d.pointerId!==e.pointerId)return;
  d.dx=e.clientX-d.x;d.dy=e.clientY-d.y;
  if(!d.moved&&isDragMove(d,{x:e.clientX,y:e.clientY},DRAG_START)){d.moved=true;setLifted(true);}
  if(d.moved&&!frame.current)frame.current=requestAnimationFrame(paint);
 };
 const up=e=>{
  const d=drag.current;if(!d||d.pointerId!==e.pointerId)return;
  if(!d.moved){release();return;}
  dragged.current=true;release();
  const box=zone.current,maxX=Math.max(0,(box?.clientWidth||0)-CAR_W-4),maxY=Math.max(0,(box?.scrollHeight||0)-CAR_H-4);
  onMove(visit.id,{x:Math.min(maxX,Math.max(0,position.x+d.dx)),y:Math.min(maxY,Math.max(0,position.y+d.dy))});
 };
 const cancel=e=>{if(drag.current?.pointerId===e.pointerId){dragged.current=true;release();}};
 const click=e=>{if(e.target.closest('.t4-xbtn,[data-discard-query]'))return;if(dragged.current&&e.detail!==0){dragged.current=false;return;}if(canOpen)onOpen(visit.id);};
 const {state,label,ja}=t4TruckState(visit),cargo=t4TruckCargo(visit),raw=visit.plate;
 // Plate region / kana in the screen's language (display only).
 const p={...raw,region:regionLabel(locale,raw.region),kana:kanaLabel(locale,raw.kana)};
 const words=[`${visit.callNumber}`,[p.region,p.kind,p.kana,p.number].filter(Boolean).join(' '),label||T(ja),cargo&&T(cargo)].filter(Boolean).join(' · ');
 // A car leaving the list (ended in the office, or deleted here) pops like a bubble where it stood: inert, not focusable.
 if(popping)return <div className="t4-carwrap t4-popping" data-popping-visit-id={visit.id} data-popping="true" aria-hidden="true" inert="" style={{left:position.x,top:position.y}}>
  <div className={`t4-tk t4-tk-${state} t4-c-card`}>
   <svg className="t4-tk-art" viewBox="0 0 200 150" aria-hidden="true"><use href="#t4-truck-art"/></svg>
   <div className="t4-tk-plate"><div className="t4-tk-pt"><span>{p.region||<i/>}</span><span>{p.kind||<i/>}</span></div><div className="t4-tk-pb"><span className="t4-tk-kana">{p.kana||<i/>}</span><b>{p.number}</b></div></div>
   <div className="t4-tk-state"><b>{label||T(ja)}</b>{cargo&&<span>{T(cargo)}</span>}</div>
   <span className="t4-tk-no">{visit.callNumber}</span>
  </div></div>;
 return <div ref={wrap} className={`t4-carwrap${fresh?' t4-fresh':''}${lifted?' t4-lifted':''}`} data-visit-id={visit.id} data-truck-stage={state}
  role="button" tabIndex={0} aria-label={words} aria-disabled={canOpen?undefined:'true'} style={{left:position.x,top:position.y}}
  onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onLostPointerCapture={cancel} onClick={click}
  onKeyDown={e=>{if((e.key==='Enter'||e.key===' ')&&e.target===e.currentTarget){e.preventDefault();if(canOpen)onOpen(visit.id);}}}>
  <div className={`t4-tk t4-tk-${state} t4-c-card`}>
   <svg className="t4-tk-art" viewBox="0 0 200 150" aria-hidden="true"><use href="#t4-truck-art"/></svg>
   <div className="t4-tk-plate"><div className="t4-tk-pt"><span>{p.region||<i/>}</span><span>{p.kind||<i/>}</span></div><div className="t4-tk-pb"><span className="t4-tk-kana">{p.kana||<i/>}</span><b>{p.number}</b></div></div>
   <div className="t4-tk-state"><b>{label||T(ja)}</b>{cargo&&<span>{T(cargo)}</span>}</div>
   <span className="t4-tk-no">{visit.callNumber}</span>
  </div>
  {canRemove&&<button type="button" className="t4-xbtn t4-tk-x" data-visit-remove="" aria-label={visit.removeLabel} onClick={e=>{e.stopPropagation();onRemove(visit);}}><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6L18 18M18 6L6 18" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round"/></svg></button>}
  {visit.discardQueryable&&<button type="button" className="t4-dq" data-discard-query="" onClick={e=>{e.stopPropagation();onQueryDiscard(visit);}}>{visit.discardQueryLabel}</button>}
 </div>;
}

// The bubble pop of a leaving car (transform + opacity only, 0.35 s); with reduced motion the car simply goes.
export const POP_MS=360;
export function T4Home({locale,T,onLocale,menu,visits,shift,flashVisitId,openDisabled,onCreate,createDisabled=false,onOpen,onRemove,onQueryDiscard,notices,dialog,onRefresh}){
 const zone=useRef(null),[width,setWidth]=useState(0),[positions,setPositions]=useState(readPositions);
 useLayoutEffect(()=>{const box=zone.current;if(!box)return undefined;const measure=()=>setWidth(box.clientWidth);measure();
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(measure):null;observer?.observe(box);return()=>observer?.disconnect();},[]);
 // A newly created visit pulses twice (the draft's .fresh, 2 × 1.2s) once; returning to the home later does not re-arm it.
 const [fresh,setFresh]=useState(null),freshTimer=useRef(0);
 useEffect(()=>{if(!flashVisitId||flashedVisits.has(flashVisitId))return;flashedVisits.add(flashVisitId);setFresh(flashVisitId);
  clearTimeout(freshTimer.current);freshTimer.current=setTimeout(()=>setFresh(null),2400);},[flashVisitId]);
 useEffect(()=>()=>clearTimeout(freshTimer.current),[]);
 const move=(id,at)=>setPositions(old=>{const next={...old,[id]:at};savePositions(next);return next;});
 // When a car leaves, the others stay exactly where they are (no slot shuffling) for as long as this home is on screen: the
 // cars that sat in default slots are held there in memory (nothing is saved). A new car takes the first slot nobody holds.
 const held=useRef(new Map()),last=useRef(new Map()),[ghosts,setGhosts]=useState([]);
 const savedAt=id=>{const saved=positions[id];if(!saved||!Number.isFinite(saved.x)||!Number.isFinite(saved.y))return null;
  return {x:Math.max(0,width?Math.min(saved.x,Math.max(0,width-CAR_W-4)):saved.x),y:Math.max(0,saved.y)};};
 // A car left since the last drawing: hold the others at the places they were drawn at, in this very drawing.
 {const ids=new Set(visits.map(visit=>visit.id));
  // A held car that has left frees its slot (A P2: otherwise a long day leaves holes and pushes new cars further down).
  for(const id of [...held.current.keys()])if(!ids.has(id))held.current.delete(id);
  if([...last.current.keys()].some(id=>!ids.has(id)))for(const visit of visits)
   if(!savedAt(visit.id)&&!held.current.has(visit.id)&&last.current.has(visit.id))held.current.set(visit.id,last.current.get(visit.id).at);}
 const placed=new Map();{
  const zoneWidth=width||CAR_W+48,taken=new Set([...held.current.values()].map(at=>`${at.x},${at.y}`));let k=0;
  for(const visit of visits){
   const at=savedAt(visit.id)||held.current.get(visit.id);
   if(at){placed.set(visit.id,at);continue;}
   let slot=t4SlotPosition(k,zoneWidth);while(taken.has(`${slot.x},${slot.y}`))slot=t4SlotPosition(++k,zoneWidth);
   k++;placed.set(visit.id,slot);
  }
 }
 const place=visit=>placed.get(visit.id);
 useLayoutEffect(()=>{
  const now=new Map(visits.map(visit=>[visit.id,{visit,at:placed.get(visit.id)}]));
  const gone=[...last.current.entries()].filter(([id])=>!now.has(id));
  if(gone.length){
   const reduced=typeof window!=='undefined'&&typeof window.matchMedia==='function'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
   if(!reduced)setGhosts(old=>[...old.filter(g=>!gone.some(([id])=>id===g.visit.id)),...gone.map(([id,{visit,at}])=>({key:`${id}:${Date.now()}`,visit,at}))]);
  }
  last.current=now;
 });
 useEffect(()=>{if(!ghosts.length)return undefined;const id=setTimeout(()=>setGhosts([]),POP_MS);return()=>clearTimeout(id);},[ghosts]);
 return <T4Root locale={locale} screen="home" data-field-home="true" data-home-t4="" data-open-disabled={openDisabled?'true':undefined}
  overlays={<>{notices&&<div className="t4-toasts">{notices}</div>}{dialog}</>}>
  <section className="t4-screen t4-on" id="t4-home">
   <TruckArt/>
   <div className="t4-home-head"><button type="button" className="t4-newbtn" id="t4-newbtn" data-home-new="true" disabled={createDisabled} onClick={()=>onCreate?.()}>{T('＋ 新しい来場')}</button>
    <div className="t4-hright">{shift&&<span className="t4-badge" data-shift-mode={shift.mode} title={shift.hint}>{shift.label}</span>}<T4Refresh T={T} onRefresh={onRefresh}/><T4Lang locale={locale} onLocale={onLocale}/>{menu}</div></div>
   <T4UpdateBand T={T}/>
   <div className="t4-zone"><h2>{T('来場一覧')}<span id="t4-homecount">{T(`${visits.length} 台`)}</span><span className="t4-movenote">{T('車は指で自由に動かせます')}</span></h2>
    <div className="t4-cars" id="t4-cars" ref={zone}>
     {visits.map((visit,i)=><Car key={visit.id} visit={visit} locale={locale} position={place(visit,i)} zone={zone} T={T} fresh={fresh===visit.id}
      canOpen={!visit.discardPending} canRemove={visit.removable===true&&!openDisabled} onOpen={onOpen} onMove={move} onRemove={onRemove} onQueryDiscard={onQueryDiscard}/>)}
     {ghosts.filter(g=>!visits.some(visit=>visit.id===g.visit.id)).map(g=><Car key={g.key} visit={g.visit} locale={locale} position={g.at} zone={zone} T={T} popping/>)}
    </div></div>
  </section>
 </T4Root>;
}

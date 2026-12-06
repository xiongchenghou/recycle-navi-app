import { useLocale, useT } from './Locale.jsx';
import { fieldHomeCopy } from './FieldHomeCopy.mjs';
import './FieldHomeP10.css';
import { JapanesePlate } from './JapanesePlate.jsx';
import { REMOVE_REACH, REMOVE_SIZE, ZONE_BODY_PAD, boardFit, boardGrid } from './bubbleLayout.mjs';
import { DROP_GAP, isDragMove, placeBubble, pointerDropPosition } from './boardDrag.mjs';
import { DEFAULT_SHARE, DIVIDER_HANDLE, ZONE_GAP, dragShare, isDoubleTap, keyShare, parseShare, ratioLabel, shareBounds, zoneMins, zoneWidths } from './zoneSplit.mjs';
import { callLabel, japanDate } from './visitCallNumber.mjs';
import { useBubbleSize } from './BubbleSize.jsx';
import { bubblePresentation, truckCargo, truckQuantity } from './bubblePresentation.mjs';
import { formatPlateNumber } from './plateNumber.mjs';
import { bubbleLines, bubbleTone, visitState } from './visitState.mjs';
import { CapsuleButton } from './ui/CapsuleButton.jsx';
import { ReturnPill, useSettledPress } from './ui/QuickReturn.jsx';
import { PauseIcon } from './ui/icons.jsx';
import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BubbleArrivalContext } from './BubbleArrivals.jsx';
import './BubbleBoard.css';

const PlusIcon = ({ size = 24 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>;
// × on a bubble (H2-Home): 28 px white disc on the top-right outer edge, inside a 44 × 44 hit area.
const CloseIcon = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>;
// Field view of a visit the office is working on (内場対応中): the label says it in words, the signal only adds motion.
const SignalIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="2.5"/><path d="M7.8 7.8a6 6 0 000 8.4M16.2 7.8a6 6 0 010 8.4"/><path className="c-card-signal-outer" d="M5 5a10 10 0 000 14M19 5a10 10 0 010 14"/></svg>;
// Office 対応中 (C-O1 来場 5): person mark before the label.
const PersonIcon = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0114 0"/></svg>;

// A state line that does not fit (en/vi, narrow zones) wraps to two lines; measured on a hidden
// one-line copy so the decision cannot flip-flop. The feature and cargo keep their own rows.
function useStateWraps(enabled = true) {
  const column=useRef(null),probe=useRef(null);
  const [wraps,setWraps]=useState(false);
  useLayoutEffect(()=>{
    if (!enabled) return;
    const check=()=>{if(column.current&&probe.current)setWraps(probe.current.offsetWidth>column.current.clientWidth+.5);};
    check();
    const observer=new ResizeObserver(check);
    observer.observe(column.current);observer.observe(probe.current);
    return()=>observer.disconnect();
  },[enabled]);
  return {column,probe,wraps};
}

// State line (R3-Bubble-V3): 16 px extra-bold, first line of the bubble, the parts of 「入力中 · 2 品目」 joined by a
// narrow centred dot. `paused` (H2-Quick-Board): the pause mark before 「作業途中 · N 品目」.
function StateLine({text,tone,motion,paused,probe}) {
  // The count part (「3 品目」, 「2 Mặt hàng」) stays together (no-break spaces), so a wrapped line breaks after a 「·」.
  const parts=text.split(' · ').map(part=>/^\d/.test(part)?part.replace(/ /g,'\u00A0'):part);
  return <span ref={probe} className={`c-card-state${probe?' c-card-state-probe':''}`}>
    {motion==='pulse-pending'&&<span className="c-card-pending-dot"/>}
    {paused&&<span className="c-card-paused"><PauseIcon size={14}/></span>}
    {tone==='working'&&<PersonIcon/>}
    {/* The dot is inline text glued to the part before it (U+2060) with a break chance after it (U+200B),
        so a wrapped line ends with 「·」 and never starts with it. */}
    <span className="c-card-state-text">{parts.map((part,i)=><Fragment key={i}>{part}{i<parts.length-1&&<>{'\u2060'}<span className="c-card-sep">·</span>{'\u200B'}</>}</Fragment>)}</span>
  </span>;
}

// Dragging: React renders the lift once (a single unchanged car, fixed
// position at the spot it was lifted from); after that the bubble follows the finger by a transform written
// straight to the DOM once per animation frame. Crossing zones adds no highlights, placeholders or
// React updates; the actual drop still checks the effective zone and existing business guards.
// Opening the visit is a `click`, not `pointerup`: the click then belongs to the bubble, so it cannot land
// on the detail page drawn under the finger (round-2 I1 ghost tap). The click that follows a real drag is ignored.
function VisitCard({visit,field,role,open,position,drop,remove,canRemove,pausedId,showRemovalState=false,send,queryDiscard}) {
  const t = useT();
  const drag=useRef(null),pan=useRef(null),slot=useRef(null),frame=useRef(0),dragged=useRef(false);
  const arrivals=useContext(BubbleArrivalContext);
  const event=arrivals?.events[visit.id];
  const [entering,setEntering]=useState(false);
  const flashed=useRef(null);
  // Viewport point the held bubble was lifted from; its layout box stays there and the transform moves it.
  const [lifted,setLifted]=useState(null);
  const {column,probe,wraps}=useStateWraps();
  useEffect(()=>{
    if(!event||event.expires<Date.now()||arrivals.consumed.has(event.key))return;
    arrivals.consumed.add(event.key);setEntering(true);
  },[event,arrivals?.consumed]);
  const paint=()=>{
    frame.current=0;
    const d=drag.current;
    if(d?.moved&&slot.current)slot.current.style.transform=`translate3d(${d.dx}px,${d.dy}px,0)`;
  };
  // Back to rest: nothing held, no transform. `lifted` is cleared in the same event as the drop,
  // so the bubble is drawn at its new place in one commit (no flash back to the old slot).
  const release=(cancelled=false)=>{
    const held=drag.current;
    if(held?.moved||(cancelled&&(held||pan.current)))dragged.current=true;
    drag.current=null;pan.current=null;
    if(frame.current){cancelAnimationFrame(frame.current);frame.current=0;}
    if(slot.current)slot.current.style.transform='';
    setLifted(null);
    // Clear state before releasing capture: lostpointercapture can run during this release.
    if(held?.target.hasPointerCapture(held.pointerId))try{held.target.releasePointerCapture(held.pointerId);}catch{/* The pointer or card may already be gone. */}
  };
  const releaseRef=useRef(release);releaseRef.current=release;
  useEffect(()=>{
    const cancel=e=>{if(e.key==='Escape'&&(drag.current||pan.current))releaseRef.current(true);};
    window.addEventListener('keydown',cancel);
    // Unmounted while held (the visit changed zone / status from outside, e.g. the office took it over):
    // the same release as pointercancel, so no lifted car or pending frame stays behind.
    return()=>{window.removeEventListener('keydown',cancel);if(drag.current||pan.current)releaseRef.current(true);else if(frame.current)cancelAnimationFrame(frame.current);};
  },[]);
  const display=bubblePresentation(visit,field);
  const pointerDown=e=>{
    if(e.button!==0||!e.isPrimary||drag.current)return;
    dragged.current=false;
    if(field&&(e.pointerType==='touch'||e.pointerType==='pen')&&!e.target.closest('[data-card-drag-handle]')){
      // The body belongs to native vertical pan/pinch. Observe only to suppress a swipe's click.
      pan.current={pointerId:e.pointerId,x:e.clientX,y:e.clientY};return;
    }
    // The layout box (not the arrival animation's moving frame): canvas origin + this bubble's position.
    const canvasRect=slot.current.offsetParent.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current={pointerId:e.pointerId,target:e.currentTarget,x:e.clientX,y:e.clientY,left:canvasRect.left+position.x,top:canvasRect.top+position.y,dx:0,dy:0,moved:false};
  };
  const pointerMove=e=>{
    const p=pan.current;
    if(p?.pointerId===e.pointerId){if(isDragMove(p,{x:e.clientX,y:e.clientY}))dragged.current=true;return;}
    const d=drag.current;if(!d||d.pointerId!==e.pointerId)return;
    if(!d.moved){
      if(!isDragMove(d,{x:e.clientX,y:e.clientY}))return;
      d.moved=true;setEntering(false);setLifted({left:d.left,top:d.top});
    }
    d.dx=e.clientX-d.x;d.dy=e.clientY-d.y;
    if(!frame.current)frame.current=requestAnimationFrame(paint);
  };
  const pointerUp=e=>{
    if(pan.current?.pointerId===e.pointerId){pan.current=null;return;}
    const d=drag.current;
    if(!d||d.pointerId!==e.pointerId)return;
    if(!d.moved){release();return;} // Body taps open on click; the explicit grip's click is inert.
    dragged.current=true;
    const topLeft=pointerDropPosition(d,{x:e.clientX,y:e.clientY});
    release();
    drop(visit,{x:e.clientX,y:e.clientY},topLeft);
  };
  // Keyboard activation (detail 0) always opens; a pointer click right after a drag does not.
  const click=e=>{
    if(dragged.current&&e.detail!==0){dragged.current=false;return;}
    if(e.target.closest('[data-card-drag-handle]'))return;
    open(visit.id);
  };
  const pointerCancel=e=>{if(drag.current?.pointerId===e.pointerId||pan.current?.pointerId===e.pointerId)release(true);};
  const serial=formatPlateNumber(visit.plate.number);
  const plateWords=[visit.plate.region,visit.plate.kind,visit.plate.kana,serial||t('車号 未入力')].filter(Boolean).join(' ');
  const removeLabel=visit.removeLabel|| (serial?`${serial} の来場を取り消す`:'来場を取り消す');
  const tone=visitState(visit,role).tone;
  const lines=bubbleLines(visit,role,japanDate(),{pausedId});
  const state=t(lines.state);
  const cargo=truckCargo(visit,field);
  const cargoWords=cargo.hidden?'':cargo.row?`${t(cargo.row.name)} ${truckQuantity(cargo.row,visit.connected)} ${t(cargo.row.unit)}`:t('未入力');
  const removable=canRemove(visit);
  const locale=useLocale().locale;
  const homeWords=fieldHomeCopy[locale]||fieldHomeCopy.ja;
  // Lift the original car, without leaving a duplicate or a placeholder behind.
  return <>
    <div ref={slot} data-visit-id={visit.id} data-in-progress={lines.inProgress?'true':undefined} data-tone={bubbleTone(visit,role)} className={`c-card-slot ${entering?'c-card-entering':''} ${lifted?'c-card-dragging':''}`} onAnimationEnd={()=>setEntering(false)} style={lifted?{position:'fixed',left:lifted.left,top:lifted.top,zIndex:90}:{left:position.x,top:position.y}}>
      <button type="button" className="c-card" data-touch-drag={field?'handle':undefined} data-motion={display.motion||undefined} aria-label={[t(callLabel(visit)),plateWords,state,lines.feature&&t(lines.feature),cargoWords].filter(Boolean).join(' · ')} title={[state,lines.feature&&t(lines.feature),cargoWords].filter(Boolean).join(' · ')}
        onClick={click} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerCancel} onLostPointerCapture={pointerCancel}>
        <span className="c-truck-cab" aria-hidden="true"><span className="c-truck-window"/><span className="c-truck-handle"/></span>
        {field&&<span className="c-card-drag-handle" data-card-drag-handle="" aria-hidden="true" title={homeWords.move}><span className="c-card-drag-grip"/></span>}
        <span className="c-truck-chassis" aria-hidden="true"/>
        <span className="c-truck-wheel c-truck-wheel-rear" aria-hidden="true"/>
        <span className="c-truck-wheel c-truck-wheel-front" aria-hidden="true"/>
        {/* Call number = red unread badge on the top-left outer edge (B9 option B); 来場 N stays in the aria-label. */}
        <span className="c-card-badges" aria-hidden="true"><span className="c-card-badge c-num">{visit.callNumber}</span>{lines.date&&<span className="c-card-date c-num">{lines.date}</span>}</span>
        {/* Field view of 内場対応中: the moving signal sits in the bubble's top-right corner, outside the text, so the
            long 「内場対応中 · 閲覧のみ」 keeps its one line (such a bubble never has a ×). */}
        {display.motion==='pulse-working'&&<span className="c-card-signal" aria-hidden="true"><SignalIcon/></span>}
        {/* Same visit and grid, simplified truck silhouette. The familiar Japanese plate remains the largest text. */}
        <JapanesePlate plate={visit.plate} size="bubble"/>
        <span ref={column} className="c-card-text" data-wrap={wraps?'':undefined} aria-hidden="true">
          <StateLine text={state} tone={tone} motion={display.motion} paused={lines.paused}/>
          {lines.feature&&<span className="c-card-feature">{t(lines.feature)}</span>}
          <StateLine text={state} tone={tone} motion={display.motion} paused={lines.paused} probe={probe}/>
          {!cargo.hidden&&<span className="c-truck-cargo">
            <span className="c-truck-item">{cargo.row?t(cargo.row.name):t('未入力')}</span>
            {cargo.row&&<span className="c-truck-quantity c-num">{truckQuantity(cargo.row,visit.connected)} <small>{t(cargo.row.unit)}</small></span>}
            {cargo.more>0&&<span className="c-truck-more c-num">+{cargo.more}</span>}
          </span>}
        </span>
      </button>
      {send&&visit.sendable===true&&<button type="button" className="c-card-send" data-send-visit={visit.id} onClick={()=>send(visit.id)}>{homeWords.send}</button>}
      {queryDiscard&&visit.discardQueryable&&<button type="button" className="c-card-discard-query" onClick={()=>queryDiscard(visit)}>{visit.discardQueryLabel}</button>}
      {(removable||showRemovalState)&&<button type="button" className="c-card-remove" disabled={!removable} title={!removable?homeWords.unavailable:undefined} aria-label={t(removeLabel)} onClick={()=>removable&&remove(visit)}><span className="c-card-remove-disc"><CloseIcon/></span></button>}
    </div>
  </>;
}

function BoardCanvas({group,positions,move,open,removeBubble,canRemoveBubble,field,role,requestTransfer,pausedId,fit,report,showRemovalState=false,send,queryDiscard,sendRowHeight=0}) {
  const t = useT();
  const {size,revision}=useBubbleSize();
  const body=useRef(null),canvas=useRef(null);
  const [bounds,setBounds]=useState({width:0,height:0});
  useEffect(()=>{
    const observer=new ResizeObserver(([entry])=>{const next={width:entry.contentRect.width,height:entry.contentRect.height};setBounds(next);report(group.key,next);});
    observer.observe(body.current);return()=>observer.disconnect();
  },[group.key,report]);
  const waiting=group.key==='waiting';
  const {columns,gap,inset,card,scale}=boardGrid(bounds.width,waiting,size,fit);
  const rows=Math.ceil(group.items.length/columns);
  // Connected FIELD sends sit below the unchanged car body. Reserve their full row
  // in placement/drop collision boxes too; ordinary P10/demo callers retain the original footprint.
  const footprintHeight=card.height+sendRowHeight;
  // Cards are laid out inside the insets (badge room above and on the left); the canvas starts there.
  const area={width:Math.max(0,bounds.width-inset.left-inset.right),height:Math.max(bounds.height-inset.top,rows?rows*footprintHeight+(rows-1)*gap.y:0)};
  const box={width:card.width,height:footprintHeight};
  const key=b=>`${size}-${revision}-${Math.round(bounds.width)}-${fit}-${group.key}-${b.id}-${b.workflowHistory?.length||0}`;
  const placed=[];
  const layout=group.items.map((visit,index)=>{
    const fallback={x:(index%columns)*(card.width+gap.x),y:Math.floor(index/columns)*(footprintHeight+gap.y)};
    const point=placeBubble(positions[key(visit)]||fallback,area,box,placed,DROP_GAP)||fallback;
    placed.push({...point,...box,id:visit.id});return {visit,point};
  });
  const drop=(visit,pointer,topLeft)=>{
    const board=canvas.current.closest('.c-board');
    const target=[...board.querySelectorAll('[data-drop-zone]')].find(el=>{const r=el.getBoundingClientRect();return pointer.x>=r.left&&pointer.x<=r.right&&pointer.y>=r.top&&pointer.y<=r.bottom;});
    if(!target)return;
    if(target&&target.dataset.dropZone!==group.key){requestTransfer?.(visit.id,target.dataset.dropZone);return;}
    const r=canvas.current.getBoundingClientRect();
    // D6: exactly where it was let go (clamped to the zone), or the smallest step away from a neighbour.
    const point=placeBubble({x:topLeft.x-r.left,y:topLeft.y-r.top},area,box,placed.filter(p=>p.id!==visit.id),DROP_GAP);
    if(point)move(key(visit),point);
  };
  const empty=!group.items.length;
  return <div ref={body} className="c-zone-body">
    <div ref={canvas} className="c-zone-canvas" style={{height:area.height,marginTop:inset.top,marginLeft:inset.left,'--card-w':`${card.width}px`,'--card-h':`${card.height}px`,'--card-scale':scale}}>
      {empty&&<p className="c-zone-empty">{t(waiting?'内場へ送ると、ここに移ります':'新しい来場から始めます')}</p>}
      {bounds.width>0&&layout.map(({visit,point})=><VisitCard key={visit.id} visit={visit} field={field} role={role} open={open} position={point} drop={drop} remove={removeBubble} canRemove={canRemoveBubble} pausedId={pausedId} showRemovalState={showRemovalState} send={send} queryDiscard={queryDiscard}/>)}
    </div>
  </div>;
}

// Header row shared by the board and the no-visits screen. The menu button itself is the
// floating Navigation toggle; the empty third column keeps the title centred under it.
// On the board the title is for screen readers only (H2-Home draws no title); C-S0 shows it.
// `quickReturn` (H2-Quick-Board): the return pill stays in the top centre until it is used.
function BoardHeader({create,quickReturn,shiftMode}) {
  const t = useT(),{locale}=useLocale(),words=fieldHomeCopy[locale]||fieldHomeCopy.ja;
  const shiftLabel=shiftMode==='TEST'?words.shiftTest:shiftMode==='LIVE'?words.shiftLive:null;
  const shiftHint=shiftMode==='TEST'?words.shiftTestHint:shiftMode==='LIVE'?words.shiftLiveHint:null;
  // Field only, and only while a return point exists: then V1's pill and this button hand the same spot back
  // and forth. The office board has no pill, so its 新しい来場 is never guarded.
  const createPress=useSettledPress(create,Boolean(quickReturn));
  return <header className="c-board-head">
    {create?<CapsuleButton variant="primary" size={56} className="c-board-new" icon={<PlusIcon size={22}/>} onClick={createPress}>{t('新しい来場')}</CapsuleButton>:<span aria-hidden="true"/>}
    <h1>{t('作業一覧')}</h1>
    {quickReturn&&<ReturnPill className="c-board-return" back={quickReturn} onClick={quickReturn.go}/>}
    {(shiftMode==='TEST'||shiftMode==='LIVE')&&<span className="c-board-shift" data-shift-mode={shiftMode} role="status" title={shiftHint} aria-label={`${shiftLabel} · ${shiftHint}`}>{shiftLabel}</span>}
    <span className="c-board-menu-slot" aria-hidden="true"/>
  </header>;
}

function Zone({group,children}) {
  const t = useT();
  return <section data-drop-zone={group.key} className="c-zone" aria-label={t(group.title)}>
    <div className="c-zone-head"><h2>{t(group.title)}</h2><span className="c-zone-count c-num">{group.items.length}</span></div>
    {children}
  </section>;
}

// Zone divider (H2-Home-Resize, D1 free drag). The ratio is this person's, on this device only
// (like personal bubble positions): localStorage per role, every access guarded so the board still
// renders at 3 : 2 when storage is unavailable. All clamp / snap / ratio math is in zoneSplit.mjs.
const splitKey=role=>`bubble-zone-split-v1:${role}`;
function readSplit(role){try{return parseShare(localStorage.getItem(splitKey(role)));}catch{return DEFAULT_SHARE;}}
function writeSplit(role,share){try{localStorage.setItem(splitKey(role),String(share));}catch{/* The ratio stays for this session only. */}}
function useZoneSplit(role,size) {
  const row=useRef(null),held=useRef(null),lastTap=useRef(null);
  const [stored,setStored]=useState(()=>({role,share:readSplit(role)}));
  const [total,setTotal]=useState(0);
  const [resizing,setResizing]=useState(false);
  useEffect(()=>{
    const observer=new ResizeObserver(([entry])=>setTotal(Math.max(0,entry.contentRect.width-ZONE_GAP)));
    observer.observe(row.current);return()=>observer.disconnect();
  },[]);
  // Switching role (field ⇄ office) reads that role's own ratio.
  const share=stored.role===role?stored.share:readSplit(role);
  if(stored.role!==role)setStored({role,share});
  const mins=zoneMins(size);
  const widths=zoneWidths(share,total,mins);
  const bounds=total>0?shareBounds(total,mins):{min:0,max:100};
  const commit=next=>{setStored({role,share:next});writeSplit(role,next);};
  const reset=()=>commit(DEFAULT_SHARE);
  const handle={
    onPointerDown:e=>{
      if(e.button!==0)return;
      e.preventDefault();e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      held.current={x:e.clientX,y:e.clientY,start:widths.share,share:widths.share,moved:false};
      setResizing(true);
    },
    onPointerMove:e=>{
      const h=held.current;if(!h)return;
      if(!h.moved&&Math.abs(e.clientX-h.x)<4)return;
      h.moved=true;h.share=dragShare(h.start,e.clientX-h.x,total,mins);
      setStored({role,share:h.share});
    },
    onPointerUp:e=>{
      const h=held.current;held.current=null;setResizing(false);
      if(!h)return;
      if(h.moved){lastTap.current=null;commit(h.share);return;}
      const tap={t:e.timeStamp,x:e.clientX,y:e.clientY};
      if(isDoubleTap(lastTap.current,tap)){lastTap.current=null;reset();}else lastTap.current=tap;
    },
    // Cancelled by the system (or Esc): back to where the drag started, nothing stored.
    onPointerCancel:()=>{const h=held.current;held.current=null;setResizing(false);if(h)setStored({role,share:h.start});},
    onLostPointerCapture:()=>{const h=held.current;held.current=null;setResizing(false);if(h?.moved)commit(h.share);},
    onKeyDown:e=>{
      if(e.key==='Escape'&&held.current){const h=held.current;held.current=null;setResizing(false);setStored({role,share:h.start});return;}
      const next=keyShare(widths.share,e.key,total,mins);
      if(next===null)return;
      e.preventDefault();commit(next);
    },
  };
  const measured=total>0;
  return {
    row,handle,resizing,measured,
    columns:measured?`minmax(0,${widths.left}fr) minmax(0,${widths.right}fr)`:`minmax(0,${share}fr) minmax(0,${100-share}fr)`,
    x:widths.left+ZONE_GAP/2,
    defaultX:zoneWidths(DEFAULT_SHARE,total,mins).left+ZONE_GAP/2,
    aria:{now:Math.round(widths.share),min:Math.round(bounds.min),max:Math.round(bounds.max),text:ratioLabel(widths.share)},
  };
}

// Grab handle in the zone-header band of the 16 px gap (DIVIDER_HANDLE, 44 × 44: no bubble × can reach it);
// a thin line runs the full height so the split stays visible. A small white bar at rest, a blue grip with the
// live ratio and the 既定 mark while held. Double-tap / double-click = back to 3 : 2.
function ZoneDivider({split}) {
  const t = useT();
  if(!split.measured)return null;
  return <>
    <div role="separator" tabIndex={0} aria-orientation="vertical" aria-label={t('作業区と内場区の幅')} aria-valuenow={split.aria.now} aria-valuemin={split.aria.min} aria-valuemax={split.aria.max} aria-valuetext={split.aria.text}
      className="c-zone-divider" style={{left:split.x,top:DIVIDER_HANDLE.top,width:DIVIDER_HANDLE.width,height:DIVIDER_HANDLE.height,marginLeft:-DIVIDER_HANDLE.width/2}} {...split.handle}>
      <span className="c-zone-divider-grip" aria-hidden="true"><i/><i/><i/></span>
    </div>
    <div className="c-zone-divider-line" aria-hidden="true" style={{left:split.x}}/>
    {split.resizing&&<>
      <div className="c-zone-divider-label" aria-hidden="true" style={{left:split.x}}><span className="c-num">{split.aria.text}</span><span>{t('離すと この幅で固定')}</span></div>
      <div className="c-zone-divider-default" aria-hidden="true" style={{left:split.defaultX}}><i/><span>{t('既定')} <span className="c-num">3 : 2</span></span></div>
    </>}
  </>;
}

// The × reach / size and the zone body padding the layout math assumes (bubbleLayout.mjs) are what the CSS draws:
// BubbleBoard.css reads them from these custom properties, so the layout tests guard the real geometry (M3).
const boardGeometry={'--remove-reach-top':REMOVE_REACH.top,'--remove-reach-right':REMOVE_REACH.right,'--remove-size':REMOVE_SIZE,'--zone-body-pad-top':ZONE_BODY_PAD.top,'--zone-body-pad-right':ZONE_BODY_PAD.right};

export function BubbleBoard({actionError,bubbles,open,create,positions,setPositions,removeBubble,canRemoveBubble,requestTransfer,field=false,quickReturn}) {
  const t = useT();
  const board=useRef(null);
  const move=(id,point)=>setPositions(old=>({...old,[id]:point}));
  const role=field?'field':'office';
  const {size}=useBubbleSize();
  const split=useZoneSplit(role,size);
  // Zone body sizes as measured by each canvas → one board fit (bubbleLayout.boardFit) for both zones, so a roomier
  // screen grows every bubble alike (R3-Bubble-V3-1180) and both zones keep the same bubble height.
  const [bodies,setBodies]=useState({});
  const report=useCallback((key,next)=>setBodies(old=>old[key]?.width===next.width&&old[key]?.height===next.height?old:{...old,[key]:next}),[]);
  const fit=boardFit([{width:bodies.work?.width,waiting:false},{width:bodies.waiting?.width,waiting:true}],Math.min(bodies.work?.height??0,bodies.waiting?.height??0),size);
  const groups=[{key:'work',title:'現場作業中',items:bubbles.filter(b=>b.status!=='内場待ち'&&b.status!=='現場完了').sort((a,b)=>Number(b.status==='要修正')-Number(a.status==='要修正'))},{key:'waiting',title:field?'内場待ち':'受付・対応',items:bubbles.filter(b=>b.status==='内場待ち')}];
  return <main ref={board} className="c-board" style={boardGeometry}>
    <BoardHeader create={create} quickReturn={quickReturn}/>
    {actionError&&<p className="c-board-error" role="alert">{t(actionError)}</p>}
    <div ref={split.row} className="c-board-zones" data-resizing={split.resizing?'':undefined} style={{gridTemplateColumns:split.columns,columnGap:ZONE_GAP}}>{groups.map(group=><Zone key={group.key} group={group}>
      <BoardCanvas field={field} role={role} group={group} positions={positions} move={move} open={open} removeBubble={removeBubble} canRemoveBubble={canRemoveBubble} requestTransfer={requestTransfer} pausedId={quickReturn?.pausedId} fit={fit} report={report}/>
    </Zone>)}
      <ZoneDivider split={split}/>
    </div>
  </main>;
}

// C-S0: nothing on the board yet.
export function NoVisits({create}) {
  const t = useT();
  return <main className="c-board c-no-visits">
    <BoardHeader/>
    <div className="c-no-visits-tray">
      <section className="c-no-visits-card" aria-labelledby="no-visits-title">
        <span className="c-no-visits-icon" aria-hidden="true"><svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 6.5h11v9h-11z"/><path d="M13.5 9.5h4l3 3.2v2.8h-7"/><circle cx="6.5" cy="16.8" r="1.8"/><circle cx="17" cy="16.8" r="1.8"/></svg></span>
        <h2 id="no-visits-title">{t('作業中の来場はありません')}</h2>
        <p>{t('新しい来場から始めます')}</p>
        <CapsuleButton variant="primary" size={64} className="c-no-visits-new" icon={<PlusIcon/>} onClick={create}>{t('新しい来場')}</CapsuleButton>
      </section>
    </div>
  </main>;
}

// P10 is one visual queue. The original cards/canvas own all pointer handling;
// status, permissions, raw drafts and cancellation remain in the original parent.
export function FieldHomeP10({actionError,bubbles,open,create,positions,setPositions,removeBubble,canRemoveBubble,requestTransfer,quickReturn,recovery,showRemovalState=true,sendVisit,queryDiscard,shiftMode,sendRowHeight=0}) {
  const t=useT(),{locale}=useLocale(),words=fieldHomeCopy[locale]||fieldHomeCopy.ja;
  const report=useCallback(()=>{},[]);
  const move=(id,point)=>setPositions(old=>({...old,[id]:point}));
  const group={key:'work',items:bubbles.filter(b=>!b.archived&&b.status!=='現場完了').sort((a,b)=>Number(b.status==='要修正')-Number(a.status==='要修正'))};
  const canRecover=recovery?.enabled===true&&typeof recovery.open==='function';
  return <main className="c-board" data-home-p10="" style={boardGeometry}>
    <BoardHeader create={create} quickReturn={quickReturn} shiftMode={shiftMode}/>
    {actionError&&<p className="c-board-error" role="alert">{t(actionError)}</p>}
    <section className="c-zone c-p10-zone" data-drop-zone="work" aria-label={t('作業一覧')}>
      <div className="c-zone-head"><h2>{t('作業一覧')}</h2><span className="c-zone-count c-num">{group.items.length}</span><span className="c-p10-move-note">{words.move}</span>
       {recovery?.count>0&&<button type="button" className="c-p10-recover" disabled={!canRecover} title={!canRecover?words.restoreGap:undefined} onClick={()=>canRecover&&recovery.open()}>{words.cancelled} {recovery.count}</button>}
      </div>
      <BoardCanvas group={group} positions={positions} move={move} open={open} removeBubble={removeBubble} canRemoveBubble={canRemoveBubble} requestTransfer={requestTransfer} pausedId={quickReturn?.pausedId} field role="field" fit={1} report={report} showRemovalState={showRemovalState} send={sendVisit} queryDiscard={queryDiscard} sendRowHeight={sendRowHeight}/>
    </section>
    {recovery?.count>0&&!canRecover&&<p className="c-p10-recovery-note">{words.restoreGap}</p>}
  </main>;
}

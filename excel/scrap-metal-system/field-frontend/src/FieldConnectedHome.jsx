import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useListReachability } from './listReachability.mjs';
import { T4Home } from './T4Home.jsx';
import { T4Dialog, t4Text } from './T4Parts.jsx';
import { fieldHomeCopy, fieldOfflineNewCarCopy as offlineCopy } from './FieldHomeCopy.mjs';
import { workSummariesToVisits } from './fieldViewModels.mjs';
import { homeLoadAction } from './fieldHomeLoad.mjs';
import { readCardSummaries, readInProgress } from './fieldCardSummary.mjs';
import { readPendingWorkDiscards } from './fieldWorkDiscardStorage.mjs';
import { fieldDiscardCopy, workDiscardMessage } from './fieldWorkDiscardCopy.mjs';

const copy = {
  ja: { emptyHint: '車が来たら「新しい来場」を押してください', emptyNew: '新しい来場', openFailed: '作業を表示できません。もう一度お試しください。', listFailed: '作業一覧を取得できません。', retry: '再取得', statusFailed:'一部の作業の状態を確認できません。作業を開くか、再取得してください。', statusRetry:'状態を再取得', stages:{working:'現場作業中',sent:'内場へ送信済み',office:'内場対応中 · 閲覧のみ',checking:'状態確認中',unavailable:'状態未確認'} },
  zh: { emptyHint: '车来了就按「新来场」', emptyNew: '新来场', openFailed: '无法显示该作业，请重试。', listFailed: '无法取得作业列表。', retry: '重新读取', statusFailed:'无法确认部分作业的状态。可打开作业或重新读取。', statusRetry:'重新读取状态', stages:{working:'现场作业中',sent:'已送内场',office:'内场办理中 · 只读',checking:'正在确认状态',unavailable:'状态未确认'} },
  en: { emptyHint: 'When a car arrives, press “New visit”', emptyNew: 'New visit', openFailed: 'Could not open this work. Try again.', listFailed: 'Could not load the work list.', retry: 'Retry', statusFailed:'Some work statuses could not be confirmed. Open the work or retry.', statusRetry:'Retry status', stages:{working:'Field work',sent:'Sent to office',office:'Office processing · Read only',checking:'Checking status',unavailable:'Status unconfirmed'} },
  vi: { emptyHint: 'Khi xe đến, hãy bấm “Lượt xe mới”', emptyNew: 'Lượt xe mới', openFailed: 'Không mở được công việc này. Hãy thử lại.', listFailed: 'Không tải được danh sách công việc.', retry: 'Tải lại', statusFailed:'Chưa xác nhận được trạng thái một số công việc. Mở công việc hoặc tải lại.', statusRetry:'Tải lại trạng thái', stages:{working:'Đang làm tại bãi',sent:'Đã gửi văn phòng',office:'Văn phòng đang xử lý · Chỉ xem',checking:'Đang kiểm tra trạng thái',unavailable:'Chưa xác nhận trạng thái'} },
};
const run = (controller, method) => { try { Promise.resolve(controller[method]()).catch(() => {}); } catch { /* the receiver publishes the safe failure state */ } };
const emptyCards=Object.freeze({byWork:Object.freeze({})});
// A visit ended elsewhere (PC / an administrator) while its detail was open: said once on the list the person is sent back to.
export const visitEndedCopy={
 ja:n=>`車番 ${n} の来場は内場で終了しました。来場一覧に戻りました。`,
 zh:n=>`车番 ${n} 的来场已由内场结束，已回到来场一览。`,
 en:n=>`Arrival ${n} was ended by the office. You are back on the arrival list.`,
 vi:n=>`Lượt xe ${n} đã được văn phòng kết thúc. Đã quay lại danh sách lượt xe.`,
};
const closeCopy={ja:'閉じる',zh:'关闭',en:'Close',vi:'Đóng'};
// The home re-reads the work list at the same rhythm as an open work's view (fieldWorkPolling: 1 s), only while the page is
// visible and the browser online, so a car ended elsewhere leaves within seconds. Status lines fold away after a while.
export { LIST_REACHABILITY_REFRESH_MS as HOME_LIST_REFRESH_MS } from './listReachability.mjs';
export const HOME_NOTICE_MS=8000;

// Connected cards preserve the server identity. Deletion is offered only by a
// qualified native controller and is confirmed by its final trusted snapshot.
export function FieldConnectedHome({ controller, locale = 'ja', onLocale, menu = null, onOpenWork, onCreate, openDisabled = false, currentWorkId = null, pendingSubmitWorkId = null, shiftMode = null, flashVisitId = null, discardControllerFactory, discardStorage, endedVisit = null, onEndedSeen, reachability = null }) {
  const state = useSyncExternalStore(listener => controller.subscribe(listener), () => controller.getSnapshot(), () => controller.getSnapshot());
  const cardController=controller.getCardStatusController?.()||null;
  const cardState=useSyncExternalStore(listener=>cardController?.subscribe(listener)||(()=>{}),()=>cardController?.getSnapshot()||emptyCards,()=>cardController?.getSnapshot()||emptyCards);
  const t = copy[locale] || copy.ja;
  const [openError, setOpenError] = useState(false);
  const discards = useRef(new Map());
  const [deleteRevision, setDeleteRevision] = useState(0);
  const [deleteAsk, setDeleteAsk] = useState(null);
  const [deleteNotice, setDeleteNotice] = useState('');
  const deleteWords = fieldDiscardCopy[locale] || fieldDiscardCopy.ja;
  const hasDiscard = typeof discardControllerFactory === 'function';
  const discardIndex = useMemo(() => {
    if (!hasDiscard) return {items:[], failed:false};
    try { return {items:readPendingWorkDiscards(discardStorage), failed:false}; }
    catch { return {items:[], failed:true}; }
  }, [hasDiscard, discardStorage, state.items, deleteRevision]);
  const boardItems = useMemo(() => {
    const pending = new Map(discardIndex.items.map(item => [item.workId, item]));
    const known = new Set(state.items.map(item => item.workId));
    return [...state.items.map(item => pending.get(item.workId) || item), ...discardIndex.items.filter(item => !known.has(item.workId))]
      .filter(item => discards.current.get(item.workId)?.getSnapshot().status !== 'deleted');
  }, [state.items, discardIndex, deleteRevision]);
  useEffect(() => {
    if (!hasDiscard) return;
    const unsubs = [];
    for (const summary of boardItems) {
      let c; try { c = discardControllerFactory(summary); } catch { continue; }
      if (!c) continue;
      discards.current.set(summary.workId, c);
      unsubs.push(c.subscribe(() => setDeleteRevision(n => n + 1)));
      Promise.resolve(c.refreshEligibility(summary)).catch(() => {});
    }
    return () => { for (const unsub of unsubs) unsub(); };
  }, [hasDiscard, discardControllerFactory, discardStorage, state.items]);
  // The connection is gone (browser offline, an unreachable backend, a failed list read — latched until a read answers): then no
  // new car and no delete, that car is made by the office (大王 2026-10-19). The answer is shared with the new-car page when the
  // parent passes it (FieldConnectionEntry), so leaving one screen for the other does not forget a cut (#993 Codex P1).
  const ownReach = useListReachability(reachability ? null : controller);
  // A new car needs a backend that has answered: cut (offline, with the notice) or not yet answered (no notice).
  const { offline, writable } = reachability || ownReach;
  const flight = useRef(false);
  useEffect(() => { if (offline) setDeleteAsk(null); }, [offline]);
  // Status lines (a refusal to delete, a delete result, a visit ended elsewhere) can be closed, and fold away by themselves.
  const [closedNotices, setClosedNotices] = useState(() => new Set());
  const closeNotice = key => setClosedNotices(previous => { const next = new Set(previous); next.add(key); return next; });
  const shownAt = useRef(new Map());
  const [, setNoticeTick] = useState(0);
  const action = homeLoadAction(state);
  useEffect(() => { if (action) run(controller, action); }, [controller, action, state.items.length]);
  const statusItems=useMemo(()=>boardItems.filter(item=>item.lifecycle!=='final'),[boardItems]);
  const readStatus=method=>{try{Promise.resolve(cardController?.[method](statusItems)).catch(()=>{});}catch{/* Card evidence exposes a retry; opening a work stays available. */}};
  useEffect(()=>{if(cardController)try{Promise.resolve(cardController.load(statusItems)).catch(()=>{});}catch{/* The receiver owns sanitized failure evidence. */}},[cardController,statusItems]);
  const cargoByWork = useMemo(() => readCardSummaries(), [state.items, cardState]);
  const inProgressByWork = useMemo(() => readInProgress(), [state.items, cardState]);
  // A send whose local settlement is unfinished cannot reuse an older "weighing" card.
  // Keep the car openable for recovery without claiming sent or offering another send.
  const cardStates=useMemo(()=>pendingSubmitWorkId?{...cardState.byWork,[pendingSubmitWorkId]:{status:'loading'}}:cardState.byWork,[cardState,pendingSubmitWorkId]);
  const visits = useMemo(() => workSummariesToVisits(boardItems, { cardStates, cargoByWork, inProgressByWork,stageWords:t.stages }).map(visit => {
    const c=discards.current.get(visit.id), s=c?.getSnapshot();
    const pending=boardItems.find(item=>item.workId===visit.id)?.discardPending===true||c?.hasPending()===true;
    return {...visit, ...(pending?{status:'現場作業中',evidenceStatus:'checking',fieldStageLabel:t.stages.checking,inProgress:false}:{}), discardPending:pending,
      discardQueryable:c?.hasPending()===true&&['unknown','blocked'].includes(s?.status),
      removable:!offline&&s?.eligible===true&&!c.hasPending()&&!discardIndex.failed,
      removeLabel:deleteWords.remove(visit.plate.number), discardQueryLabel:deleteWords.query};
  }), [boardItems, cardStates, cargoByWork, inProgressByWork,t, deleteWords, deleteRevision, discardIndex.failed, offline]);
  const byId = useMemo(() => new Map(boardItems.map(item => [item.workId, item])), [boardItems]);
  const open = async id => {
    const summary = byId.get(id);
    if (!summary || summary.discardPending || discards.current.get(id)?.hasPending() || (openDisabled && id !== currentWorkId) || flight.current || typeof onOpenWork !== 'function') return;
    flight.current = true; setOpenError(false);
    try { await onOpenWork(summary); } catch { setOpenError(true); } finally { flight.current = false; }
  };
  const failed = state.status === 'error' || state.error !== null;
  const cardFailed=statusItems.some(item=>cardState.byWork[item.workId]?.status==='error');
  const discard = async (id, queryOnly=false) => {
    const c=discards.current.get(id);
    if (!c || flight.current || (!queryOnly&&(offline||openDisabled||discardIndex.failed||c.getSnapshot().eligible!==true))) return;
    flight.current=true; setDeleteAsk(null); setDeleteNotice('');
    try { if (queryOnly) await c.queryPending(); else await c.discard(); }
    catch { /* The original and safe failure state remain in the controller. */ }
    finally {
      const s=c.getSnapshot();
      setDeleteNotice(s.status==='deleted'?deleteWords.deleted:workDiscardMessage(locale,s));
      setDeleteRevision(n=>n+1);
      if (s.status==='deleted') { try { await controller.loadFirst(); } catch { /* List failure remains independently visible. */ } }
      flight.current=false;
    }
  };
  const T=text=>t4Text(locale,text);
  const closeLabel=closeCopy[locale]||closeCopy.ja;
  // One line per key; the key changes with the message, so a new refusal shows again.
  const noticeLines=[
    ...(endedVisit?[{key:`ended:${endedVisit.workId}:${endedVisit.at}`,text:(visitEndedCopy[locale]||visitEndedCopy.ja)(endedVisit.number),data:{'data-visit-ended':''},onClose:()=>onEndedSeen?.()}]:[]),
    ...(deleteNotice?[{key:`delete:${deleteNotice}`,text:deleteNotice,data:{'data-discard-notice':''}}]:[]),
    // 「内場で伝票タブが作成済み」は内場が受け取った普通の状態: 誰も削除を押していないのに全車へ出すと、来場一覧が毎回
    // 「削除できません」で埋まる（2026-10-13 DT3 実測）。その車の削除を開いたときだけ言う（削除釦はもともと出ない）。異常の理由は従来どおり出す。
    ...boardItems.flatMap(item=>{const s=discards.current.get(item.workId)?.getSnapshot(),message=workDiscardMessage(locale,s||{});
      return ['FIELD_DISCARD_ELIGIBILITY_FAILED','FIELD_PC_TAB_CREATED','FIELD_LEGACY_HISTORY_UNPROVEN','FIELD_VERSION_CONFLICT'].includes(s?.error)&&message!==deleteNotice
        &&(s.error!=='FIELD_PC_TAB_CREATED'||item.workId===deleteAsk?.id)
        ?[{key:`refused:${item.workId}:${s.error}`,text:`${deleteWords.vehicle(item.plate.number)}: ${message}`,data:{'data-discard-notice':''}}]:[];}),
  ].filter(line=>!closedNotices.has(line.key));
  const now=Date.now();
  for(const line of noticeLines)if(!shownAt.current.has(line.key))shownAt.current.set(line.key,now);
  const visibleLines=noticeLines.filter(line=>now-shownAt.current.get(line.key)<HOME_NOTICE_MS);
  useEffect(()=>{
    if(!visibleLines.length)return undefined;
    const next=Math.min(...visibleLines.map(line=>shownAt.current.get(line.key)+HOME_NOTICE_MS))-Date.now();
    const id=setTimeout(()=>{for(const line of visibleLines)if(Date.now()-shownAt.current.get(line.key)>=HOME_NOTICE_MS)line.onClose?.();setNoticeTick(n=>n+1);},Math.max(50,next));
    return ()=>clearTimeout(id);
  });
  const shiftWords=fieldHomeCopy[locale]||fieldHomeCopy.ja;
  // Finished works (現場完了) leave the board, as before.
  const cars = visits.filter(visit => !visit.archived && visit.status !== '現場完了');
  return <T4Home locale={locale} T={T} onLocale={onLocale} menu={menu} visits={cars} flashVisitId={flashVisitId} openDisabled={openDisabled}
    shift={shiftMode==='TEST'||shiftMode==='LIVE'?{mode:shiftMode,label:shiftMode==='TEST'?T('テスト用'):shiftWords.shiftLive,hint:shiftMode==='TEST'?shiftWords.shiftTestHint:shiftWords.shiftLiveHint}:null}
    onCreate={writable?onCreate:undefined} createDisabled={!writable} onOpen={open} onRefresh={() => run(controller, 'loadFirst')}
    onRemove={visit=>{if(!flight.current&&!openDisabled&&!offline&&visit.removable)setDeleteAsk({id:visit.id,number:visit.plate.number,count:discards.current.get(visit.id)?.getSnapshot().productCount||0});}}
    onQueryDiscard={visit=>discard(visit.id,true)}
    notices={<>
      {visibleLines.map(line=><p key={line.key} role="status" className="t4-toast" {...line.data}>{line.text}
        <button type="button" data-notice-close="" aria-label={closeLabel} onClick={()=>{closeNotice(line.key);line.onClose?.();}}>×</button></p>)}
      {discardIndex.failed&&<p role="alert" className="t4-toast">{workDiscardMessage(locale,{error:'FIELD_DISCARD_INDEX_FAILED'})}</p>}
      {offline&&<p className="t4-toast" data-home-offline="true" role="status" aria-live="polite" aria-atomic="true">{offlineCopy[locale]||offlineCopy.ja}</p>}
      {(openError||failed||cardFailed)&&<p className="t4-toast" role="alert">{openError ? t.openFailed : failed ? t.listFailed : t.statusFailed}
        {failed&&<button type="button" data-home-retry="true" onClick={() => run(controller, 'loadFirst')}>{t.retry}</button>}
        {!failed&&cardFailed&&cardController&&<button type="button" data-home-status-retry="true" onClick={()=>readStatus('retry')}>{t.statusRetry}</button>}</p>}
    </>}
    dialog={deleteAsk&&<T4Dialog title={T(`車番 ${deleteAsk.number} の来場を削除しますか？`)} body={deleteWords.body(deleteAsk.count)} data={{'data-visit-delete-dialog':''}}
      cancel={{label:T('キャンセル'),onClick:()=>setDeleteAsk(null)}} confirm={{label:T('削除する'),onClick:()=>discard(deleteAsk.id),disabled:offline||openDisabled||discardIndex.failed||discards.current.get(deleteAsk.id)?.getSnapshot().eligible!==true}}/>}/>;
}

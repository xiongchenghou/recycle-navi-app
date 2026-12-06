import test from 'node:test';
import assert from 'node:assert/strict';
import { captureReturnPoint, describeReturnPoint, returnPointVisit, restoreReturnPoint, hasVisitInput, resumeTarget, pausedBubble } from './returnPoint.mjs';
import { transitionVisit } from './visitWorkflow.mjs';

const visit = { id:'VISIT-3', callNumber:3, status:'現場作業中', plate:{region:'',kind:'',kana:'',number:'5678'}, items:[{name:'アルミサッシ',weights:[12.5,13],by:'外場・田中'}] };

test('field resumes every legacy truck editor at the visit detail without mutating the saved point or truck data', () => {
  const truck = {...visit, bigScale:{weighings:[{kg:12480},{kg:9050}], loads:[{item:'鉄',judgedKg:0}],closed:false}};
  const original = structuredClone(truck);
  for (const page of ['big-start','big-next','big-empty','big-seq','big-assign','big-deduct','big-future']) {
    const point = captureReturnPoint(truck, {page, big:{load:0,from:'big-seq'}, editing:{draft:{weight:'9'}}});
    const saved = structuredClone(point);
    const target = resumeTarget(point,truck);
    assert.equal(target.visitId,'VISIT-3');
    assert.equal(target.page,'home',page);
    assert.equal(target.editing,null);
    assert.equal(target.vehicle,null);
    assert.equal(target.big,null);
    assert.deepEqual(point,saved);
    assert.deepEqual(truck,original);
  }
});

test('field vehicle return cannot reopen a legacy truck page, while small-scale vehicle drafts still resume', () => {
  const vehicle = {page:'details',returnPage:'big-deduct',plate:{number:'5678'},vehicle:{featureNote:'白'}};
  const point = captureReturnPoint(visit,{page:'home',vehicle});
  const target = resumeTarget(point,visit);
  assert.equal(target.page,'home');
  assert.equal(target.vehicle,null);
  assert.equal(point.vehicle.returnPage,'big-deduct');
  const small = captureReturnPoint(visit,{page:'weight',vehicle:{...vehicle,returnPage:'weight'}});
  assert.equal(resumeTarget(small,visit).page,'weight');
  assert.deepEqual(resumeTarget(small,visit).vehicle,small.vehicle);
});

test('capture keeps the page and a deep copy of its half-done state (weight page: the typed digits stay in the per-visit draft)',()=>{
  const point=captureReturnPoint(visit,{page:'weight'});
  assert.deepEqual(point,{visitId:'VISIT-3',callNumber:3,status:'現場作業中',page:'weight'});
  const editing={sourceName:'アルミサッシ',index:1,originalWeight:13,expectedItems:'[]',draft:{name:'アルミサッシ',weight:'1',replace:false,choose:false}};
  const withEditor=captureReturnPoint(visit,{page:'home',editing});
  editing.draft.weight='999';
  assert.equal(withEditor.editing.draft.weight,'1','a later keypress on the live editor must not rewrite the snapshot');
  const vehicle={plate:{region:'相模',kind:'',kana:'',number:'5678'},vehicle:{featureTags:{色:'白'},featureNote:''},page:'kana',returnPage:'details',regionGroup:2};
  const withVehicle=captureReturnPoint(visit,{page:'home',vehicle});
  vehicle.plate.region='横浜';vehicle.vehicle.featureTags.色='黒';
  assert.equal(withVehicle.vehicle.plate.region,'相模');
  assert.equal(withVehicle.vehicle.vehicle.featureTags.色,'白');
});

test('describe: weight page with an item and typed digits → 「来場 3 の計量に戻る」 / 「アルミサッシ 3 回目 · 14.5 kg」 and the neutral note',()=>{
  const point=captureReturnPoint(visit,{page:'weight'});
  assert.deepEqual(describeReturnPoint(point,visit,{item:'アルミサッシ',weight:'14.5'}),{
    title:'来場 3 の計量に戻る',
    detail:'アルミサッシ 3 回目 · 14.5 kg',
    note:'来場 3 の 3 回目 14.5 kg は、入れかけのまま残っています',
  });
  // Nothing typed yet: no weight in the detail, and the note does not invent one.
  assert.deepEqual(describeReturnPoint(point,visit,{item:'銅A',weight:''}),{title:'来場 3 の計量に戻る',detail:'銅A 1 回目',note:'来場 3 の入力は、途中のまま残っています'});
  // Counted unit (本) comes from the catalog.
  assert.equal(describeReturnPoint(point,visit,{item:'タイヤ小（12-13インチ）',weight:'4'}).detail,'タイヤ小（12-13インチ） 1 回目 · 4 本');
  assert.equal(describeReturnPoint(point,visit,{item:'',weight:''}).detail,'重量を入れる');
});

test('describe: the other work pages name where you were',()=>{
  const at=place=>describeReturnPoint(captureReturnPoint(visit,place),visit,{});
  assert.deepEqual(at({page:'home'}),{title:'来場 3 に戻る',detail:'品目・重量',note:'来場 3 の入力は、途中のまま残っています'});
  assert.equal(at({page:'item'}).title,'来場 3 の品目選びに戻る');
  assert.equal(at({page:'item'}).detail,'品目を選ぶ');
  assert.equal(at({page:'records'}).detail,'計量・修正履歴');
  const editor=at({page:'home',editing:{sourceName:'アルミサッシ',index:1,originalWeight:13,draft:{name:'アルミサッシ',weight:'13.5',replace:false,choose:false}}});
  assert.equal(editor.title,'来場 3 の修正に戻る');
  assert.equal(editor.detail,'アルミサッシ 2 回目 · 13.5 kg');
  assert.equal(at({page:'home',vehicle:{plate:visit.plate,vehicle:{},page:'kana',returnPage:'details',regionGroup:0}}).title,'来場 3 の車両情報に戻る');
  assert.equal(at({page:'home',vehicle:{plate:visit.plate,vehicle:{},page:'kana',returnPage:'details',regionGroup:0}}).detail,'かなを選ぶ');
});

test('restore returns the same page and state; the visit must still be on the board',()=>{
  const point=captureReturnPoint(visit,{page:'weight'});
  assert.deepEqual(restoreReturnPoint(point),{visitId:'VISIT-3',page:'weight',editing:null,vehicle:null});
  assert.equal(returnPointVisit(point,[visit]),visit);
  assert.equal(returnPointVisit(point,[{...visit,archived:true}]),null);
  assert.equal(returnPointVisit(point,[]),null);
  assert.equal(returnPointVisit(null,[visit]),null);
});

test('going back from the new visit creates it only when something was entered',()=>{
  const blank={featureTags:{},featureNote:''};
  assert.equal(hasVisitInput({region:'',kind:'',kana:'',number:''},blank),false);
  assert.equal(hasVisitInput({region:'',kind:'',kana:'',number:'4102'},blank),true);
  assert.equal(hasVisitInput({region:'',kind:'',kana:'',number:'0'},blank),true,'0 = came without a car, still an answer');
  assert.equal(hasVisitInput({region:'相模',kind:'',kana:'',number:''},blank),true);
  assert.equal(hasVisitInput({region:'',kind:'',kana:'',number:''},{featureTags:{色:'白'},featureNote:''}),true);
  assert.equal(hasVisitInput({region:'',kind:'',kana:'',number:''},{featureTags:{色:''},featureNote:'  '}),false);
});

const open = { fieldLocked:false, editBlocked:false, vehicleLocked:false };
const editing = { sourceName:'アルミサッシ', index:1, originalWeight:13, draft:{ name:'アルミサッシ', weight:'13.5', replace:false, choose:false } };
const vehicleSnap = { plate:visit.plate, vehicle:{ featureTags:{}, featureNote:'' }, page:'kana', returnPage:'details', regionGroup:0 };

test('resumeTarget: a visit still open for field work gets the exact place back',()=>{
  const weight=captureReturnPoint(visit,{page:'weight'});
  assert.deepEqual(resumeTarget(weight,visit,open),{visitId:'VISIT-3',callNumber:3,status:'現場作業中',page:'weight',editing:null,vehicle:null});
  assert.deepEqual(resumeTarget(captureReturnPoint(visit,{page:'records',editing}),visit,open).editing,editing);
  assert.deepEqual(resumeTarget(captureReturnPoint(visit,{page:'home',vehicle:vehicleSnap}),visit,open).vehicle,vehicleSnap);
  assert.equal(resumeTarget(weight,null,open),null);
  assert.equal(resumeTarget(weight,{...visit,archived:true},open),null);
});

test('resumeTarget: taken over / sent / locked → the visit detail (read-only reason visible), no editor, no vehicle page',()=>{
  const detail={visitId:'VISIT-3',callNumber:3,status:'現場作業中',page:'home',editing:null,vehicle:null};
  const places=[{page:'weight'},{page:'records',editing},{page:'home',vehicle:vehicleSnap}];
  const takenOver=transitionVisit(visit,'start',{role:'office',actor:'内場・佐藤'});
  const sent=transitionVisit(visit,'submit',{role:'field',actor:'外場・田中'});
  for(const place of places){
    const point=captureReturnPoint(visit,place);
    assert.deepEqual(resumeTarget(point,takenOver,{...open,fieldLocked:true,editBlocked:true,vehicleLocked:true}),detail);
    assert.deepEqual(resumeTarget(point,sent,open),detail);
    assert.deepEqual(resumeTarget(point,visit,{...open,editBlocked:true}),detail);
    assert.deepEqual(resumeTarget(point,visit,{...open,fieldLocked:true}),detail);
  }
  // Vehicle details locked on their own (a number exists and printing started): the page underneath, no editor.
  assert.deepEqual(resumeTarget(captureReturnPoint(visit,{page:'records',vehicle:vehicleSnap}),visit,{...open,vehicleLocked:true}),{...detail,page:'records'});
  // The description follows where the worker actually lands.
  assert.deepEqual(describeReturnPoint(resumeTarget(captureReturnPoint(visit,{page:'weight'}),sent,open),sent,{item:'アルミサッシ',weight:'14.5'}),{title:'来場 3 に戻る',detail:'品目・重量',note:'来場 3 の入力は、途中のまま残っています'});
});

test('pausedBubble: the bubble reads 作業途中 and returns on tap only while the visit is still open field work',()=>{
  const point=captureReturnPoint(visit,{page:'weight'});
  assert.equal(pausedBubble(point,visit,open),'VISIT-3');
  assert.equal(pausedBubble(null,visit,open),null);
  assert.equal(pausedBubble(point,transitionVisit(visit,'start',{role:'office',actor:'内場'}),{...open,fieldLocked:true,editBlocked:true}),null);
  assert.equal(pausedBubble(point,transitionVisit(visit,'submit',{role:'field',actor:'外場'}),open),null);
  assert.equal(pausedBubble(point,visit,{...open,editBlocked:true}),null);
  assert.equal(pausedBubble(point,{...visit,archived:true},open),null);
  // Captured on a 要修正 visit: the pill still returns, the bubble keeps its 要修正 look and normal tap.
  const returned={...visit,status:'要修正'};
  assert.equal(pausedBubble(captureReturnPoint(returned,{page:'weight'}),returned,open),null);
  assert.equal(resumeTarget(captureReturnPoint(returned,{page:'weight'}),returned,open).page,'weight');
});

// M4: the quick-new / return decisions that used to live in JSX.
test('vehicleEntryLead: the return pill on a new visit\'s number page, ＋ beside back on an edited visit, else back', async () => {
  const { vehicleEntryLead } = await import('./returnPoint.mjs');
  const back = { title: 'x' }, quick = () => {};
  assert.equal(vehicleEntryLead({ isNew: true, returnTo: back, page: 'number' }), 'pill');
  assert.equal(vehicleEntryLead({ isNew: true, returnTo: back, page: 'region' }), 'back');
  assert.equal(vehicleEntryLead({ isNew: true, page: 'number' }), 'back');
  assert.equal(vehicleEntryLead({ isNew: false, quickNew: quick, page: 'details' }), 'quick-new');
  assert.equal(vehicleEntryLead({ isNew: false, quickNew: quick, page: 'candidates' }), 'back');
  assert.equal(vehicleEntryLead({ isNew: false, page: 'details' }), 'back');
  assert.equal(vehicleEntryLead({ isNew: true, returnTo: back, quickNew: quick, page: 'kana' }), 'back');
});

test('vehicleEntryNote: the pause note while returning, a candidate message wins, otherwise the status line', async () => {
  const { vehicleEntryNote } = await import('./returnPoint.mjs');
  assert.equal(vehicleEntryNote({ isNew: true, returnTo: {}, candidateMessage: '' }), 'pause');
  assert.equal(vehicleEntryNote({ isNew: true, returnTo: {}, candidateMessage: '候補' }), 'status');
  assert.equal(vehicleEntryNote({ isNew: true, candidateMessage: '' }), 'status');
  assert.equal(vehicleEntryNote({ isNew: false, returnTo: {}, candidateMessage: '' }), 'status');
});

test('vehicleEntryQuick: return pill, ＋, candidate check and resume reach the field only', async () => {
  const { vehicleEntryQuick } = await import('./returnPoint.mjs');
  const back = { title: 'x' };
  assert.deepEqual(vehicleEntryQuick({ modal: 'new-vehicle', role: 'field', back }), { returnTo: back, quickNew: false, pendingCheck: false, resume: false });
  assert.deepEqual(vehicleEntryQuick({ modal: 'new-vehicle', role: 'field', back: null }), { returnTo: undefined, quickNew: false, pendingCheck: false, resume: false });
  assert.deepEqual(vehicleEntryQuick({ modal: 'plate', role: 'field', back, candidatesPending: true }), { returnTo: undefined, quickNew: true, pendingCheck: true, resume: true });
  assert.deepEqual(vehicleEntryQuick({ modal: 'plate', role: 'field', back }), { returnTo: undefined, quickNew: true, pendingCheck: false, resume: true });
  for (const modal of ['new-vehicle', 'plate'])
    assert.deepEqual(vehicleEntryQuick({ modal, role: 'office', back, candidatesPending: true }), { returnTo: undefined, quickNew: false, pendingCheck: false, resume: false });
});

test('boardTapResumes: tapping the paused bubble goes back to the return point; any other bubble opens', async () => {
  const { boardTapResumes } = await import('./returnPoint.mjs');
  assert.equal(boardTapResumes({ pausedId: 'V-3' }, 'V-3'), true);
  assert.equal(boardTapResumes({ pausedId: 'V-3' }, 'V-4'), false);
  assert.equal(boardTapResumes({ pausedId: null }, 'V-3'), false);
  assert.equal(boardTapResumes(undefined, 'V-3'), false);
});

test('legacy truck snapshots preserve their load and raw draft, but the field return pill only offers the visit detail',()=>{
  const big={...visit,bigScale:{weighings:[{kg:12480},{kg:9050}],closed:false,loads:[{item:null,garbage:false,dustRate:null,judgedKg:0,judgedReason:null,note:null}]}};
  const weigh=captureReturnPoint(big,{page:'big-next',big:{load:null,from:'big-seq'}});
  assert.deepEqual(weigh.big,{load:null,from:'big-seq'});
  const draft={bigKg:'8150'};
  const detail={title:'来場 3 に戻る',detail:'品目・重量',note:'来場 3 の入力は、途中のまま残っています'};
  assert.deepEqual(describeReturnPoint(weigh,big,draft),detail);
  assert.equal(draft.bigKg,'8150');
  assert.deepEqual(describeReturnPoint(captureReturnPoint(visit,{page:'big-start'}),visit,{}),detail);
  const deduct=captureReturnPoint(big,{page:'big-deduct',big:{load:0,from:'home'}});
  assert.deepEqual(describeReturnPoint(deduct,big,{}),detail);
  assert.deepEqual(describeReturnPoint(captureReturnPoint(big,{page:'big-assign',big:{load:0,from:'big-seq'}}),big,{}),detail);
  assert.deepEqual(describeReturnPoint(captureReturnPoint(big,{page:'big-seq'}),big,{}),detail);
  assert.deepEqual(restoreReturnPoint(deduct).big,{load:0,from:'home'});
  assert.equal(resumeTarget(deduct,big).big,null);
  // Taken over meanwhile → the visit detail, no 大秤 page.
  const locked=resumeTarget(deduct,big,{fieldLocked:true});
  assert.equal(locked.page,'home');
  assert.equal(locked.big,null);
});

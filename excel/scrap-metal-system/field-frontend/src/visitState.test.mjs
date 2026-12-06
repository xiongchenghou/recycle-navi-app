import test from 'node:test';
import assert from 'node:assert/strict';
import {visitState, cardMeta, bubbleTone, bubbleLines} from './visitState.mjs';
import {startBigScale, addWeighing, closeWithEmpty, assignItem, markGarbage} from './bigScale.mjs';

const items=n=>Array.from({length:n},(_,i)=>({name:`品目${i}`,weights:[1]}));
test('field work shows 新規 without a count until the first item, then 入力中 · N 品目',()=>{
  assert.deepEqual(visitState({status:'現場作業中',items:[]},'field'),{tone:'new',label:'新規'});
  assert.deepEqual(visitState({status:'現場作業中',items:items(3)},'field'),{tone:'work',label:'入力中 · 3 品目'});
  assert.deepEqual(visitState({status:'現場作業中',items:items(3)},'office'),{tone:'work',label:'入力中 · 3 品目'});
});
test('waiting visits reuse bubblePresentation labels; only the field wording carries the count',()=>{
  const waiting={status:'内場待ち',hasBeenSubmitted:true,items:items(1)};
  assert.deepEqual(visitState(waiting,'field'),{tone:'wait',label:'内場受付待ち · 1 品目'});
  assert.deepEqual(visitState({...waiting,items:[]},'field'),{tone:'wait',label:'内場受付待ち · 0 品目'});
  assert.deepEqual(visitState(waiting,'office'),{tone:'wait',label:'未対応 · 受付待ち'});
  assert.deepEqual(visitState({...waiting,officeStarted:true},'field'),{tone:'wait',label:'内場対応中 · 閲覧のみ'});
});
test('office sees a visit it has started as 対応中 in the pale-gold working tone (C-O1 来場 5)',()=>{
  const started={status:'内場待ち',hasBeenSubmitted:true,officeStarted:true,items:items(4)};
  assert.deepEqual(visitState(started,'office'),{tone:'working',label:'対応中'});
  assert.equal(visitState(started,'field').tone,'wait');
  assert.equal(visitState({...started,officeStarted:false},'office').tone,'wait');
});
test('returned visits are 要修正 · 内場から for both roles',()=>{
  assert.deepEqual(visitState({status:'要修正',items:items(2)},'field'),{tone:'return',label:'要修正 · 内場から'});
  assert.deepEqual(visitState({status:'要修正',items:items(2)},'office'),{tone:'return',label:'要修正 · 内場から'});
});
test('card meta line: office shows the item count wherever its label has none (C-O1); field never repeats it (C-Home)',()=>{
  const today='2026-09-25';
  const at=(visit,role)=>cardMeta({callDate:today,...visit},role,today);
  assert.deepEqual(at({status:'要修正',items:items(3)},'office'),{count:3,date:''});
  assert.deepEqual(at({status:'内場待ち',hasBeenSubmitted:true,items:items(1)},'office'),{count:1,date:''});
  assert.deepEqual(at({status:'内場待ち',hasBeenSubmitted:true,officeStarted:true,items:items(4)},'office'),{count:4,date:''});
  assert.deepEqual(at({status:'要修正',items:items(3)},'field'),{count:null,date:''});
  assert.deepEqual(at({status:'内場待ち',hasBeenSubmitted:true,items:items(1)},'field'),{count:null,date:''});
  assert.deepEqual(at({status:'現場作業中',items:items(3)},'office'),{count:null,date:''});
  assert.deepEqual(at({status:'現場作業中',items:[]},'field'),{count:null,date:''});
});
test('card meta line keeps the date of a visit created on an earlier day',()=>{
  assert.deepEqual(cardMeta({status:'現場作業中',items:[],callDate:'2026-09-24'},'field','2026-09-25'),{count:null,date:'2026-09-24'});
  assert.deepEqual(cardMeta({status:'要修正',items:items(2),callDate:'2026-09-24'},'office','2026-09-25'),{count:2,date:'2026-09-24'});
});
test('home bubble tint (C-Home-ChatBubble): field 内場対応中 takes the pale-gold working bubble (来場 5); the rest follow the state tone',()=>{
  const waiting={status:'内場待ち',hasBeenSubmitted:true,items:items(1)};
  assert.equal(bubbleTone({...waiting,officeStarted:true},'field'),'working');
  assert.equal(bubbleTone({...waiting,officeStarted:true},'office'),'working');
  assert.equal(bubbleTone(waiting,'field'),'wait');
  assert.equal(bubbleTone(waiting,'office'),'wait');
  assert.equal(bubbleTone({status:'現場作業中',items:[]},'field'),'new');
  assert.equal(bubbleTone({status:'現場作業中',items:items(2)},'office'),'work');
  assert.equal(bubbleTone({status:'要修正',items:items(2)},'field'),'return');
});
test('H2-Home bubble lines: the feature line only when there is feature text; office counts join the state line; earlier-day date kept',()=>{
  const today='2026-09-26';
  const lines=(visit,role)=>bubbleLines({callDate:today,...visit},role,today);
  assert.deepEqual(lines({status:'現場作業中',items:items(2),featureNote:'白いトラック・入口側',featureTags:{}},'field'),{feature:'白いトラック・入口側',state:'入力中 · 2 品目',date:''});
  // No feature → no feature line (the state line sits alone, centred).
  assert.deepEqual(lines({status:'現場作業中',items:[],featureNote:'',featureTags:{}},'field'),{feature:'',state:'新規',date:''});
  assert.deepEqual(lines({status:'現場作業中',items:[]},'field').feature,'');
  // Legacy `feature` sentence still reads through withFeatureFields.
  assert.equal(lines({status:'現場作業中',items:[],feature:'青い2tダンプ'},'field').feature,'青い2tダンプ');
  // Office: the count the label lacks goes on the same line (「text + count」).
  assert.equal(lines({status:'要修正',items:items(3)},'office').state,'要修正 · 内場から · 3 品目');
  assert.equal(lines({status:'内場待ち',hasBeenSubmitted:true,items:items(1)},'office').state,'未対応 · 受付待ち · 1 品目');
  assert.equal(lines({status:'内場待ち',hasBeenSubmitted:true,officeStarted:true,items:items(4)},'office').state,'対応中 · 4 品目');
  assert.equal(lines({status:'内場待ち',hasBeenSubmitted:true,items:items(1)},'field').state,'内場受付待ち · 1 品目');
  assert.equal(lines({status:'要修正',items:items(3)},'field').state,'要修正 · 内場から');
  assert.equal(bubbleLines({status:'現場作業中',items:[],callDate:'2026-09-24'},'field',today).date,'2026-09-24');
});
test('H2-Quick-Board: the interrupted visit reads 作業途中 · N 品目 on the field board; a quick-created visit reads 候補未確認 until its candidates are checked',()=>{
  const today='2026-09-26';
  const visit={id:'V3',callDate:today,status:'現場作業中',items:items(1),featureNote:'白いトラック・出口側',featureTags:{}};
  assert.deepEqual(bubbleLines(visit,'field',today,{pausedId:'V3'}),{feature:'白いトラック・出口側',state:'作業途中 · 1 品目',date:'',paused:true});
  assert.equal(bubbleLines({...visit,items:[]},'field',today,{pausedId:'V3'}).state,'作業途中');
  assert.equal(bubbleLines(visit,'field',today,{pausedId:'OTHER'}).state,'入力中 · 1 品目');
  assert.equal(bubbleLines(visit,'field',today).paused,undefined);
  // Only a field work visit can be paused (a visit already sent keeps its office wording).
  assert.equal(bubbleLines({...visit,status:'内場待ち',hasBeenSubmitted:true},'field',today,{pausedId:'V3'}).state,'内場受付待ち · 1 品目');
  const pending={id:'V11',callDate:today,status:'現場作業中',items:[],candidatesPending:true};
  assert.equal(bubbleLines(pending,'field',today).state,'候補未確認');
  assert.equal(bubbleLines({...pending,items:items(2)},'field',today).state,'候補未確認 · 2 品目');
  // Office screens are frozen (prototype office = e1b52e4): its line is unchanged.
  assert.equal(bubbleLines(pending,'office',today).state,'新規');
  assert.equal(bubbleLines({...pending,items:items(2)},'office',today).state,'入力中 · 2 品目');
});
test('S3-Big-Board 大秤 state line: 計量中 while open, 品目未定 once closed with unassigned loads, then the normal count — field only (task-21)', () => {
  const today = '2026-09-26';
  const base = { id: 'V6', callDate: today, status: '現場作業中', items: [] };
  let v = startBigScale(base, 12480, '外場・田中');
  assert.equal(bubbleLines(v, 'field', today).state, '大秤 計量中 · 1 回目まで');
  v = addWeighing(v, 9050, '外場・田中');
  assert.equal(bubbleLines(v, 'field', today).state, '大秤 計量中 · 2 回目まで');
  v = addWeighing(v, 8150, '外場・田中');
  v = closeWithEmpty(v, 7930, '外場・田中'); // 4 weighings, 3 loads, all still unassigned
  assert.equal(bubbleLines(v, 'field', today).state, '大秤 品目未定 · 3 件');
  v = assignItem(v, 0, '鉄くず', '外場・田中');
  assert.equal(bubbleLines(v, 'field', today).state, '大秤 品目未定 · 2 件');
  v = assignItem(v, 1, 'モーターA', '外場・田中');
  v = markGarbage(v, 2, true, '外場・田中'); // garbage: resolved, but never counted as an item
  assert.equal(unassignedLoadCountOf(v), 0);
  // Fully resolved: normal 入力中 counting the assigned loads (garbage excluded) plus small-scale items.
  assert.equal(bubbleLines(v, 'field', today).state, '入力中 · 2 品目');
  assert.equal(bubbleLines({ ...v, items: items(1) }, 'field', today).state, '入力中 · 3 品目');
  // A visit with no small items and only a garbage load reads 新規, same as any empty visit.
  const onlyGarbage = markGarbage(closeWithEmpty(startBigScale({ ...base, id: 'V7' }, 500, '外場'), 100, '外場'), 0, true, '外場');
  assert.equal(bubbleLines(onlyGarbage, 'field', today).state, '新規');
  // Fix round 1 (I-4 ruling): the count is data — the office counts assigned loads too (it still shows no 大秤 details).
  assert.equal(bubbleLines(v, 'office', today).state, '入力中 · 2 品目');
  function unassignedLoadCountOf(visit) { return visit.bigScale.loads.filter(l => !l.garbage && !l.item).length; }
});
test('field identity badge counts assigned 大秤 loads with the small items and names an open weighing (S3-Big-Sequence / Done, task-22)', () => {
  const base = { id: 'V6', status: '現場作業中', items: [] };
  let v = startBigScale(base, 12480, '外場');
  assert.deepEqual(visitState(v, 'field'), { tone: 'work', label: '大秤 計量中' });
  v = closeWithEmpty(addWeighing(v, 9050, '外場'), 8000, '外場');
  assert.deepEqual(visitState(v, 'field'), { tone: 'work', label: '大秤 品目未定' });
  v = assignItem(assignItem(v, 0, '鉄くず', '外場'), 1, 'アルミ缶', '外場');
  assert.deepEqual(visitState({ ...v, items: items(2) }, 'field'), { tone: 'work', label: '入力中 · 4 品目' });
  // Only garbage: nothing for the slip → 新規, the same as its board line (task-21).
  const garbage = markGarbage(closeWithEmpty(startBigScale(base, 500, '外場'), 100, '外場'), 0, true, '外場');
  assert.deepEqual(visitState(garbage, 'field'), { tone: 'new', label: '新規' });
  assert.equal(bubbleLines(garbage, 'field', '2026-09-26').state, '新規');
  // Office (fix round 1, I-4): the same count, no 大秤 wording.
  assert.deepEqual(visitState(v, 'office'), { tone: 'work', label: '入力中 · 2 品目' });
});

test('fix round 1 (I-3 / I-4): after sending, field and office counts include assigned 大秤 loads', () => {
  let v = closeWithEmpty(addWeighing(startBigScale({ id: 'V9', status: '現場作業中', items: [] }, 12480, '外場'), 9050, '外場'), 8000, '外場');
  v = assignItem(assignItem(v, 0, '鉄くず', '外場'), 1, 'アルミ缶', '外場');
  const sent = { ...v, status: '内場待ち', hasBeenSubmitted: true, callDate: '2026-09-27' };
  assert.deepEqual(visitState(sent, 'field'), { tone: 'wait', label: '内場受付待ち · 2 品目' });
  assert.equal(bubbleLines(sent, 'field', '2026-09-27').state, '内場受付待ち · 2 品目');
  assert.deepEqual(cardMeta(sent, 'office', '2026-09-27'), { count: 2, date: '' });
  assert.equal(bubbleLines(sent, 'office', '2026-09-27').state, '未対応 · 受付待ち · 2 品目');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { projectLiveReadings } from './fieldLivePresentation.mjs';
const fixture=JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json',import.meta.url),'utf8')).result;

// Browser-suite flake, root cause: the server lists sources by line id (UUID), so the reading created second sorted first about half the
// time and wore the badge "1 回目". Rows this terminal created carry a creation number; the order (and the ordinal) must follow it.
function twoLines(){
 const v=structuredClone(fixture),k=v.kernel.result;
 // line "0000…" sorts before line A although it was created second
 const newer='00000000-newer-line';
 k.state.lines[newer]={lineId:newer,version:1,fence:1,readings:{'reading-N':{inputs:{itemId:'',unitCode:'',weight:'',deductionWeight:'0'},recorded:null,createdByRequestId:'r-n'}}};
 v.fieldState.sourceStates.push({lineId:newer,rawLineVersion:1,latestSourceVersion:null,rawDirty:true,pendingContext:null,coreGate:'UNADOPTED'});
 v.readingSources.unshift({lineId:newer,readingId:'reading-N',currentLineVersion:1,sourceStatus:'UNRECORDED',recordedSource:null});
 return v;
}
const draft=(lineId,readingId,number,status='ready')=>({workId:fixture.workId,number,state:{lineId,readingId,status,draft:{itemId:'',unitCode:'',weight:'',deductionWeight:'0'}}});
test('rows follow the creation number of the local drafts, not the line-id sort of the server list',()=>{
 const view=twoLines();
 const rows=projectLiveReadings({work:{workId:view.workId,view},localDrafts:[draft('line A','reading A',1,'recorded'),draft('00000000-newer-line','reading-N',2)]});
 const ids=rows.map(r=>r.scope.readingId);
 assert.ok(ids.indexOf('reading A')<ids.indexOf('reading-N'),`the reading created second comes after the first (${ids.join(',')})`);
 assert.ok(ids.indexOf('reading-N')===ids.length-1,'the newest local reading is last');
 assert.ok(rows.every((r,i)=>r.ordinal===i+1),'ordinals are the positions after ordering');
});
// 2026-10-31 (宣伝片): rows another terminal typed, and rows right after a reload, still came in line-id order. The typed order
// travels as the key order of kernel lines (server sorts them by created_seq; readingSources stays in line-id order).
test('without local drafts the typed order (kernel lines key order) stands, not the line-id order of readingSources',()=>{
 const view=twoLines();
 assert.equal(view.readingSources[0].lineId,'00000000-newer-line','premise: readingSources lists the newer line first (line-id order)');
 assert.deepEqual(Object.keys(view.kernel.result.state.lines),['line A','00000000-newer-line'],'premise: kernel lines keys are in typed order');
 const rows=projectLiveReadings({work:{workId:view.workId,view}});
 assert.equal(rows.at(-1).scope.readingId,'reading-N',`the line typed second is last (${rows.map(r=>r.scope.readingId).join(',')})`);
 assert.ok(rows.every((r,i)=>r.ordinal===i+1));
});
test('typed order survives JSON (keys are UUIDs, never integer-like) and puts a line typed later after earlier ones',()=>{
 const v=structuredClone(fixture),k=v.kernel.result.state;
 const ids=['f3a1-line','3b07-line','c9d2-line','0e45-line'];
 const tmpl=Object.values(k.lines)[0],tmplSource=v.readingSources[0];
 k.lines=Object.fromEntries(ids.map(id=>[id,{...tmpl,lineId:id,readings:{[id+'-r']:Object.values(tmpl.readings)[0]}}]));
 v.readingSources=[...ids].sort().map(id=>({...tmplSource,lineId:id,readingId:id+'-r'}));
 const view=JSON.parse(JSON.stringify(v));
 assert.deepEqual(projectLiveReadings({work:{workId:view.workId,view}}).map(r=>r.scope.lineId),ids);
});
test('rows with the same creation number (none) keep the server order between them: the index tie-break is not optional',()=>{
 const view=structuredClone(fixture);
 const rows=projectLiveReadings({work:{workId:view.workId,view},localDrafts:[draft('line A','reading C',1)]});
 // reading C is numbered (1); the others are unnumbered and must stay in server order (A, B, D) after each other, before C
 assert.deepEqual(rows.map(r=>r.scope.readingId),['reading A','reading B','reading D','reading C']);
});

// DT3 2026-10-12: after a reload the rows came back in the server's line-id order (7 of 9 reloads) until the journal was read
// back (or 続きを入力). The order this terminal displayed is kept on the device (fieldRowOrder.mjs) and used at once.
import { liveReadingKey } from './fieldLivePresentation.mjs';
import { mergeRowOrder } from './fieldRowOrder.mjs';
const key=(lineId,readingId)=>liveReadingKey({workId:fixture.workId,lineId,readingId});
test('after a reload, before the journal is read back, the kept order stands instead of the line-id order',()=>{
 const view=twoLines();
 const rows=projectLiveReadings({work:{workId:view.workId,view},savedOrder:[key('line A','reading A'),key('00000000-newer-line','reading-N')]});
 const ids=rows.map(r=>r.scope.readingId);
 assert.ok(ids.indexOf('reading A')<ids.indexOf('reading-N'),`kept order, not the server's (${ids.join(',')})`);
 assert.ok(rows.every((r,i)=>r.ordinal===i+1));
});
test('kept rows come first in kept order; a new local draft follows them; rows this terminal never showed keep the server order',()=>{
 const view=twoLines();
 const rows=projectLiveReadings({work:{workId:view.workId,view},savedOrder:[key('00000000-newer-line','reading-N'),key('line A','reading C')],
  localDrafts:[draft('line A','reading D',7)]});
 assert.deepEqual(rows.map(r=>r.scope.readingId),['reading-N','reading C','reading A','reading B','reading D']);
});
test('the kept order only grows: new numbered rows are placed after their predecessor, existing entries never move',()=>{
 assert.deepEqual(mergeRowOrder(['a','c'],['a','b','c','d']),['a','b','c','d']);
 assert.deepEqual(mergeRowOrder(['a','b','c'],['c','a']),['a','b','c'],'a later different numbering cannot reorder what was shown');
 assert.deepEqual(mergeRowOrder([],['x','y']),['x','y']);
 assert.deepEqual(mergeRowOrder(['x'],[]),['x']);
});

// DT3 2026-10-12: a visit with rows; back to the list, work on ANOTHER visit, come back and pick an item: the new row was drawn
// as row 1 and stayed there. Opening the other visit retires this visit's drafts, so on return the terminal's numbered list holds
// only the new row; the merge placed a key with no known predecessor at the FRONT of the kept order. A row created now is newer
// than every row already kept: it goes last (or, if only a later local row is known, right before that one).
import { readRowOrder, writeRowOrder } from './fieldRowOrder.mjs';
test('a row created after coming back from another visit goes last, also when it is the only local draft',()=>{
 assert.deepEqual(mergeRowOrder(['a','b','c'],['d']),['a','b','c','d']);
 assert.deepEqual(mergeRowOrder(['a','b','c'],['d','e']),['a','b','c','d','e']);
 assert.deepEqual(mergeRowOrder(['a','b','c'],['x','b']),['a','x','b','c'],'a new key before a known one goes right before it');
 const store=new Map();globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
 try{
  const A=fixture.workId,B='00000000-0000-4000-8000-0000000000bb';
  writeRowOrder(A,[key('line A','reading A'),key('line A','reading B'),key('line A','reading C'),key('line A','reading D')]);
  writeRowOrder(B,[key('line B','reading X')]); // the other visit
  writeRowOrder(A,[key('00000000-newer-line','reading-N')]); // back on A: only the new row is a local draft now
  assert.deepEqual(readRowOrder(A),[key('line A','reading A'),key('line A','reading B'),key('line A','reading C'),key('line A','reading D'),key('00000000-newer-line','reading-N')]);
  assert.deepEqual(readRowOrder(B),[key('line B','reading X')],'each visit keeps its own order');
  const view=twoLines();
  const rows=projectLiveReadings({work:{workId:view.workId,view},savedOrder:readRowOrder(A),localDrafts:[draft('00000000-newer-line','reading-N',1)]});
  assert.equal(rows.at(-1).scope.readingId,'reading-N',`the new row is last (${rows.map(r=>r.scope.readingId).join(',')})`);
  assert.equal(rows.at(-1).ordinal,rows.length);
 }finally{delete globalThis.localStorage;}
});

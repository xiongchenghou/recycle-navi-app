import test from 'node:test';
import assert from 'node:assert/strict';
import * as board from './boardTransfer.mjs';
import {startBigScale,addWeighing,assignItem} from './bigScale.mjs';
const visit={id:'a',status:'内場待ち',hasBeenSubmitted:true,items:[{name:'鉄くず',weights:[12]}]};
test('confirmation rechecks the exact visit, connectivity, conflict and formal state',()=>{
  assert.equal(typeof board.transferVisit,'function');
  const context={role:'field',actor:'field-a',expected:JSON.stringify(visit)};
  assert.equal(board.transferVisit(visit,'work',context).status,'現場作業中');
  for(const changes of [{offline:true},{conflict:true},{formalBlocked:true},{role:'customer'}])assert.throws(()=>board.transferVisit(visit,'work',{...context,...changes}));
  for(const changes of [{officeStarted:true},{items:[]},{id:'b'},{archived:true}])assert.throws(()=>board.transferVisit({...visit,...changes},'work',context));
  assert.throws(()=>board.transferVisit(undefined,'work',context));
});

test('D7 drag to the waiting zone uses the same 明細 rule as 内場へ送る: an assigned 大秤 load counts (task-22)',()=>{
  const big=addWeighing(startBigScale({id:'big',status:'現場作業中',items:[]},12480,'外場'),9050,'外場');
  assert.throws(()=>board.transferVisit(big,'waiting',{role:'field',actor:'a'}),/品目と重量を1件以上/);
  assert.equal(board.transferVisit(assignItem(big,0,'鉄くず','外場'),'waiting',{role:'field',actor:'a'}).status,'内場待ち');
});

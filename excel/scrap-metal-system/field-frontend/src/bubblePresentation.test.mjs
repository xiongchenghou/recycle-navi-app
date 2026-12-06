import test from 'node:test';
import assert from 'node:assert/strict';
import {bubblePresentation,mayRemoveBubble,truckCargo,truckQuantity} from './bubblePresentation.mjs';
const waiting={status:'内場待ち',hasBeenSubmitted:true};
test('each role gets the relevant pending/working motion and label',()=>{
  assert.equal(bubblePresentation(waiting,true).motion,'');
  assert.equal(bubblePresentation(waiting,false).motion,'pulse-pending');
  assert.equal(bubblePresentation({...waiting,officeStarted:true},true).motion,'pulse-working');
  assert.equal(bubblePresentation({...waiting,officeStarted:true},false).label,'対応中');
  assert.equal(bubblePresentation({status:'要修正'},false).motion,'');
});
test('only office can remove a submitted unclaimed visit, never formal or claimed visits',()=>{
  assert.equal(mayRemoveBubble(waiting,'field',false),false);
  assert.equal(mayRemoveBubble(waiting,'office',false),true);
  assert.equal(mayRemoveBubble(waiting,'office',true),false);
  assert.equal(mayRemoveBubble({...waiting,officeStarted:true},'office',false),false);
  assert.equal(mayRemoveBubble({...waiting,status:'要修正'},'field',false),false);
  assert.equal(mayRemoveBubble({...waiting,archived:true},'office',false),false);
});

test('truck cargo previews one item total, counts the rest and never mixes units or exposes staff/finance',()=>{
  const visit={items:[{name:'アルミサッシ',weights:[12.5,13],by:'private staff',price:99},{name:'タイヤ小（12-13インチ）',weights:[2,3]}],customer:{name:'private customer'},amount:999};
  const before=JSON.stringify(visit);
  assert.deepEqual(truckCargo(visit,true),{row:{name:'アルミサッシ',value:25.5,unit:'kg'},more:1});
  assert.equal(JSON.stringify(visit),before);
  assert.deepEqual(truckCargo({items:[{name:'タイヤ小（12-13インチ）',weights:[2,3]}]},true),{row:{name:'タイヤ小（12-13インチ）',value:5,unit:'本'},more:0});
});
test('an empty truck has no invented zero weight, and editing a reading changes its preview',()=>{
  assert.deepEqual(truckCargo({items:[]},true),{row:null,more:0});
  assert.equal(truckCargo({items:[{name:'銅A',weights:[12]}]},true).row.value,12);
  assert.equal(truckCargo({items:[{name:'銅A',weights:[15]}]},true).row.value,15);
});
test('truck scale preview uses the existing load breakdown, not gross as net or hidden garbage deductions',()=>{
  const bigScale={weighings:[{kg:1000},{kg:700},{kg:300}],closed:true,loads:[{item:'鉄くず',garbage:false,dustRate:5,judgedKg:10},{item:null,garbage:true}]};
  assert.deepEqual(truckCargo({items:[],bigScale},true),{row:{name:'鉄くず',value:275,unit:'kg',truckScale:true},more:1});
  assert.deepEqual(truckCargo({items:[],bigScale:{...bigScale,loads:[{item:null,garbage:false},{item:null,garbage:true}]}},true),{row:{name:'品目 未定',value:300,unit:'kg',truckScale:true},more:1});
  assert.deepEqual(truckCargo({items:[],bigScale:{weighings:[{kg:1000}],closed:false,loads:[]}},true),{row:{name:'総重量',value:1000,unit:'kg',truckScale:true},more:0});
  assert.deepEqual(truckCargo({items:[],bigScale},false),{row:null,more:0});
});
test('cargo quantity preserves truck-scale hundredths and counted units without inventing a decimal',()=>{
  assert.equal(truckQuantity({value:1000,unit:'kg',truckScale:true}),'1,000.0');
  assert.equal(truckQuantity({value:274.25,unit:'kg',truckScale:true}),'274.25');
  assert.equal(truckQuantity({value:25.5,unit:'kg'}),'25.5');
  assert.equal(truckQuantity({value:25,unit:'kg'}),'25.0');
  assert.equal(truckQuantity({value:5,unit:'本'}),'5');
});

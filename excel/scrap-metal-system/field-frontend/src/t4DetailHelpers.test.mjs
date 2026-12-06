import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateDetailExpression,placeDetailPop,missingDetailFields,detailRowNet,detailNetTotal} from './t4DetailHelpers.mjs';

test('decimal expressions are exact and never evaluate JavaScript',()=>{
 assert.deepEqual(evaluateDetailExpression('12.5+26.7'),{ok:true,value:'39.2'});
 assert.deepEqual(evaluateDetailExpression('0.1+0.2'),{ok:true,value:'0.3'});
 assert.deepEqual(evaluateDetailExpression('9.123456789-0.000000009'),{ok:true,value:'9.12345678'});
 assert.deepEqual(evaluateDetailExpression('.5+0.50-0.2'),{ok:true,value:'0.8'});
 assert.deepEqual(evaluateDetailExpression('12.'),{ok:true,value:'12.'});
 for(const bad of ['12+','1++2','2*3','NaN','1e3','window.alert(1)'])assert.equal(evaluateDetailExpression(bad).ok,false,bad);
 assert.deepEqual(evaluateDetailExpression(''),{ok:true,value:''});
 assert.deepEqual(evaluateDetailExpression('2-3'),{ok:true,value:'-1'});
});
test('keypad follows the v19 draft placement: below the cell, above when it would pass the screen less 44px, kept inside',()=>{
 // Values from the draft's placePop on the two DT3 screens (popup 392 × 400).
 assert.deepEqual(placeDetailPop({left:300,right:400,top:100,bottom:158},400,{width:1200,height:719}),{left:154,top:166,ox:196,oy:0,above:false});
 // Neither below nor above fits: the draft pins it to the bottom (screen height − 44 − its height).
 assert.deepEqual(placeDetailPop({left:300,right:400,top:400,bottom:458},400,{width:1200,height:719}),{left:154,top:275,ox:196,oy:400,above:true});
 assert.deepEqual(placeDetailPop({left:1100,right:1190,top:600,bottom:658},400,{width:1200,height:719}),{left:800,top:192,ox:345,oy:400,above:true});
 for(const viewport of [{width:1200,height:719},{width:720,height:1199}])for(const cell of [{left:0,right:60,top:40,bottom:98},{left:660,right:720,top:1100,bottom:1158},{left:300,right:420,top:500,bottom:558}]){
  const p=placeDetailPop(cell,470,viewport);
  assert.ok(p.left>=8&&p.left+392<=viewport.width-8,'inside horizontally');assert.ok(p.top>=8,'inside at the top');
 }
});
test('send validation only marks begun rows and uses the current correction draft',()=>{
 const rows=[{key:'a',productId:null,raw:{weight:'12.5'}},{key:'b',productId:'p',raw:{weight:''}},{key:'c',productId:null,raw:{weight:''}},{key:'d',productId:'q',recorded:true,original:{gross:'20',deduction:'2'}}];
 assert.deepEqual(missingDetailFields(rows),[{key:'a',ordinal:1,field:'itemId'},{key:'b',ordinal:2,field:'weight'}]);
 assert.deepEqual(missingDetailFields(rows,'b',{itemId:'p',weight:'2'}),[{key:'a',ordinal:1,field:'itemId'}]);
 assert.equal(detailRowNet(rows[3]),'18');
 assert.equal(detailRowNet({recorded:false,raw:{weight:'0.3',deductionWeight:'0.1'}}),'0.2');
});


test('five measurement preview and send guard use the same raw values while legacy precision stays unchanged',()=>{
 const raw={itemId:'7',unitCode:'kg',weight:'85.20',deductionWeight:'3.20',tareWeight:'5.200',dustRate:'5.00'};
 const row={key:'five',productId:'7',recorded:false,raw};
 assert.equal(detailRowNet(row),'72.8');assert.equal(detailNetTotal([row]),'72.8');
 assert.deepEqual(missingDetailFields([row]),[]);
 assert.equal(missingDetailFields([row],'five',{...raw,dustRate:'101'})[0].field,'dustRate');
 assert.equal(missingDetailFields([row],'five',{...raw,tareWeight:'90'})[0].field,'tareWeight');
 assert.equal(detailRowNet(row,{...raw,dustRate:''}),'76.8');assert.equal(raw.dustRate,'5.00');
 const legacy={...row,raw:{itemId:'7',unitCode:'kg',weight:'1.005',deductionWeight:'0'}};
 assert.equal(detailRowNet(legacy),'1.005');assert.equal(detailRowNet({...legacy,raw:{...legacy.raw,tareWeight:'0'}}),'1.01');
 assert.equal(detailNetTotal([{...legacy,raw:{...legacy.raw,weight:'99999.90000000000000000001'}}]),'0.0');
});

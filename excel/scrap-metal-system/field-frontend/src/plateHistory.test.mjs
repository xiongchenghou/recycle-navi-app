import test from 'node:test';
import assert from 'node:assert/strict';
import { plateCandidates, needsCandidateReview } from './plateHistory.mjs';
import { candidateReviewRequired, quickCreatePending, settleCandidateMark } from './plateHistory.mjs';

test('same number keeps different and incomplete plates, deduplicates only exact four fields',()=>{
  const partial={number:'998',region:'相模',kind:'',kana:''};
  const full={number:'998',region:'相模',kind:'400',kana:'そ',customerName:'not for field',visitId:'old'};
  const tokyo={number:'998',region:'品川',kind:'300',kana:''};
  const results=plateCandidates([partial,full,full,tokyo,{number:'999'}],'998');
  assert.equal(results.length,3);
  assert.deepEqual(results[0],{region:'相模',kind:'400',kana:'そ',number:'998'});
  assert.deepEqual(results[2],{region:'相模',kind:'',kana:'',number:'998'});
  assert.equal(results.some(p=>'customerName' in p||'visitId' in p),false);
});
test('no number or unmatched number returns no candidates without modifying history',()=>{
  const history=[{number:'998',region:'相模'}];
  assert.deepEqual(plateCandidates(history,''),[]);
  assert.deepEqual(plateCandidates(history,'0098'),[]);
  const candidates=plateCandidates(history,'998');candidates[0].region='横浜';
  assert.equal(history[0].region,'相模');
});

test('creating a visit cannot bypass three same-number plates without an explicit choice',()=>{
  const choices=plateCandidates(['函館','室蘭','練馬'].map(region=>({number:'7',region})),'7');
  assert.equal(needsCandidateReview('7',choices,null),true);
  assert.equal(needsCandidateReview('7',choices,{number:'7',action:'selected'}),false);
  assert.equal(needsCandidateReview('7',choices,{number:'7',action:'skip'}),false);
  assert.equal(needsCandidateReview('7',choices,{number:'7',action:'closed'}),true);
});

test('a choice for a different number never bypasses review; unmatched numbers need no review',()=>{
  const choices=plateCandidates([{number:'7',region:'函館'}],'7');
  assert.equal(needsCandidateReview('7',choices,{number:'77',action:'skip'}),true);
  assert.equal(needsCandidateReview('41',[],null),false);
});

test('candidates match by numeric plate value, not by string (B13)', () => {
  const found = plateCandidates([{ region: '相模', kind: '400', kana: 'そ', number: '0887' }], '887');
  assert.equal(found.length, 1);
  assert.equal(found[0].number, '887');
});

test('number 0 is a shared "no car" mark, so it never offers plate candidates', () => {
  const history=[{region:'相模',kind:'300',kana:'あ',number:'0'},{region:'横浜',kind:'400',kana:'さ',number:'0'}];
  assert.deepEqual(plateCandidates(history,'0'),[]);
  assert.deepEqual(plateCandidates(history,'0000'),[]);
});

test('candidate review: new visits always; an edited visit only while its field check is pending (office never)',()=>{
  const found=[{region:'相模',kind:'300',kana:'あ',number:'8359'}];
  assert.equal(candidateReviewRequired({isNew:true},'8359',found,null),true);
  assert.equal(candidateReviewRequired({isNew:false},'8359',found,null),false);
  assert.equal(candidateReviewRequired({isNew:false,pendingCheck:true},'8359',found,null),true);
  assert.equal(candidateReviewRequired({isNew:false,pendingCheck:true},'8359',found,{number:'8359',action:'skip'}),false);
  assert.equal(candidateReviewRequired({isNew:false,pendingCheck:true},'4102',[],null),false);
});
test('a visit created on the way back is marked 候補未確認 only when candidates exist and none was chosen/skipped yet',()=>{
  const history=[{region:'相模',kind:'300',kana:'あ',number:'8359'}];
  assert.equal(quickCreatePending({quick:true,number:'8359',history}),true);
  assert.equal(quickCreatePending({quick:false,number:'8359',history}),false);
  assert.equal(quickCreatePending({quick:true,number:'4102',history}),false);
  assert.equal(quickCreatePending({quick:true,number:'0',history:[...history,{region:'',kind:'',kana:'',number:'0'}]}),false);
  assert.equal(quickCreatePending({quick:true,number:'',history}),false);
  assert.equal(quickCreatePending({quick:true,number:'8359',history,decision:{number:'8359',action:'selected'}}),false);
  assert.equal(quickCreatePending({quick:true,number:'8359',history,decision:{number:'8359',action:'skip'}}),false);
  assert.equal(quickCreatePending({quick:true,number:'8359',history,decision:{number:'835',action:'skip'}}),true);
});
test('only the field clears the 候補未確認 mark when it saves the vehicle details (the office flow is unchanged)',()=>{
  const visit={id:'V',candidatesPending:true,plate:{number:'8359'}};
  assert.equal(settleCandidateMark(visit,'field').candidatesPending,undefined);
  assert.equal(settleCandidateMark(visit,'office').candidatesPending,true);
  assert.deepEqual(settleCandidateMark({id:'W'},'field'),{id:'W'});
});

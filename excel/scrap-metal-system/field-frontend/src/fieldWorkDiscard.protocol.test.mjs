import test from 'node:test';
import assert from 'node:assert/strict';
import {producerBusinessArray} from './fieldProducerCommand.mjs';
import {decodeFieldProducerReply} from './fieldProducerReply.mjs';
const workId='55555555-5555-4555-8555-555555555555',digest='a'.repeat(64);
const command={requestId:'discard-1',workId,epoch:1,expectedWorkSeq:3,clientSeq:7,type:'discardWork',payload:{pendingContext:null}};
test('discard keeps the existing work-level digest shape, excluding line and financial fields',()=>{
 assert.deepEqual(producerBusinessArray(command),[workId,1,3,7,'discardWork',null]);
 for(const extra of [{amount:'1'},{lineId:'line-1'},{reason:'x'}])assert.throws(()=>producerBusinessArray({...command,...extra}));
 assert.throws(()=>producerBusinessArray({...command,payload:{pendingContext:null,amount:100}}));
});
for(const reasonCode of ['FIELD_TERMINAL_REQUIRED','WORK_ALREADY_SUBMITTED','PC_TAB_CREATED','WORK_HAS_ASSOCIATIONS'])test(`trusted ${reasonCode} refusal retains the visit`,()=>{
 const result={action:'discardWork',requestId:command.requestId,workId,outcome:'rejected',reasonCode,changed:false,cursor:null,affectedLines:[],recordedSources:[],tombstones:null,fieldState:null};
 assert.equal(decodeFieldProducerReply({wireVersion:'field-producer/1',kind:'write',result,digestVersion:'sw-digest/2',digest},{action:'discardWork',requestId:command.requestId,workId,digest}).outcome,'rejected');
});

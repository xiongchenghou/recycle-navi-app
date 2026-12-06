import test from 'node:test';
import assert from 'node:assert/strict';
import { leaveConnection } from './leaveConnection.mjs';
test('explicit exit delegates to the same session and fences the mounted UI only after success',async()=>{
 let leaves=0,pairs=0,fences=0;
 const session={leave:async()=>{leaves++;return {status:'left'};},pair(){pairs++;}};
 await leaveConnection(session,()=>fences++);
 assert.equal(leaves,1);assert.equal(pairs,0);assert.equal(fences,1);
});
test('unknown exit never fences or pairs; explicit retry uses the same session',async()=>{
 let leaves=0,pairs=0,fences=0;
 const session={leave:async()=>{if(++leaves===1)throw Error('FIELD_LEAVE_FAILED');return {status:'left'};},pair(){pairs++;}};
 await assert.rejects(leaveConnection(session,()=>fences++));
 assert.equal(leaves,1);assert.equal(fences,0);
 await leaveConnection(session,()=>fences++);
 assert.equal(leaves,2);assert.equal(fences,1);assert.equal(pairs,0);
});

const failure=code=>Object.assign(new Error(code),{code});

// One private lane per original qualification/work, shared by all readings.
// Hold a turn through prepare, durable original, outcome and whole-view settle.
// This allocates no reservation: only journal.commitPrepared advances the seq.
// The caller still owns reading selection, unresolved-result and write guards.
export function createFieldWorkSequenceLane({journal,workId,requireExisting=true,canUse=()=>true}) {
 if(!journal||typeof journal.readNextSeq!=='function'||typeof workId!=='string'||
  !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(workId)||
  typeof requireExisting!=='boolean'||typeof canUse!=='function')throw failure('FIELD_SEQUENCE_INVALID');
 let tail=Promise.resolve(),existing=requireExisting,failed=false,highWater=null;
 const active=()=>{if(failed||!canUse())throw failure('FIELD_SEQUENCE_UNAVAILABLE');};
 async function read(required){
  active();
  try{const value=await journal.readNextSeq(workId,{requireExisting:required});active();
   if(!Number.isSafeInteger(value)||value<0||Object.is(value,-0))throw failure('FIELD_SEQUENCE_INVALID');
   if(highWater!==null&&value<highWater)throw failure('FIELD_JOURNAL_SEQUENCE_CONFLICT');
   highWater=value;return value;
  }catch(error){failed=true;throw error;}
 }
 return Object.freeze({
  run(operation){
   if(typeof operation!=='function')return Promise.reject(failure('FIELD_SEQUENCE_INVALID'));
   const turn=tail.then(async()=>{
    const seq=await read(existing);
    if(seq===Number.MAX_SAFE_INTEGER)throw failure('FIELD_COUNTER_EXHAUSTED');
    let result,error,threw=false;
    try{active();result=await operation(seq);}catch(e){error=e;threw=true;}
    // Even a lost ACK has committed a durable original. Remember that fact so
    // the next turn cannot turn a missing high water into a new seq-zero lane.
    const next=await read(existing);
    if(next>0)existing=true;
    if(next!==seq&&next!==seq+1){failed=true;throw failure('FIELD_JOURNAL_SEQUENCE_CONFLICT');}
    if(threw)throw error;
    if(next!==seq+1){failed=true;throw failure('FIELD_SEQUENCE_NOT_COMMITTED');}
    return result;
   });
   tail=turn.catch(()=>{});return turn;
  },
 });
}

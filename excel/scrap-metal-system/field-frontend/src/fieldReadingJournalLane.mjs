import { captureFieldJournalValue as capture } from './fieldRecoveryJournal.mjs';

const fail=(code='FIELD_READING_JOURNAL_INVALID')=>{throw Object.assign(new Error(code),{code});};
const keys=['workId','lineId','readingId'];
const blank={itemId:'',unitCode:'',weight:'',deductionWeight:''};
const exact=(v,names)=>{if(!v||Array.isArray(v)||Object.keys(v).length!==names.length||names.some(k=>!Object.hasOwn(v,k)))fail();};
const sameIdentity=(a,b)=>keys.every(k=>a[k]===b[k]);

// One private lane per stable reading, reused by the controller and the client
// dispatch gate. Serializes journal mutations, NOT HTTP or authorization.
// Never return credentials, infer outcomes, replay a request or reset a seq.
export function createFieldReadingJournalLane({journal,identity,canUse=()=>true}) {
  const ids=capture(identity);exact(ids,keys);
  if(typeof ids.workId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(ids.workId)||
    keys.slice(1).some(k=>typeof ids[k]!=='string'||!ids[k])||typeof canUse!=='function'||
    !journal||['read','create','saveIntent','commitPrepared','markResolved','settle'].some(k=>typeof journal[k]!=='function'))fail();
  let tail=Promise.resolve(),intentFailed=false;
  const active=()=>{if(!canUse())fail('FIELD_READING_JOURNAL_INACTIVE');};
  const queue=operation=>{
    const next=tail.then(async()=>{active();const result=await operation();active();return result;});
    // Failure must not discard the original's query/result/settlement path.
    // The intent failure latch separately prohibits any further dispatch.
    tail=next.catch(()=>{});return next;
  };
  const read=async()=>{const row=await journal.read(ids);active();return row;};
  const required=async()=>{const row=await read();if(!row)fail('FIELD_READING_JOURNAL_MISSING');return row;};
  const command=p=>{
    exact(p,['requestKind','requestId','workId','digest','command']);
    if(!p.command||p.workId!==ids.workId||p.command.workId!==ids.workId||p.command.lineId!==ids.lineId||
      (p.requestKind!=='lease'&&p.command.readingId!==ids.readingId))fail();
  };
  const persistence=Object.freeze({
    async saveIntent(value){
      const c=capture(value),anchored=Object.hasOwn(c,'creationEpoch');exact(c,['identity','intent',...(anchored?['creationEpoch']:[])]);exact(c.identity,keys);
      if(!sameIdentity(c.identity,ids))fail();
      if(anchored&&(!Number.isSafeInteger(c.creationEpoch)||c.creationEpoch<0||Object.is(c.creationEpoch,-0)))fail();
      return queue(async()=>{
        if(intentFailed)fail('FIELD_READING_PERSISTENCE_FAILED');
        try{
          const row=await read();
          if(!row){
            // Only the first intent may create a new reading lane. Missing
            // restored history is not a new blank draft or a seq-zero lane.
            if(c.intent?.revision!==1)fail('FIELD_READING_JOURNAL_MISSING');
            // Exact journal validation happens before any transaction. The
            // first intent and new row commit together, without a blank-row
            // gap if validation/quota/commit fails.
            return await journal.create({...ids,acceptedRaw:blank,latestIntent:c.intent,...(anchored?{creationEpoch:c.creationEpoch}:{})});
          }
          if(anchored&&row.creationEpoch!==c.creationEpoch)fail('FIELD_JOURNAL_EPOCH_CONFLICT');
          return await journal.saveIntent({identity:ids,expectedRevision:row.revision,intent:c.intent});
        }catch(e){intentFailed=true;throw e;}
      });
    },
    async markResolved(prepared,result){
      const p=capture(prepared),r=capture(result);command(p);
      return queue(async()=>{const row=await required();return journal.markResolved({identity:ids,expectedRevision:row.revision,prepared:p,result:r});});
    },
    async settle(prepared,view){
      const p=capture(prepared),v=capture(view,true);command(p);
      return queue(async()=>{const row=await required();return journal.settle({identity:ids,expectedRevision:row.revision,prepared:p,view:v});});
    },
  });
  return Object.freeze({
    persistence,
    // A refused first write that created nothing (reopenFieldPartOnNewGoods): the journal lets go of the original so it is not parked.
    async releaseRejected(prepared){
      const p=capture(prepared);command(p);
      return queue(async()=>{const row=await required();return journal.releaseRejected({identity:ids,expectedRevision:row.revision,prepared:p});});
    },
    // The dispatch gate's own proof that a committed original never reached the network (see journal.releaseUnsent).
    async releaseUnsent(prepared){
      const p=capture(prepared);command(p);
      return queue(async()=>{const row=await required();return journal.releaseUnsent({identity:ids,expectedRevision:row.revision,prepared:p});});
    },
    // Last step before the network: records that this original is about to be handed to fetch (see journal.markDispatching).
    async markDispatching(prepared,at){
      const p=capture(prepared);command(p);
      return queue(async()=>{const row=await required();return journal.markDispatching({identity:ids,expectedRevision:row.revision,prepared:p,...(at===undefined?{}:{at})});});
    },
    async beforeDispatch(prepared,expectedRevision){
      if(expectedRevision!==undefined&&(!Number.isSafeInteger(expectedRevision)||expectedRevision<0||Object.is(expectedRevision,-0)))fail();
      const p=capture(prepared);command(p);
      return queue(async()=>{
        if(intentFailed)fail('FIELD_READING_PERSISTENCE_FAILED');
        const row=await required();
        if(expectedRevision!==undefined&&row.revision!==expectedRevision)fail('FIELD_READING_RECOVERY_REQUIRED');
        if(!row.latestIntent)fail('FIELD_READING_JOURNAL_MISSING');
        // Network dispatch belongs to the qualified client after this promise
        // resolves and after its own final permission/owner check.
        return journal.commitPrepared({identity:ids,expectedRevision:row.revision,prepared:p},()=>{});
      });
    },
  });
}

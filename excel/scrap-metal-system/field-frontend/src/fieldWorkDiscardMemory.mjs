// Memory-only lane for discarding an unsent FIELD arrival (the /field big UI keeps no IndexedDB journal; 大王 2026-10-12/10-22).
// Same shapes as fieldWorkDiscardJournalLane + fieldWorkDiscardStorage, held for this page only. If the page dies mid-flight the
// outcome is not lost: an accepted discard makes the work final (it leaves the list), a lost one leaves the arrival to delete again.
export function createFieldWorkDiscardMemory(){
 const items=new Map();let original=null;const operations=[];
 const op=p=>operations.find(o=>o.prepared.requestId===p.requestId);
 const phase=(p,next,result)=>{const o=op(p);if(o){o.phase=next;if(result)o.result=result;}else operations.push({prepared:p,phase:next,result:result??null});};
 const persistence=Object.freeze({
  async restore(){return {record:{original},operations:operations.map(o=>({...o}))};},
  async beforeSend(p){if(original)throw new Error('FIELD_DISCARD_PERSISTENCE_FAILED');original=p;},
  async markDispatching(p){phase(p,'dispatching');},
  async releaseUnsent(p){if(original?.requestId===p.requestId)original=null;operations.splice(0,operations.length,...operations.filter(o=>o.prepared.requestId!==p.requestId));},
  async markResolved(p,result){phase(p,'resolved',result);},
  async settle(p){phase(p,'settled');if(original?.requestId===p.requestId)original=null;},
  async releaseRejected(p){phase(p,'quarantined');if(original?.requestId===p.requestId)original=null;},
  async releaseHttpRefusal(p,status){phase(p,'http-refused');if(original?.requestId===p.requestId)original=null;void status;},
 });
 const metadata=Object.freeze({
  read:()=>[...items.values()],
  save(summary,requestId){const old=items.get(summary.workId);if(old&&old.requestId!==requestId)throw new Error('FIELD_DISCARD_PERSISTENCE_FAILED');items.set(summary.workId,{summary,requestId});},
  remove(workId,requestId){const old=items.get(workId);if(old&&old.requestId!==requestId)throw new Error('FIELD_DISCARD_PERSISTENCE_FAILED');items.delete(workId);},
 });
 return Object.freeze({persistence,metadata});
}

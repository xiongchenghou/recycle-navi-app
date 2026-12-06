export const validPairingCode = code => typeof code === 'string' && /^[0-9]{6}$/.test(code);

// Adapters must validate the real server contract before returning these normalized receipts.
// This UI controller neither stores credentials nor determines FIELD authorization.
export function createFieldPairingState({onPair, onLeave}) {
  let state=Object.freeze({status:'idle',code:'',error:'',busy:null}), flight, generation=0;
  const listeners=new Set();
  const update=next=>{state=Object.freeze({...state,...next}); for(const notify of listeners)notify();};
  return {
    getSnapshot:()=>state,
    subscribe:notify=>{listeners.add(notify);return ()=>listeners.delete(notify);},
    // Trusted parent calls this after local exit, closed workflow or credential invalidation.
    // It fences UI callbacks only; outstanding requests/work outcomes remain the parent's concern.
    invalidate(){generation++;flight=undefined;update({status:'idle',code:'',error:'',busy:null});},
    setCode(code){if(!state.busy && state.status!=='paired' && typeof code==='string')update({code,status:'idle',error:''});},
    pair(){
      if(state.busy)return flight;
      if(state.status==='paired')return Promise.resolve();
      if(!validPairingCode(state.code)){update({status:'error',error:'invalid-code'});return Promise.resolve();}
      const code=state.code, requestGeneration=generation;
      update({status:'pending',busy:'pair',error:''});
      flight=(async()=>{
        try {
          const receipt=await onPair(code);
          if(requestGeneration!==generation)return;
          // The registration entry took the code to its own page (choose / name / waiting): nothing to announce here.
          if(receipt?.status==='entry'){update({status:'idle',code:'',error:'',busy:null});return;}
          if(receipt?.status!=='paired')throw new Error('Unconfirmed pairing');
          update({status:'paired',code:'',error:'',busy:null});
        } catch(error) {
          // The server explicitly refused the code (wrong, used, expired, too many tries: the page cannot tell which) vs anything else.
          if(requestGeneration===generation)update({status:'error',error:error?.code==='FIELD_PAIRING_FAILED'?'pair-refused':'pair-failed',busy:null});
        }
      })();
      return flight;
    },
    leave(){
      if(state.busy)return flight;
      if(state.status!=='paired')return Promise.resolve();
      const requestGeneration=generation;
      update({busy:'leave',error:''});
      flight=(async()=>{
        try {
          const receipt=await onLeave();
          if(requestGeneration!==generation)return;
          if(receipt?.status!=='left')throw new Error('Unconfirmed leave');
          update({status:'idle',code:'',error:'',busy:null});
        } catch {if(requestGeneration===generation)update({status:'paired',error:'leave-failed',busy:null});}
      })();
      return flight;
    }
  };
}

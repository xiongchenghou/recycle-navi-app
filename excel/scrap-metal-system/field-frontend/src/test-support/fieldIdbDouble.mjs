// Node event/transaction boundary double only. Not a browser durability emulator.
export function makeIdbDouble() {
  const stores = new Map(), transactions = [];
  let fault = null, faultMode = null, hold = false;const versions=new Map();
  const db = {
    objectStoreNames: { contains: name => stores.has(name) },
    createObjectStore(name) { stores.set(name, new Map()); },
    close() {},
    transaction(names, mode) {
      if(names.some(name=>!stores.has(name)))throw new Error('missing store');
      const failure = faultMode===null||faultMode===mode?fault:null;
      if(failure!==null){fault=null;faultMode=null;}
      if (failure === 'transaction') throw new Error('transaction');
      let pending = 0, ended = false, timer = null;
      const copies = new Map(names.map(name => [name, new Map(stores.get(name))]));
      const tx = {
        mode, error: null, held: hold,
        abort() {
          if (ended) return;
          ended = true; clearImmediate(timer); this.error = new Error('abort');
          setImmediate(() => this.onabort?.());
        },
        commit() { if (failure === 'commit') throw new Error('commit'); finish(); },
        release() { this.held = false; finish(); },
        objectStore(name) {
          if (!copies.has(name)) throw new Error('wrong store');
          const request = operation => {
            pending++; const req = {};
            setImmediate(() => {
              if (ended) return;
              try { req.result = operation(); req.onsuccess?.(); }
              catch (error) { req.error = error; req.onerror?.(); tx.abort(); }
              pending--; finish();
            });
            return req;
          };
          return {
            get: key => request(() => structuredClone(copies.get(name).get(key))),
            openCursor: range => {
              const entries=[...copies.get(name)].filter(([key])=>range.includes(key)).sort(([a],[b])=>a<b?-1:a>b?1:0);
              let index=0;const req={};
              const next=()=>{
                pending++;
                setImmediate(()=>{
                  if(ended)return;
                  try{
                    const entry=entries[index++];let continued=false;
                    req.result=entry?{key:entry[0],value:structuredClone(entry[1]),continue(){if(continued)throw Error('cursor already advanced');continued=true;next();}}:null;
                    req.onsuccess?.();
                  }catch(error){req.error=error;req.onerror?.();tx.abort();}
                  pending--;finish();
                });
              };
              next();return req;
            },
            put: (value, key) => request(() => {
              if (mode !== 'readwrite') throw new Error('readonly');
              if (failure === 'quota') throw new Error('quota');
              copies.get(name).set(key, structuredClone(value)); return key;
            }),
            clear: () => request(() => {
              if (mode !== 'readwrite') throw new Error('readonly');
              copies.get(name).clear();
            }),
          };
        },
      };
      function finish() {
        if (ended || pending || tx.held) return;
        clearImmediate(timer);
        timer = setImmediate(() => {
          if (ended || pending || tx.held) return;
          if (failure === 'abort') { tx.abort(); return; }
          ended = true;
          if (mode === 'readwrite') for (const [name, copy] of copies) stores.set(name, copy);
          tx.oncomplete?.();
        });
      }
      transactions.push(tx); return tx;
    },
  };
  return {
    stores, transactions,
    keyRange:{bound(lower,upper,lowerOpen=false,upperOpen=false){
      if(typeof lower!=='string'||typeof upper!=='string'||lower>upper)throw Error('invalid range');
      return {includes:key=>(lowerOpen?key>lower:key>=lower)&&(upperOpen?key<upper:key<=upper)};
    }},
    setFault(value,mode=null) { fault = value;faultMode=mode; },
    setHold(value) { hold = value; },
    open(name='default',version=1) {
      const req = {}, failure = fault; fault = null;
      setImmediate(() => {
        if (failure === 'open') { req.error = new Error('open'); req.onerror?.(); return; }
        if (failure === 'blocked') { req.onblocked?.(); return; }
        req.result = db;
        if(version>(versions.get(name)??0)){req.onupgradeneeded?.();versions.set(name,version);}
        req.onsuccess?.();
      });
      return req;
    },
  };
}

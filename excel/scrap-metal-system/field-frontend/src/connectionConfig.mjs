// apiBaseUrl must come from controlled build configuration, never location/query parameters.
// createPorts is the existing frozen createFieldPairingPorts factory supplied by the composition root.
export function resolveFieldConnection({apiBaseUrl,ports,createPorts}={}) {
  const complete=value=>value && ['join','qualification','leave'].every(key=>typeof value[key]==='function');
  if(ports!==undefined)return complete(ports)?{mode:'real',ports}:{mode:'unavailable'};
  if(apiBaseUrl===undefined || apiBaseUrl==='')return {mode:'demo'};
  if(typeof apiBaseUrl!=='string' || typeof createPorts!=='function')return {mode:'unavailable'};
  try {
    const ports=createPorts({apiBaseUrl});
    return complete(ports)?{mode:'real',ports}:{mode:'unavailable'};
  } catch {return {mode:'unavailable'};}
}

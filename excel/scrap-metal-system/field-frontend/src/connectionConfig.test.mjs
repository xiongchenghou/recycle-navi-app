import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveFieldConnection } from './connectionConfig.mjs';
const ports={join(){},qualification(){},leave(){}};
test('no configuration preserves demo and does not construct ports',()=>{
 let calls=0;
 assert.deepEqual(resolveFieldConnection({createPorts(){calls++;}}),{mode:'demo'});
 assert.equal(calls,0);
});
test('controlled configuration constructs only frozen pairing ports without invoking network actions',()=>{
 const destinations=[];
 const state=resolveFieldConnection({apiBaseUrl:'https://field.example',createPorts(args){destinations.push(args);return ports;}});
 assert.equal(state.mode,'real');assert.equal(state.ports,ports);
 assert.deepEqual(destinations,[{apiBaseUrl:'https://field.example'}]);
});
test('injected ports activate real mode without query string or config host selection',()=>{
 const state=resolveFieldConnection({ports,createPorts(){throw Error('must not construct');}});
 assert.equal(state.mode,'real');assert.equal(state.ports,ports);
});
test('present invalid configuration fails closed instead of falling back to demo or leaking errors',()=>{
 for(const settings of [{apiBaseUrl:'bad',createPorts(){throw Error('credential secret');}},{apiBaseUrl:3},{ports:{}},{apiBaseUrl:'https://field.example'}]){
  assert.deepEqual(resolveFieldConnection(settings),{mode:'unavailable'});
 }
});
test('incomplete injected ports cannot silently select demo even with blank config',()=>{
 for(const ports of [null,{}, {join(){},leave(){}}])assert.equal(resolveFieldConnection({ports}).mode,'unavailable');
});

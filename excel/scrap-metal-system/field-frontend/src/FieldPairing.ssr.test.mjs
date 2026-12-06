import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
const runtime=new URL('../node_modules/',import.meta.url).pathname;
const result=await build({entryPoints:[new URL('./FieldPairing.jsx',import.meta.url).pathname],bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'existing-react',setup(b){b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},args=>({path:"file://"+runtime+(args.path==='react'?'react/index.js':'react/jsx-runtime.js'),external:true}));}}]});
const {FieldPairing}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
test('four languages render an idle form with no fabricated pairing result',async()=>{
  for(const locale of ['ja','zh','en','vi']){
    let pairCalls=0,leaveCalls=0;
    const html=renderToStaticMarkup(React.createElement(FieldPairing,{locale,onPair:()=>{pairCalls++;},onLeave:()=>{leaveCalls++;}}));
    assert.ok(html.includes('inputMode="none"')); assert.ok(html.includes('autoComplete="off"'));
    assert.ok(html.includes('type="submit" disabled=""')); assert.ok(!html.includes('role="status"'));
    assert.equal(pairCalls,0);assert.equal(leaveCalls,0);
  }
});
test('hidden pairing panel retains its mounted state boundary and hides its UI',()=>{
  const html=renderToStaticMarkup(React.createElement(FieldPairing,{hidden:true}));
  assert.ok(html.includes('hidden=""'));assert.ok(html.includes('field-pairing-code'));
});

test('the pairing page is a touch page: an on-screen digit keypad drives the code box, the OS keyboard stays down, a hardware keyboard still works',()=>{
  for(const locale of ['ja','zh','en','vi']){
    const html=renderToStaticMarkup(React.createElement(FieldPairing,{locale,onPair(){},onLeave(){}}));
    assert.ok(html.includes('c-keypad'),locale);assert.ok(html.includes('data-layout="integer"'),locale);
    assert.ok(html.includes('inputMode="none"'),`${locale}: on-screen keyboard stays down`);
    assert.ok(html.includes('id="field-pairing-code"'),`${locale}: the code box remains for a hardware keyboard`);
    assert.ok(html.includes('type="submit" disabled=""'),`${locale}: connect is off until six digits`);
  }
});

test('no standing reassurance note on the pairing page (D batch 2): only the code, the keypad and connect',()=>{
  for(const locale of ['ja','zh','en','vi']){
    const html=renderToStaticMarkup(React.createElement(FieldPairing,{locale,onPair(){},onLeave(){}}));
    assert.ok(!html.includes('c-field-pairing-note'),locale);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
// Actual component event wiring; not a browser or React scheduler test.
const built=await build({entryPoints:[new URL('./ui/AlertDialog.jsx',import.meta.url).pathname],bundle:true,write:false,format:'esm',jsx:'automatic',plugins:[{name:'dialog-events',setup(b){
 b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},a=>({path:a.path,namespace:'dialog-events'}));
 b.onResolve({filter:/Locale\.jsx$/},()=>({path:'locale',namespace:'dialog-events'}));
 b.onLoad({filter:/.*/,namespace:'dialog-events'},a=>({contents:a.path==='locale'?'export const useT=()=>x=>x;':a.path==='react'?'export const useEffect=()=>{},useId=()=>"id";':'export const Fragment="fragment";export const jsx=(type,props)=>({type,props});export const jsxs=jsx;'}));
}}]});
const { AlertDialog }=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('single-reading dialog backdrop dismisses only that pending intent, not clicks inside or confirmation',()=>{
 let cancelled=0,confirmed=0;
 const tree=AlertDialog({title:'reading',dismissOnBackdrop:true,cancel:{onClick(){cancelled++;}},confirm:{label:'delete',onClick(){confirmed++;}}});
 const backdrop={},inside={};
 assert.equal(typeof tree.props.onClick,'function');
 tree.props.onClick({target:inside,currentTarget:backdrop});assert.equal(cancelled,0);
 tree.props.onClick({target:backdrop,currentTarget:backdrop});assert.equal(cancelled,1);assert.equal(confirmed,0);
});
test('other dialogs do not acquire backdrop dismissal implicitly',()=>{
 let calls=0;
 const tree=AlertDialog({title:'existing',cancel:{onClick(){calls++;}}});
 tree.props.onClick?.({target:null,currentTarget:null});assert.equal(calls,0);
});

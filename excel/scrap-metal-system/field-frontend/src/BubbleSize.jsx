import { createContext, useContext, useState } from 'react';
import { CARD_SCALE } from './bubbleLayout.mjs';
const SizeContext=createContext(null);
export function BubbleSizeProvider({children,fixed=false}) {
  // `fixed`: the field terminals always draw the standard car size (a stored bigger size from another screen must not blow the cars up).
  const [size,setSize]=useState(()=>{if(fixed)return 'small';try {const value=localStorage.getItem('bubble-size');return CARD_SCALE[value]?value:'small';}catch{return 'small';}});
  const [revision,setRevision]=useState(0);
  const changeSize=value=>{if(!CARD_SCALE[value]||value===size)return;setSize(value);setRevision(n=>n+1);try{localStorage.setItem('bubble-size',value);}catch{/* Size remains usable when browser storage is unavailable. */}};
  return <SizeContext.Provider value={{size,revision,changeSize}}>{children}</SizeContext.Provider>;
}
export const useBubbleSize=()=>useContext(SizeContext);

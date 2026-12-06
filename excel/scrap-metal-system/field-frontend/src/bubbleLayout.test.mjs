import test from 'node:test';
import assert from 'node:assert/strict';
import {BOARD_FIT_MAX,boardFit,boardGrid,CARD_SCALE,oneColumnWidth,REMOVE_REACH,ZONE_BODY_PAD} from './bubbleLayout.mjs';
// Task 20 — V3 「車牌在下」 (owner 09-26): narrow, taller bubbles; state line, feature, then the plate at the foot.
// Zone body sizes measured on the board (3 : 2): width of each zone body's content box, height of the bodies.
const VP={
  '1024x661':{work:570.4,waiting:373.6,height:507},
  '1180x820':{work:664,waiting:436,height:666},
  '1280x680':{work:724,waiting:476,height:526},
  '820x1180':{work:448,waiting:292,height:1026},
  '960x480':{work:532,waiting:348,height:326},
};
const fitAt=(vp,size='small')=>boardFit([{width:VP[vp].work,waiting:false},{width:VP[vp].waiting,waiting:true}],VP[vp].height,size);
const gridAt=(vp,waiting,size='small')=>boardGrid(VP[vp][waiting?'waiting':'work'],waiting,size,fitAt(vp,size));

test('V3 at 1024×661 小 = the artboard: 166 × 147 bubbles, work zone 3 per row, waiting zone 2 per row, 22 / 24 apart',()=>{
  assert.equal(fitAt('1024x661'),1);
  assert.deepEqual(gridAt('1024x661',false),{columns:3,gap:{x:22,y:24},inset:{top:16,left:12,right:4},card:{width:166,height:147},scale:1});
  assert.deepEqual(gridAt('1024x661',true),{columns:2,gap:{x:22,y:24},inset:{top:16,left:12,right:4},card:{width:166,height:147},scale:1});
});
test('all 10 demo visits (7 work + 3 waiting) fit the 1024×661 小 zone bodies without scrolling',()=>{
  for(const [waiting,visits] of [[false,7],[true,3]]){
    const {columns,card,gap,inset}=gridAt('1024x661',waiting);
    const rows=Math.ceil(visits/columns);
    assert.ok(inset.top+rows*card.height+(rows-1)*gap.y<=VP['1024x661'].height,`${waiting?'waiting':'work'}: ${rows} rows`);
  }
});
test('1180×820 小: still 3 per row, the whole bubble scaled up to fill the row (artboard 196 × 174, text 19 px)',()=>{
  const fit=fitAt('1180x820');
  assert.equal(fit,1.19);
  const work=gridAt('1180x820',false),waiting=gridAt('1180x820',true);
  assert.equal(work.columns,3);assert.equal(waiting.columns,2);
  assert.deepEqual(work.card,{width:198,height:175});
  assert.deepEqual(waiting.card,{width:198,height:175});
  assert.equal(Math.round(16*work.scale),19);
});
test('1280×680 小: work zone 4 per row (narrower, 160), waiting keeps 166, both 147 tall',()=>{
  assert.equal(fitAt('1280x680'),1);
  const work=gridAt('1280x680',false),waiting=gridAt('1280x680',true);
  assert.equal(work.columns,4);assert.deepEqual(work.card,{width:160,height:147});
  assert.equal(waiting.columns,2);assert.deepEqual(waiting.card,{width:166,height:147});
});
test('portrait 820×1180 and short 960×480: never wider than 1.2 × the artboard; the short screen keeps the artboard size',()=>{
  assert.equal(fitAt('820x1180'),BOARD_FIT_MAX);
  assert.equal(gridAt('820x1180',false).columns,2);
  assert.deepEqual(gridAt('820x1180',false).card,{width:199,height:176});
  assert.equal(fitAt('960x480'),1);
  assert.deepEqual(gridAt('960x480',false).card,{width:166,height:147});
});
test('board fit: one value for both zones (same bubble height), 1 until both zones are measured, floored to 0.01',()=>{
  assert.equal(BOARD_FIT_MAX,1.2);
  assert.equal(boardFit([{width:0,waiting:false},{width:436,waiting:true}],666),1);
  assert.equal(boardFit([{width:664,waiting:false},{width:436,waiting:true}],0),1);
  for(let w=200;w<=1400;w+=13)for(let h=200;h<=1100;h+=37){
    const f=boardFit([{width:w,waiting:false},{width:w*2/3,waiting:true}],h);
    assert.ok(f>=1&&f<=BOARD_FIT_MAX,`${w} ${h}: ${f}`);
    assert.equal(Math.round(f*100)/100,f);
  }
  // A zone dragged to its one-column minimum keeps the artboard size at every card size.
  for(const size of Object.keys(CARD_SCALE))
    assert.equal(boardFit([{width:900,waiting:false},{width:oneColumnWidth(true,size),waiting:true}],900,size),1,size);
});
test('size 小/中/大: 中 and 大 scale the bubble and its badge room up and reduce columns; the board fit multiplies in',()=>{
  assert.deepEqual(CARD_SCALE,{small:1,medium:1.15,large:1.3});
  assert.deepEqual(boardGrid(570.4,false,'small'),boardGrid(570.4,false));
  const at1024=size=>[gridAt('1024x661',false,size),gridAt('1024x661',true,size)];
  assert.deepEqual(['small','medium','large'].map(size=>at1024(size).map(g=>g.columns)),[[3,2],[2,1],[2,1]]);
  assert.deepEqual(['small','medium','large'].map(size=>at1024(size)[0].card),[{width:166,height:147},{width:191,height:169},{width:216,height:191}]);
  assert.deepEqual(['small','medium','large'].map(size=>at1024(size)[0].inset),[{top:16,left:12,right:4},{top:18,left:14,right:4},{top:21,left:16,right:4}]);
  // 1180×820: every size keeps its step over the smaller one (小 < 中 < 大).
  const widths=['small','medium','large'].map(size=>gridAt('1180x820',false,size).card.width);
  assert.ok(widths[0]<widths[1]&&widths[1]<widths[2],widths.join(' '));
  assert.deepEqual(boardGrid(570.4,false,'huge'),boardGrid(570.4,false));
});
test('every row fits its zone; a bubble is never wider than the artboard × scale, and never narrower than the floor when it shares a row',()=>{
  for(const size of Object.keys(CARD_SCALE))for(const fit of [1,1.07,1.19,1.2])
    for(let width=150;width<=1400;width+=7)
      for(const waiting of [false,true]){
        const grid=boardGrid(width,waiting,size,fit);
        const used=grid.inset.left+grid.inset.right+grid.columns*grid.card.width+(grid.columns-1)*grid.gap.x;
        assert.ok(used<=width+.5,`${size} ${fit} ${width}: row ${used} wider than the zone`);
        assert.ok(grid.card.width<=Math.round(166*grid.scale),`${size} ${fit} ${width}: ${grid.card.width}`);
        if(grid.columns>1)assert.ok(grid.card.width>=Math.round((waiting?166:158)*grid.scale),`${size} ${fit} ${width}: ${grid.card.width}`);
        assert.equal(grid.card.height,Math.round(147*grid.scale));
      }
});
test('the × (44×44, reaching past the bubble corner) is never clipped by the zone body and keeps ≥8 px from the neighbouring bubbles',()=>{
  // REMOVE_REACH (how far the × hit box reaches past the bubble's top-right corner) and ZONE_BODY_PAD (where the
  // zone body clips) are what BubbleBoard.css draws: it reads them as custom properties set from these constants.
  assert.deepEqual(REMOVE_REACH,{top:16,right:14});
  for(const size of Object.keys(CARD_SCALE))for(const fit of [1,1.19,1.2])
    for(let width=150;width<=1400;width+=7)
      for(const waiting of [false,true]){
        const {gap,inset,card,columns}=boardGrid(width,waiting,size,fit);
        const used=inset.left+columns*card.width+(columns-1)*gap.x;
        // Right column: room between the bubble's right edge and the clip edge.
        assert.ok(width-used+ZONE_BODY_PAD.right>=REMOVE_REACH.right,`${size} ${width}: × clipped on the right`);
        // First row: room above the bubble's top edge.
        assert.ok(inset.top+ZONE_BODY_PAD.top>=REMOVE_REACH.top,`${size}: × clipped at the top`);
        // Next column / row above: ≥ 8 px between the × hit box and that bubble.
        if(columns>1)assert.ok(gap.x-REMOVE_REACH.right>=8,`${size} ${width}: × ${gap.x-REMOVE_REACH.right} px from the next column`);
        assert.ok(gap.y-REMOVE_REACH.top>=8,`${size}: × ${gap.y-REMOVE_REACH.top} px from the row above`);
      }
});

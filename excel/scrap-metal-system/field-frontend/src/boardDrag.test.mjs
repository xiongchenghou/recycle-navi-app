import test from 'node:test';
import assert from 'node:assert/strict';
import * as drag from './boardDrag.mjs';
test('free drops use the whole canvas and clamp only at its actual edges',()=>{
  assert.equal(typeof drag.placeBubble,'function');
  assert.deepEqual(drag.placeBubble({x:300,y:480},{width:650,height:650},{width:180,height:160},[]),{x:300,y:480});
  assert.deepEqual(drag.placeBubble({x:900,y:900},{width:650,height:650},{width:180,height:160},[]),{x:470,y:490});
});
test('overlapping drops find nearby free space; full canvas rejects instead of overlapping',()=>{
  assert.equal(typeof drag.placeBubble,'function');
  const occupied=[{x:0,y:0,width:180,height:160}];
  const result=drag.placeBubble({x:20,y:20},{width:400,height:500},{width:180,height:160},occupied);
  assert.ok(result.x>=188||result.y>=168);
  assert.equal(drag.placeBubble({x:0,y:0},{width:180,height:160},{width:180,height:160},occupied),null);
});
test('a release uses the final pointer, not a stale move or the pending animation frame',()=>{
  const held={x:280,y:220,left:245,top:154,dx:30,dy:20};
  assert.deepEqual(drag.pointerDropPosition(held,{x:340,y:270}),{x:305,y:204});
});
test('drag geometry preserves fractional grab offsets without snapping or scaling the car',()=>{
  assert.deepEqual(drag.pointerDropPosition({x:90.5,y:175.25,left:36.25,top:154.5},{x:101.75,y:164}),{x:47.5,y:143.25});
});
test('releasing back at the grab point returns the original top-left even after large moves',()=>{
  assert.deepEqual(drag.pointerDropPosition({x:960,y:235,left:907.59375,top:154,dx:-500,dy:350},{x:960,y:235}),{x:907.59375,y:154});
});

// Task 18 (D6 「可以拖到本区任意位置」): a bubble stays exactly where it is dropped; an overlap moves it the
// smallest distance that clears it. Card sizes come from boardGrid (and one narrow / tall card for the
// planned shape), so nothing here depends on today's 265 × 84.
import {boardGrid,REMOVE_REACH,REMOVE_SIZE,BUBBLE_GAP} from './bubbleLayout.mjs';
const CARDS=[
  ...['small','medium','large'].map(size=>{const g=boardGrid(570.4,false,size);return {name:size,card:{width:g.card.width,height:g.card.height},gap:g.gap};}),
  {name:'narrow-tall',card:{width:150,height:170},gap:BUBBLE_GAP},
];
const area={width:560,height:480};
// Separation of two boxes: the larger of the two axis gaps (0 when they overlap on both axes).
const sep=(a,b)=>Math.max(b.x-(a.x+a.width),a.x-(b.x+b.width),b.y-(a.y+a.height),a.y-(b.y+b.height));
const removeBox=r=>({x:r.x+r.width+REMOVE_REACH.right-REMOVE_SIZE,y:r.y-REMOVE_REACH.top,width:REMOVE_SIZE,height:REMOVE_SIZE});
const clear=(p,card,occupied,gap)=>occupied.every(r=>{const a={...p,...card};return a.x+a.width+gap.x<=r.x||r.x+r.width+gap.x<=a.x||a.y+a.height+gap.y<=r.y||r.y+r.height+gap.y<=a.y;});
// Deterministic pseudo-random numbers so a failure can be replayed.
const rng=seed=>()=>((seed=Math.imul(seed^(seed>>>15),2246822519)+0x9e3779b9|0)>>>0)/2**32;

test('D6: a drop on free space keeps the exact point, fractions included, at every card size',()=>{
  for(const {name,card,gap} of CARDS){
    const occupied=[{x:0,y:0,...card}];
    const p={x:card.width+gap.x+3.25,y:gap.y+card.height+17.5};
    if(p.x+card.width>area.width)p.x=0;
    assert.deepEqual(drag.placeBubble(p,area,card,occupied,gap),p,name);
  }
});
test('D6: a drop past the zone edge is clamped to the edge, not moved further',()=>{
  const card={width:265,height:84};
  assert.deepEqual(drag.placeBubble({x:-30,y:-12.5},area,card,[]),{x:0,y:0});
  assert.deepEqual(drag.placeBubble({x:400,y:470},area,card,[]),{x:295,y:396});
});
test('D6: a small overlap is nudged by the smallest distance (≤ overlap + gap), never to a far edge',()=>{
  const card={width:166,height:147};
  const occupied=[{x:0,y:0,...card}];
  // 11 px short of a clear row below (147 + 24): moved straight down by those 11 px.
  assert.deepEqual(drag.placeBubble({x:100,y:160},area,card,occupied),{x:100,y:171});
  // 5 px into the column gap on the right (166 + 22): moved right by 5 px.
  assert.deepEqual(drag.placeBubble({x:183,y:30},area,card,occupied),{x:188,y:30});
  // Brute force (1 px grid) over random crowded layouts: nothing closer is clear.
  const rand=rng(18);
  for(const {name,card,gap} of CARDS){
    for(let n=0;n<40;n++){
      const occupied=[];
      for(let k=0;k<3;k++){const p={x:Math.round(rand()*(area.width-card.width)),y:Math.round(rand()*(area.height-card.height))};if(clear(p,card,occupied,gap))occupied.push({...p,...card});}
      const drop={x:Math.round(rand()*(area.width-card.width)),y:Math.round(rand()*(area.height-card.height))};
      const got=drag.placeBubble(drop,area,card,occupied,gap);
      let best=Infinity;
      for(let x=0;x<=area.width-card.width;x++)for(let y=0;y<=area.height-card.height;y++)if(clear({x,y},card,occupied,gap))best=Math.min(best,Math.hypot(x-drop.x,y-drop.y));
      if(best===Infinity){assert.equal(got,null,`${name} #${n}`);continue;}
      assert.ok(got&&clear(got,card,occupied,gap),`${name} #${n}: ${JSON.stringify(got)} overlaps`);
      const moved=Math.hypot(got.x-drop.x,got.y-drop.y);
      assert.ok(moved<=best+1e-9,`${name} #${n}: moved ${moved.toFixed(2)} but ${best.toFixed(2)} was enough`);
      // One neighbour: never more than the overlap + gap along the shortest way out that stays in the zone.
      if(occupied.length===1){
        const [r]=occupied;
        const pushes=[{x:r.x-card.width-gap.x,y:drop.y},{x:r.x+r.width+gap.x,y:drop.y},{x:drop.x,y:r.y-card.height-gap.y},{x:drop.x,y:r.y+r.height+gap.y}]
          .filter(p=>p.x>=0&&p.y>=0&&p.x<=area.width-card.width&&p.y<=area.height-card.height).map(p=>Math.max(0,Math.hypot(p.x-drop.x,p.y-drop.y)));
        const bound=clear(drop,card,occupied,gap)?0:Math.min(...pushes);
        assert.ok(moved<=bound+1e-9,`${name} #${n}: moved ${moved} > overlap + gap ${bound}`);
      }
    }
  }
});
test('D6: by default a dropped bubble keeps the board gap, so every × stays ≥ 8 px from the neighbouring bubble',()=>{
  const rand=rng(7);
  for(const {name,card} of CARDS){
    const neighbour={x:140,y:150,...card};
    for(let n=0;n<300;n++){
      const got=drag.placeBubble({x:rand()*area.width,y:rand()*area.height},area,card,[neighbour]);
      if(!got)continue;
      const mine={...got,...card};
      assert.ok(sep(removeBox(mine),neighbour)>=8,`${name}: my × ${sep(removeBox(mine),neighbour).toFixed(1)} px from the neighbour at ${JSON.stringify(got)}`);
      assert.ok(sep(removeBox(neighbour),mine)>=8,`${name}: neighbour's × ${sep(removeBox(neighbour),mine).toFixed(1)} px from me at ${JSON.stringify(got)}`);
    }
  }
});
test('D6: a zone with no clear spot returns null (the bubble goes back to where it was lifted)',()=>{
  const card={width:265,height:84};
  const full=[];for(let y=0;y+84<=480;y+=102)for(const x of [0,289])full.push({x,y,...card});
  assert.equal(drag.placeBubble({x:120,y:200},{width:554,height:480},card,full),null);
});
test('tap vs drag: the bubble lifts only after the finger has moved 8 px',()=>{
  assert.equal(drag.DRAG_THRESHOLD,8);
  assert.equal(drag.isDragMove({x:10,y:10},{x:17,y:10}),false);
  assert.equal(drag.isDragMove({x:10,y:10},{x:10,y:18}),true);
  assert.equal(drag.isDragMove({x:0,y:0},{x:5.6,y:5.6}),false);
});

// Owner 09-27: 「为什么拖拽不是可以拖拽到任意位置呢…从codex继承过来的时候，是很好用的拖拽效果的，你现在做的反而倒退了」.
// A drop keeps only the Codex-era 8 px between bubble bodies; the wider board gap is for the automatic grid only.
test('owner 09-27: a drop 8 px beside a neighbour stays exactly where it was released', () => {
  assert.equal(drag.DROP_GAP, 8);
  const card = { width: 166, height: 147 };
  const neighbour = { x: 0, y: 0, width: 166, height: 147 };
  const area = { width: 600, height: 600 };
  const beside = { x: 166 + 8, y: 30 };
  assert.deepEqual(drag.placeBubble(beside, area, card, [neighbour], drag.DROP_GAP), beside);
  const below = { x: 40, y: 147 + 8 };
  assert.deepEqual(drag.placeBubble(below, area, card, [neighbour], drag.DROP_GAP), below);
  // A real overlap is still nudged, by no more than the overlap plus 8 px.
  const onto = { x: 150, y: 20 };
  const p = drag.placeBubble(onto, area, card, [neighbour], drag.DROP_GAP);
  assert.ok(Math.hypot(p.x - onto.x, p.y - onto.y) <= (166 - 150) + 8 + 0.001, JSON.stringify(p));
});

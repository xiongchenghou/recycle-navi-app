import { BUBBLE_GAP } from './bubbleLayout.mjs';

// Where a bubble goes (D6 「可以拖到本区任意位置」, owner 09-26 「可以停在任何一个位置」): exactly the point
// it was dropped at, clamped inside the zone. When that point is too close to another bubble, it moves the
// smallest distance that clears every neighbour — a few px, never to a far edge. Also used by the board layout.
// `card` includes the decorative tail; sizes come from boardGrid, nothing here assumes a bubble size.
// "Clear" = at least `gap` ({x,y}, or one number for both) between the two boxes on one axis. The default is the
// board's own column / row gap, which is what keeps every × (REMOVE_REACH) ≥ 8 px from the next bubble.
// Why the answer is the true nearest point: each neighbour forbids one open rectangle of top-left points, so the
// free set is the zone minus those rectangles. Its nearest point to the drop is the drop itself, a projection
// onto one rectangle edge, or a corner where two edges (or an edge and the zone edge) cross — every such point
// is in xs × ys below, and the search keeps the nearest clear one. Returns null when no point is clear.
// Owner 09-27: a bubble must stay where it is dropped (「可以停在任何一个位置」), as in the Codex-era board.
// Between bubbles placed by hand only the Codex-era 8 px is kept; the wider board gap (BUBBLE_GAP) is for the
// automatic grid. If the owner packs bubbles this tightly, a × may touch the neighbour's badge — his choice.
export const DROP_GAP = 8;
export function placeBubble(point, area, card, occupied, gap=BUBBLE_GAP) {
  const g=typeof gap==='number'?{x:gap,y:gap}:gap;
  const maxX=area.width-card.width, maxY=area.height-card.height;
  if(maxX<0||maxY<0)return null;
  const clamp=(n,max)=>Math.max(0,Math.min(max,n));
  const origin={x:clamp(point.x,maxX),y:clamp(point.y,maxY)};
  const blocked=occupied.map(r=>({x0:r.x-card.width-g.x,x1:r.x+r.width+g.x,y0:r.y-card.height-g.y,y1:r.y+r.height+g.y}));
  const free=(x,y)=>blocked.every(b=>x<=b.x0||x>=b.x1||y<=b.y0||y>=b.y1);
  if(free(origin.x,origin.y))return origin;
  const xs=[origin.x,0,maxX,...blocked.flatMap(b=>[b.x0,b.x1])].filter(x=>x>=0&&x<=maxX);
  const ys=[origin.y,0,maxY,...blocked.flatMap(b=>[b.y0,b.y1])].filter(y=>y>=0&&y<=maxY);
  let best=null,bestDistance=Infinity;
  for(const x of xs)for(const y of ys){
    const distance=Math.hypot(x-origin.x,y-origin.y);
    if(distance<bestDistance&&free(x,y)){best={x,y};bestDistance=distance;}
  }
  return best;
}

// Tap vs drag: the bubble lifts only once the finger has moved this far (a tap opens the visit).
export const DRAG_THRESHOLD = 8;
export function isDragMove(start, point, threshold = DRAG_THRESHOLD) {
  return Math.hypot(point.x-start.x,point.y-start.y)>=threshold;
}

// The final pointer can be newer than the last move/paint. Preserve the original grab offset.
export function pointerDropPosition(start, point) {
  return { x: start.left + point.x - start.x, y: start.top + point.y - start.y };
}

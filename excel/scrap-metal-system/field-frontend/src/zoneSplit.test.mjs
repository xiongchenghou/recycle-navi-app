import test from 'node:test';
import assert from 'node:assert/strict';
import {boardGrid,oneColumnWidth} from './bubbleLayout.mjs';
import {DIVIDER_HANDLE,DEFAULT_SHARE,ZONE_CHROME,ZONE_GAP,ZONE_MIN,dragShare,isDoubleTap,keyShare,parseShare,ratioLabel,shareBounds,zoneMins,zoneWidths} from './zoneSplit.mjs';

// Zones row width (board width − 12 − 12 padding) and the share of it both zones get (− the 16 px gap).
const total=viewport=>viewport-24-ZONE_GAP;

test('default is 3 : 2 and at 1024×661 it gives the H2-Home zone bodies (work 570.4, waiting 373.6)',()=>{
  const mins=zoneMins('small');
  const {left,right,share}=zoneWidths(DEFAULT_SHARE,total(1024),mins);
  assert.equal(share,60);
  assert.ok(Math.abs(left-ZONE_CHROME-570.4)<.01&&Math.abs(right-ZONE_CHROME-373.6)<.01,`${left} ${right}`);
  assert.equal(boardGrid(left-ZONE_CHROME,false).columns,3,'3 : 2 keeps three work columns at 1024 (V3)');
  assert.equal(boardGrid(right-ZONE_CHROME,true).columns,2,'and two waiting columns');
});

test('one column needs this much zone body: the bubble floor plus the badge / tail insets',()=>{
  for(const size of ['small','medium','large'])for(const waiting of [false,true]){
    const w=oneColumnWidth(waiting,size),g=boardGrid(w,waiting,size),floor=Math.round((waiting?166:158)*{small:1,medium:1.15,large:1.3}[size]);
    assert.ok(g.card.width>=floor,`${size} ${waiting}: ${g.card.width} ≥ ${floor}`);
    assert.ok(boardGrid(w-1,waiting,size).card.width<floor,`${size} ${waiting}: one px less squeezes the bubble`);
  }
});

test('minimum zone width is 300, raised to what holds one bubble column at the current size',()=>{
  assert.equal(ZONE_MIN,300);
  // V3 bubbles are narrow: one column (floor + badge / tail insets + tray padding) stays under 300 at every size,
  // e.g. 大 waiting 216 + 16 + 4 + 20 = 256, so the 300 floor decides.
  for(const size of ['small','medium','large'])for(const waiting of [false,true])assert.ok(oneColumnWidth(waiting,size)+ZONE_CHROME<=ZONE_MIN,`${size} ${waiting}`);
  assert.deepEqual(zoneMins('small'),{left:300,right:300});
  assert.deepEqual(zoneMins('medium'),{left:300,right:300});
  assert.deepEqual(zoneMins('large'),{left:300,right:300});
  assert.deepEqual(zoneMins('nonsense'),zoneMins('small'));
});

test('the share is clamped so neither zone is narrower than its minimum; widths always add up to the row',()=>{
  const t=total(1024),mins=zoneMins('small');
  assert.deepEqual(shareBounds(t,mins),{min:300/t*100,max:(t-300)/t*100});
  for(const share of [-50,0,10,30.49,50,60,90,100,250]){
    const w=zoneWidths(share,t,mins);
    assert.ok(w.left>=300-1e-9&&w.right>=300-1e-9,`${share}: ${w.left} ${w.right}`);
    assert.ok(Math.abs(w.left+w.right-t)<1e-9);
  }
  assert.equal(zoneWidths(0,t,mins).left,300);
  assert.equal(zoneWidths(100,t,mins).right,300);
  assert.equal(zoneWidths(50,t,mins).share,50);
});

test('a stored share from a wider screen is re-clamped on a narrower one, not rewritten',()=>{
  // A 700 px wide screen: the waiting zone needs 300, so 3 : 2 (right 264) becomes 360 : 300.
  const w=zoneWidths(60,total(700),zoneMins('medium'));
  assert.equal(w.right,300);assert.equal(w.left,360);
});

test('when the row cannot hold both minimums, it is split in proportion to them (never negative)',()=>{
  const mins=zoneMins('large'),w=zoneWidths(60,500,mins);
  assert.ok(Math.abs(w.left/w.right-1)<1e-9);
  assert.ok(Math.abs(w.left+w.right-500)<1e-9);
  assert.deepEqual(zoneWidths(60,0,mins),{left:0,right:0,share:DEFAULT_SHARE});
  assert.deepEqual(zoneWidths(NaN,984,zoneMins('small')).share,60);
});

test('dragging: the share follows the finger from where it started, snaps to 3 : 2 and 1 : 1 within 1.5 %, and is clamped',()=>{
  const t=984,mins=zoneMins('small');
  // 1 % of 984 = 9.84 px.
  assert.equal(dragShare(60,-98.4,t,mins),50);                 // exactly 1 : 1
  assert.equal(dragShare(60,-88.56,t,mins),50);                // 51 % → snaps to 1 : 1
  assert.ok(Math.abs(dragShare(60,-78.72,t,mins)-52)<1e-9);    // 52 % stays free
  assert.equal(dragShare(50,98.4+9.84,t,mins),60);             // 61 % → snaps to 3 : 2
  assert.equal(dragShare(60,-2000,t,mins),300/t*100);          // work zone at its minimum
  assert.equal(dragShare(60,2000,t,mins),(t-300)/t*100);       // waiting zone at its minimum
});

test('keyboard: ← / → move 5 %, Home returns to 3 : 2, other keys are not handled; all clamped',()=>{
  const t=984,mins=zoneMins('small');
  assert.equal(keyShare(60,'ArrowLeft',t,mins),55);
  assert.equal(keyShare(60,'ArrowRight',t,mins),65);
  assert.equal(keyShare(40,'Home',t,mins),60);
  assert.equal(keyShare(60,'Enter',t,mins),null);
  assert.equal(keyShare(31,'ArrowLeft',t,mins),300/t*100);
});

test('ratio label: whole percentages reduced to small terms, otherwise the percentages',()=>{
  assert.equal(ratioLabel(60),'3 : 2');
  assert.equal(ratioLabel(50),'1 : 1');
  assert.equal(ratioLabel(40.2),'2 : 3');
  assert.equal(ratioLabel(70),'7 : 3');
  assert.equal(ratioLabel(57.3),'57 : 43');
  assert.equal(ratioLabel(55),'11 : 9');
});

test('stored value: only a finite share between 0 and 100 is used; anything else falls back to 3 : 2',()=>{
  assert.equal(parseShare('50'),50);
  assert.equal(parseShare('42.5'),42.5);
  for(const raw of [null,undefined,'','abc','NaN','Infinity','-1','101','{"x":1}'])assert.equal(parseShare(raw),DEFAULT_SHARE,String(raw));
});

test('double tap: two taps within 350 ms and 24 px of each other',()=>{
  assert.equal(isDoubleTap(null,{t:0,x:0,y:0}),false);
  assert.equal(isDoubleTap({t:0,x:0,y:0},{t:300,x:10,y:10}),true);
  assert.equal(isDoubleTap({t:0,x:0,y:0},{t:400,x:0,y:0}),false);
  assert.equal(isDoubleTap({t:0,x:0,y:0},{t:100,x:40,y:0}),false);
});

// The handle's size is applied inline from DIVIDER_HANDLE, so this is the real touch target. Its clearance
// to the bubbles' × and to the board header's controls is measured in the browser (hit-test sweep).
test('the grab handle is a full 44 × 44 touch target',()=>{
  assert.ok(DIVIDER_HANDLE.width>=44&&DIVIDER_HANDLE.height>=44);
});

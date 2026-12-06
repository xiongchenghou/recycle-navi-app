// Home board grid for the chat-bubble cards, v3 = R3-Bubble-V3 「車牌在下」 (docs/design/round3-drafts, owner
// pick 09-26 「设计的稍微高一点然后没有必要这么宽」): narrow, taller bubbles — state line, feature, then the white
// plate across the foot. 小 = the artboard: 166 × 147 at 1024×661, work zone 3 per row, waiting zone 2 per row;
// 22 px between columns, 24 between rows; 16 px above the first row and 12 on the left for the call badge
// (top −16 / left −11) and the tail; 4 on the right (the zone body's own 10 px padding gives the × its room).
// A bubble fills its column up to the artboard width (166 × scale) and keeps its height. A column is dropped
// rather than squeezing a bubble below MIN_WIDTH (158: the plate still holds 「83-59」 at 36 px and the widest
// work-zone state line 「要修正·内場から」 fits at 16 px). Waiting bubbles keep 166, because 「内場対応中·閲覧のみ」
// only occurs there (R3-Bubble-V3-1280).
// Scale = card size (menu 小/中/大, CARD_SCALE) × board fit (boardFit): on a roomier screen the whole bubble
// grows until a row is full (R3-Bubble-V3-1180: 196 × 174, text 19 px), at most BOARD_FIT_MAX; 中/大 multiply
// on top, so columns drop and the zone body scrolls when bubbles exceed it.
// The × of a bubble (BubbleBoard.css .c-card-remove, 44 × 44) reaches this far past the bubble's top-right
// corner (the artboard's .del: top −16, right −14). The zone body (.c-zone-body) clips at its padding edge, so
// its padding (mirrored in ZONE_BODY_PAD) plus the insets must cover the reach, and the gaps must leave ≥ 8 px
// to the neighbouring bubble (22 − 14 = 8, 24 − 16 = 8).
export const REMOVE_REACH = { top: 16, right: 14 };
// Side of that × hit box (.c-card-remove width / height). Not scaled by the card size.
export const REMOVE_SIZE = 44;
export const ZONE_BODY_PAD = { top: 8, right: 10 };
export const CARD_SCALE = { small: 1, medium: 1.15, large: 1.3 };
export const BOARD_FIT_MAX = 1.2;
const GAP = { x: 22, y: 24 }, BASE = { width: 166, height: 147 }, MIN_WIDTH = 158, WAIT_MIN_WIDTH = 166;
const INSET = { top: 16, left: 12, right: 4 };
// Rows of 小 bubbles that stay in view when the board fit grows them (1024×661: exactly 3, as the artboard).
const VISIBLE_ROWS = 3;
// Gap between two bubbles (columns / rows). A freely dropped bubble keeps it too (boardDrag.placeBubble):
// it is what keeps every × ≥ 8 px from the neighbouring bubble.
export const BUBBLE_GAP = Object.freeze({ ...GAP });
const sizeScale = size => CARD_SCALE[size] || CARD_SCALE.small;
const floorWidth = waiting => waiting ? WAIT_MIN_WIDTH : MIN_WIDTH;
function columnsFor(width, waiting, scale) {
  const inset = { top: Math.round(INSET.top * scale), left: Math.round(INSET.left * scale), right: INSET.right };
  const available = Math.max(0, width - inset.left - inset.right);
  const columns = Math.max(1, Math.floor((available + GAP.x) / (Math.round(floorWidth(waiting) * scale) + GAP.x)));
  return { inset, columns, column: Math.max(0, Math.floor((available - GAP.x * (columns - 1)) / columns)) };
}
// `fit` = boardFit(...) for this board (1 = the artboard).
export function boardGrid(width, waiting, size = 'small', fit = 1) {
  const scale = sizeScale(size) * fit;
  const { inset, columns, column } = columnsFor(width, waiting, scale);
  return { columns, gap: { ...GAP }, inset, card: { width: Math.min(Math.round(BASE.width * scale), column), height: Math.round(BASE.height * scale) }, scale };
}

// One scale for the whole board, so both zones show the same bubble height. It grows the 小 bubble until the
// fuller zone's row is full (column width ÷ 166), stops where VISIBLE_ROWS rows would no longer fit the zone
// body height, and never lets a one-column zone (divider dragged to its minimum) squeeze the bubble at the
// current card size. Floored to 0.01 so a stray fraction of a pixel does not change it; 1 until measured.
export function boardFit(zones, height, size = 'small') {
  if (!(height > 0) || zones.some(z => !(z.width > 0))) return 1;
  const s0 = sizeScale(size);
  let fit = Math.min(BOARD_FIT_MAX, (height - 2 * GAP.y - 2) / (INSET.top + VISIBLE_ROWS * BASE.height));
  for (const { width, waiting } of zones) {
    fit = Math.min(fit, columnsFor(width, waiting, 1).column / BASE.width);
    fit = Math.min(fit, (width - INSET.right - 1) / (s0 * (floorWidth(waiting) + INSET.left)));
  }
  return Math.max(1, Math.floor(fit * 100 + 1e-9) / 100);
}

// Zone body width that just holds one bubble column at this size (the bubble floor plus the badge /
// tail insets): the draggable divider (zoneSplit.mjs) never makes a zone narrower than this.
export function oneColumnWidth(waiting, size = 'small') {
  const scale = CARD_SCALE[size] || CARD_SCALE.small;
  return Math.round(INSET.left * scale) + Math.round(floorWidth(waiting) * scale) + INSET.right;
}


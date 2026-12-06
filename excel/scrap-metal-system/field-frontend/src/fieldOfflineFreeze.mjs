// 通信が切れたら外場は手を止める（大王 2026-10-19「断网了，外场就放弃了…直接让内场负责全单」）。
// 離線のあいだに打った字を溜めて、つながったら送る（DT3 2026-10-12 の「入力はこの端末に残り、自動で送ります」）のをやめる:
// その車は内場が伝票を作るので、後から外場の字が届くと二重編集・二重出単のもとになる。
// ここは画面へ渡す前の最後の関所。読むだけの口（status の照会・既に送った同じ要求の再送・読み直し、画面の移動、品目の読込み）は残し、
// 書く口はすべて「何もしない（false）」に替える。押せる形は T4Detail が灰色にする。
const KEEP = new Set(['status', 'navigate', 'home', 'target', 'catalogRead']);
// 書けるかどうかの印。fullMeasurement は列の形（書く権利ではない）なので残す。
const DISPLAY_ONLY = new Set(['fullMeasurement']);

export function freezeOffline(capabilities = {}, actions = {}) {
  const caps = {};
  for (const [key, value] of Object.entries(capabilities)) caps[key] = DISPLAY_ONLY.has(key) ? value : (typeof value === 'boolean' ? false : value);
  const acts = {};
  for (const [key, value] of Object.entries(actions)) acts[key] = KEEP.has(key) || typeof value !== 'function' ? value : async () => false;
  return { capabilities: caps, actions: acts };
}

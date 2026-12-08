/**
 * 商品選択（iframe）の文字入力に autocorrect / autocapitalize / spellcheck を切る。
 * Mac の Excel（WKWebView）は品名を打つと「Dou ×」の自動更正の小泡を出す。Web の組件（frontend）は変えず、
 * 接線層でここだけ付ける。検索欄は開くたびに作り直されるので、あとから出てきた入力も見張る。
 */
const TEXTLIKE = 'input:not([type]), input[type="text"], input[type="search"], textarea';

function mark(el: Element) {
  if (el.getAttribute('autocorrect') === 'off') return;
  el.setAttribute('autocorrect', 'off');
  el.setAttribute('autocapitalize', 'off');
  el.setAttribute('spellcheck', 'false');
}

function scan(node: Node) {
  if (!(node instanceof Element)) return;
  if (node.matches(TEXTLIKE)) mark(node);
  node.querySelectorAll(TEXTLIKE).forEach(mark);
}

/** 付けて見張る。戻り値で見張りをやめる */
export function noAutocorrect(root: Element): () => void {
  scan(root);
  const mo = new MutationObserver((recs) => { for (const r of recs) r.addedNodes.forEach(scan); });
  mo.observe(root, { childList: true, subtree: true });
  return () => mo.disconnect();
}

/**
 * 剪貼板へ書く。<b>失敗を握り潰さない</b>（押したのに何も起きないのが一番困る）。
 * iOS Safari は「利用者の操作の中でだけ」書けるので、押した流れのまま呼ぶこと（await を挟まない）。
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 下の手当てへ落ちる
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/**
 * 断網・期限切れの帯が出ている間だけ、帯の高さを html に書く。
 * picker.css がそれを見て Web の選品窓（.ps-modal）の下端を上げ、帯が一番下の行を隠さないようにする。
 * h<=0 で元に戻す。
 */
export function reserveStrip(doc: Document, h: number): void {
  const el = doc.documentElement;
  if (h > 0) {
    el.dataset.xlStrip = 'on';
    el.style.setProperty('--xl-strip-h', `${Math.ceil(h)}px`);
  } else {
    delete el.dataset.xlStrip;
    el.style.removeProperty('--xl-strip-h');
  }
}

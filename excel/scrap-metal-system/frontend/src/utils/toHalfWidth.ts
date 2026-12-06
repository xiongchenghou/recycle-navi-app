/** 全角数字・記号→半角変換（０-９ → 0-9、．→ .、－ → -） */
export function toHalfWidthNum(s: string): string {
  return s
    .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/．/g, '.')
    .replace(/－/g, '-');
}

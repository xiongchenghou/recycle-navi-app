/**
 * 「看车牌」のモデル選択の札（V234）。JSX に判断を書かない（並行窓口の作法 ⑦）。
 *
 * 選べるモデルは後端が配る {@code choices} だけ。知らない名前が来ても札は作る（文言は「その他」）。
 * Google Cloud Vision は大王 2026-12-05「先做开关，Vision 过关再放」で、分块の再測で Sonnet に追いつくまで
 * 押せない「試験中」の札として最後に 1 枚だけ置く。
 */
export interface PlateReaderCard {
  /** 後端へ送る名前（試験中の札は送らない） */
  id: string;
  /** i18n の鍵の末尾 */
  key: 'haiku' | 'sonnet' | 'vision' | 'other';
  trial: boolean;
}

export function plateReaderKey(model: string): PlateReaderCard['key'] {
  if (model.startsWith('claude-haiku')) return 'haiku';
  if (model.startsWith('claude-sonnet')) return 'sonnet';
  return 'other';
}

export function plateReaderCards(choices: readonly string[]): PlateReaderCard[] {
  return [
    ...choices.map((id) => ({ id, key: plateReaderKey(id), trial: false })),
    { id: 'google-cloud-vision', key: 'vision' as const, trial: true },
  ];
}

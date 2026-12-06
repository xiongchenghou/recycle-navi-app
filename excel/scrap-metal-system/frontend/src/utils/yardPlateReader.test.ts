import { describe, expect, it } from 'vitest';
import { plateReaderCards, plateReaderKey } from './yardPlateReader';

describe('yardPlateReader（V234）', () => {
  it('後端が配った順に札を作り、Vision は最後に試験中で 1 枚だけ', () => {
    const cards = plateReaderCards(['claude-haiku-5-5', 'claude-sonnet-5-5']);
    expect(cards.map((c) => c.key)).toEqual(['haiku', 'sonnet', 'vision']);
    expect(cards.filter((c) => c.trial).map((c) => c.key)).toEqual(['vision']);
  });

  it('知らないモデルは「その他」', () => {
    expect(plateReaderKey('claude-opus-5-5')).toBe('other');
    expect(plateReaderKey('claude-haiku-5-5')).toBe('haiku');
  });
});

import { describe, expect, it } from 'vitest';
import { FIELD_COPY } from './fieldCopy';
import { FIELD_PAIRING_COPY } from './fieldPairingCopy';
import { FIELD_SOUND_COPY } from './fieldSoundCopy';
import { FIELD_WEIGHT_PAD_COPY } from './fieldWeightPadCopy';

/** 字典の中の文字列をすべて「鍵の道筋 → 文」で集める（入れ子の字典も辿る） */
function collectStrings(value: unknown, path: string, out: Array<[string, string]>): void {
  if (typeof value === 'string') {
    out.push([path, value]);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) collectStrings(v, `${path}.${k}`, out);
  }
}

/**
 * 09-20 裁定：zh-CN の文案に日本語の中黒「・」を使わない（中文は「、」「，」で書く）。
 * 外場の中文字典に「・」が 1 つでも入ったら赤にする。
 */
describe('外場の中文字典に中黒「・」を入れない', () => {
  const dictionaries: Record<string, unknown> = {
    FIELD_COPY: FIELD_COPY.zh,
    FIELD_PAIRING_COPY: FIELD_PAIRING_COPY.zh,
    FIELD_SOUND_COPY: FIELD_SOUND_COPY.zh,
    FIELD_WEIGHT_PAD_COPY: FIELD_WEIGHT_PAD_COPY.zh,
  };

  for (const [name, dict] of Object.entries(dictionaries)) {
    it(`${name}.zh に「・」が無い`, () => {
      const strings: Array<[string, string]> = [];
      collectStrings(dict, name, strings);
      expect(strings.length).toBeGreaterThan(0);
      const offenders = strings.filter(([, s]) => s.includes('・')).map(([p, s]) => `${p}: ${s}`);
      expect(offenders).toEqual([]);
    });
  }

  it('検出が効いている（「・」入りの字典は拾う）', () => {
    const strings: Array<[string, string]> = [];
    collectStrings({ a: '演示（假数据、不会保存）', nested: { b: '甲・乙' } }, 'probe', strings);
    expect(strings.filter(([, s]) => s.includes('・')).map(([p]) => p)).toEqual(['probe.nested.b']);
  });
});

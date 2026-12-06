// 審計 07（11-13）: 外場の写死の字を画面の言語へ —— 7 日間の日付の曜日・秤の「複写」の小札・中文の字典に日本語の字形を残さない
import { describe, expect, it } from 'vitest';
import { FIELD_COPY, FIELD_LANGS } from './fieldCopy';
import { FIELD_PAIRING_COPY } from './fieldPairingCopy';
import { historyDateLabel } from './fieldHistory';
import { zhCN } from '../i18n/locales/zh-CN';
import { enUS } from '../i18n/locales/en-US';

describe('履歴の日付の見出しは画面の言語で', () => {
  it('2026-10-22 は木曜: 日 10/22（木）・中 10/22（周四）・EN 10/22 (Thu)・VI T5 22/10', () => {
    expect(historyDateLabel('2026-10-22', FIELD_COPY.ja)).toBe('10/22（木）');
    expect(historyDateLabel('2026-10-22', FIELD_COPY.zh)).toBe('10/22（周四）');
    expect(historyDateLabel('2026-10-22', FIELD_COPY.en)).toBe('10/22 (Thu)');
    expect(historyDateLabel('2026-10-22', FIELD_COPY.vi)).toBe('T5 22/10');
  });
  it('日曜は配列の 0 番（2026-10-25）', () => {
    expect(historyDateLabel('2026-10-25', FIELD_COPY.zh)).toBe('10/25（周日）');
    expect(historyDateLabel('2026-10-25', FIELD_COPY.vi)).toBe('CN 25/10');
  });
  it('四語とも曜日は 7 つ・日付の型に {m} {d} {w} が揃う', () => {
    for (const l of FIELD_LANGS) {
      expect(FIELD_COPY[l].histWeekdays).toHaveLength(7);
      for (const k of ['{m}', '{d}', '{w}']) expect(FIELD_COPY[l].histDate).toContain(k);
      expect(FIELD_COPY[l].srcCopy.length).toBeGreaterThan(0);
    }
  });
});

describe('中文の字典に日本語の字形を残さない', () => {
  const values = (o: unknown): string[] => typeof o === 'string' ? [o] : Array.isArray(o) ? o.flatMap(values) : o && typeof o === 'object' ? Object.values(o).flatMap(values) : [];
  // 🔴 PC の中文画面の「登録済み端末」は 既に「已登记平板」（zh-CN counterTerminals.title）—— 外場も同じ字で指す。放行の例外は置かない
  it('仮名・「伝票」「外場」「営業」「臨時」「登録」が無い（审计 07 の 12 行）', () => {
    const zh = [...values(FIELD_COPY.zh), ...values(FIELD_PAIRING_COPY.zh)];
    const bad = zh.filter((s) => /[\u3041-\u3096\u30a1-\u30fa]|伝票|外場|営業|臨時|登録/.test(s));
    expect(bad).toEqual([]);
  });
  it('🔴 平板の「コードは PC で出す」は PC の中文画面の名（已登记平板）をそのまま指す', () => {
    expect(FIELD_PAIRING_COPY.zh.entry.notRegNote).toContain(`「${zhCN['counterTerminals.title']}」`);
  });
});

describe('🔴 平板の「コードは PC で出す」は、PC の同じ言語の画面名を指す（PC に越南語は無いので vi は日本語の名のまま）', () => {
  it('en は PC の en-US の画面名（Registered tablets）', () => {
    expect(FIELD_PAIRING_COPY.en.entry.notRegNote).toContain(`“${enUS['counterTerminals.title']}”`);
    expect(FIELD_PAIRING_COPY.en.entry.notRegNote).not.toContain('登録済み端末');
  });
});

describe('🔴 平板の文で引く PC の釦の名は、PC の同じ言語の字（11-14・A の #1652 意見：en waitingNote が「営業開始」のままだった）', () => {
  const values = (o: unknown): string[] => typeof o === 'string' ? [o] : Array.isArray(o) ? o.flatMap(values) : o && typeof o === 'object' ? Object.values(o).flatMap(values) : [];
  it('en の「営業開始」は PC en-US の釦の字（Start）', () => {
    const e = FIELD_PAIRING_COPY.en.entry;
    for (const s of [e.chooseNote, e.waitingNote]) expect(s).toContain(`“${enUS['counterToday.startLive']}”`);
  });
  it('zh の「营业开始」は PC zh-CN の釦の字', () => {
    const z = FIELD_PAIRING_COPY.zh.entry;
    for (const s of [z.chooseNote, z.waitingNote]) expect(s).toContain(`「${zhCN['counterToday.startLive']}」`);
  });
  it('en の字典に日本語の字形（仮名・漢字）を残さない（PC に英語の画面があるので、日本語の名で指す理由が無い）', () => {
    // 端末の名前の見本だけは除く：既定の名（fieldPairing.ts の「外場 DT3」「臨時：外場」）そのもので、PC の一覧にもこの字で出る
    const { namePlaceholder, nameTodayPlaceholder, ...entry } = FIELD_PAIRING_COPY.en.entry;
    expect(namePlaceholder).toContain('外場 DT3');
    expect(nameTodayPlaceholder).toContain('臨時：外場');
    const en = [...values(FIELD_COPY.en), ...values({ ...FIELD_PAIRING_COPY.en, entry })];
    expect(en.length).toBeGreaterThan(50); // 母数
    const bad = en.filter((s) => /[\u3041-\u3096\u30a1-\u30fa\u4e00-\u9fff]/.test(s));
    expect(bad).toEqual([]);
  });
});

/**
 * 🔴 PC の中文（zh-CN）は #1650（裁定 277）から GB2312 外の字・「传票」「受付」「担当」を守衛が弾くが、
 * 外場の字典（FIELD_COPY・FIELD_PAIRING_COPY）は別の表なのでその守衛を通らない。言語を切り替えた外場の画面にも同じ口径を当てる。
 * 字集合は i18n.guard.test.ts と同じ作り方（TextDecoder('gbk') で GB2312 の漢字区を復号）。
 */
describe('🔴 外場の中文の字典にも GB2312 外の字（日本の新字体・繁体字）と「传票」「受付」「担当」が無い（裁定 277 と同じ口径）', () => {
  const values = (o: unknown): string[] => typeof o === 'string' ? [o] : Array.isArray(o) ? o.flatMap(values) : o && typeof o === 'object' ? Object.values(o).flatMap(values) : [];
  const GB2312_HANZI: ReadonlySet<string> = (() => {
    const dec = new TextDecoder('gbk');
    const set = new Set<string>();
    for (let hi = 0xb0; hi <= 0xf7; hi++) {
      for (let lo = 0xa1; lo <= 0xfe; lo++) {
        const ch = dec.decode(Uint8Array.from([hi, lo]));
        if (/^[一-鿿]$/.test(ch)) set.add(ch);
      }
    }
    return set;
  })();
  const zh = [...values(FIELD_COPY.zh), ...values(FIELD_PAIRING_COPY.zh)];

  it('母数: 字典の値が 200 を超え、字集合は 6,763 字', () => {
    expect(zh.length).toBeGreaterThan(200);
    expect(GB2312_HANZI.size).toBe(6763);
  });

  it('GB2312 外の漢字が無い', () => {
    const bad = zh.filter((s) => [...s].some((c) => /[一-鿿]/.test(c) && !GB2312_HANZI.has(c)));
    expect(bad).toEqual([]);
  });

  it('「传票」「受付」「担当」が無い（订单・接待・负责人）', () => {
    expect(zh.filter((s) => /传票|受付|担当/.test(s))).toEqual([]);
  });
});

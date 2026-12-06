import { describe, it, expect } from 'vitest';
import { formatJapanesePhone, japanesePhoneSegments, toPhoneDigits } from './japanesePhone';

/**
 * 電話番号の区切り（③・大王の指摘 2026-09-17: `08088889999` → `080-8888-9999`）。
 *
 * <p>🔴 この守りの主役は<b>「数字を 1 桁も失わない」</b>。区切りの位置が
 * 表から外れるのは（市外局番の表は全国を網羅していない）想定内で、
 * 掛けることにも照合することにも影響しない。<b>桁が消えるのは事故</b>。</p>
 */
describe('japanesePhone', () => {
  describe('大王が名指しした 3 つの形（2026-09-17）', () => {
    it('携帯 11 桁は 3-4-4', () => {
      expect(formatJapanesePhone('08088889999')).toBe('080-8888-9999');
    });

    it('市外局番 3 桁は 3-3-4（自社の番号）', () => {
      expect(formatJapanesePhone('0464011806')).toBe('046-401-1806');
    });

    it('東京 03 は 2-4-4', () => {
      expect(formatJapanesePhone('0312345678')).toBe('03-1234-5678');
    });

    it('市外局番 4 桁は 4-2-4（小田原 0465）', () => {
      expect(formatJapanesePhone('0465123456')).toBe('0465-12-3456');
    });
  });

  it('🔴 4 桁の市外局番は 3 桁より先に照合される（0465 が 046 に食われない）', () => {
    // 陽性対照: どちらの番号帯にも実在の市外局番が在る
    expect(japanesePhoneSegments('0464011806')).toEqual([3, 3, 4]);
    expect(japanesePhoneSegments('0465123456')).toEqual([4, 2, 4]);
  });

  it('区切り幅の合計は必ず桁数に等しい（数字を落とさないための不変条件）', () => {
    const samples = [
      '08088889999', '09012345678', '07011112222', '05012345678',
      '0464011806', '0312345678', '0612345678', '0465123456',
      '0120123456', '08001234567', '0570123456',
      '0126712345', // 5 桁の市外局番
    ];
    for (const s of samples) {
      const seg = japanesePhoneSegments(s);
      expect(seg, s).not.toBeNull();
      expect(seg!.reduce((a, b) => a + b, 0), s).toBe(s.length);
    }
  });

  it('区切りを外しても元の数字列に戻る（全サンプル）', () => {
    const samples = [
      '08088889999', '0464011806', '0312345678', '0465123456', '0120123456',
      '08001234567', '0126712345', '123', '0312', '012345678901234',
    ];
    for (const s of samples) {
      expect(toPhoneDigits(formatJapanesePhone(s)), s).toBe(s);
    }
  });

  describe('打っている途中', () => {
    it('10 桁・11 桁に満たない間は区切らない（区切りが行ったり来たりしない）', () => {
      expect(formatJapanesePhone('0')).toBe('0');
      expect(formatJapanesePhone('080')).toBe('080');
      expect(formatJapanesePhone('080888899')).toBe('080888899');
    });

    it('🔴 携帯を打っている途中の 10 桁では区切らない（区切りが 1 打鍵だけ跳ばない）', () => {
      // 070/080/090/050/060 は市外局番として存在しないので、10 桁なら「まだ途中」。
      // ここで固定電話として 3-3-4 に切ると 080-888-8999 → 080-8888-9999 と跳ぶ
      expect(formatJapanesePhone('0808888999')).toBe('0808888999');
      expect(formatJapanesePhone('08088889999')).toBe('080-8888-9999');
    });

    it('固定電話は 10 桁で切れる（携帯の除外が広すぎない）', () => {
      expect(formatJapanesePhone('0464011806')).toBe('046-401-1806');
    });
  });

  describe('入り口の消毒', () => {
    it('全角数字を受け取る（iPad の日本語キーボードで実際に混ざる）', () => {
      expect(formatJapanesePhone('０８０８８８８９９９９')).toBe('080-8888-9999');
    });

    it('既に区切りが入っていても二重にならない', () => {
      expect(formatJapanesePhone('080-8888-9999')).toBe('080-8888-9999');
      expect(formatJapanesePhone('046（401）1806')).toBe('046-401-1806');
    });

    it('空・null・undefined は空文字（呼び出し側が「未記入」を判定できる）', () => {
      expect(formatJapanesePhone('')).toBe('');
      expect(formatJapanesePhone(null)).toBe('');
      expect(formatJapanesePhone(undefined)).toBe('');
      expect(formatJapanesePhone('ーー')).toBe('');
    });

    it('桁数が想定外でも数字は全部残る', () => {
      expect(formatJapanesePhone('0123456789012345')).toBe('0123456789012345');
    });
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  MAX_SLIP_PHOTOS,
  SLIP_PHOTO_MAX_BYTES,
  SLIP_THUMB_MAX_BYTES,
  SLIP_PHOTO_MAX_SIZE,
  SLIP_THUMB_MAX_SIZE,
  base64ByteLength,
  buildSlipPhotoUpload,
  canAddMoreSlipPhotos,
  slipPhotoCountLabel,
  slipPhotoDataUrl,
  slipThumbDataUrl,
} from './slipPhotos';

vi.mock('./imageCompress', () => ({
  compressImage: vi.fn(),
}));
import { compressImage } from './imageCompress';

const mockCompress = vi.mocked(compressImage);

/** 指定バイト数の JPEG data URL を作る（中身は問わない — 形とサイズだけが対象） */
function dataUrl(bytes: number, mime = 'image/jpeg'): string {
  // base64 4 文字 = 3 バイト。padding 無しにするため 3 の倍数へ丸める
  const chars = Math.ceil(bytes / 3) * 4;
  return `data:${mime};base64,${'A'.repeat(chars)}`;
}

function fileOf(size: number): File {
  const f = new File(['x'], 'photo.jpg', { type: 'image/jpeg' });
  Object.defineProperty(f, 'size', { value: size });
  return f;
}

beforeEach(() => mockCompress.mockReset());
afterEach(() => vi.clearAllMocks());

describe('後端の CHECK 制約と同じ値を持っている', () => {
  // ここがずれると「画面では通るのに保存で 400」になり、現場は理由が分からない
  it('1 伝票 4 枚 / 原図 1MB / サムネ 24KB', () => {
    expect(MAX_SLIP_PHOTOS).toBe(4);
    expect(SLIP_PHOTO_MAX_BYTES).toBe(1_048_576);
    expect(SLIP_THUMB_MAX_BYTES).toBe(24_576);
  });

  it('原図は顧客写真(800px)より大きい — 磅秤の数字と秤量票の字を読むため', () => {
    expect(SLIP_PHOTO_MAX_SIZE).toBeGreaterThan(800);
  });

  it('サムネは一覧 100 行に耐える小ささ', () => {
    expect(SLIP_THUMB_MAX_SIZE).toBeLessThanOrEqual(200);
    // 最悪ケース: 100 行 × 24KB = 2.4MB。これ以上緩めない
    expect(SLIP_THUMB_MAX_BYTES * 100).toBeLessThan(3 * 1024 * 1024);
  });
});

describe('base64ByteLength', () => {
  it('padding を差し引いて実バイト数を返す', () => {
    expect(base64ByteLength('')).toBe(0);
    expect(base64ByteLength('QUJD')).toBe(3); // "ABC"
    expect(base64ByteLength('QUI=')).toBe(2); // "AB"
    expect(base64ByteLength('QQ==')).toBe(1); // "A"
  });
});

describe('buildSlipPhotoUpload', () => {
  it('原図とサムネを別々の設定で作り、後端がそのまま受け取れる形にする', async () => {
    mockCompress
      .mockResolvedValueOnce(dataUrl(300_000))
      .mockResolvedValueOnce(dataUrl(6_000));

    const body = await buildSlipPhotoUpload(fileOf(2_000_000));

    expect(mockCompress).toHaveBeenNthCalledWith(1, expect.anything(), SLIP_PHOTO_MAX_SIZE, 0.82);
    expect(mockCompress).toHaveBeenNthCalledWith(2, expect.anything(), SLIP_THUMB_MAX_SIZE, 0.6);
    expect(body.mime).toBe('image/jpeg');
    expect(body.thumbMime).toBe('image/jpeg');
    // data: 前缀は剥がして渡す（後端は純 base64 を受ける）
    expect(body.imageBase64.startsWith('data:')).toBe(false);
    expect(body.thumbBase64.startsWith('data:')).toBe(false);
  });

  it('原ファイルが大きすぎたら圧縮を試みる前に断る', async () => {
    await expect(buildSlipPhotoUpload(fileOf(21 * 1024 * 1024)))
      .rejects.toThrow('20MB');
    expect(mockCompress).not.toHaveBeenCalled();
  });

  it('圧縮しても 1MB を超えるなら送らない（送っても後端が 400 を返すだけ）', async () => {
    mockCompress
      .mockResolvedValueOnce(dataUrl(SLIP_PHOTO_MAX_BYTES + 3))
      .mockResolvedValueOnce(dataUrl(6_000));
    await expect(buildSlipPhotoUpload(fileOf(1000))).rejects.toThrow('1MB');
  });

  it('サムネが 24KB を超えるなら送らない（一覧の転送量を守っている値）', async () => {
    mockCompress
      .mockResolvedValueOnce(dataUrl(300_000))
      .mockResolvedValueOnce(dataUrl(SLIP_THUMB_MAX_BYTES + 3));
    await expect(buildSlipPhotoUpload(fileOf(1000))).rejects.toThrow('サムネイル');
  });

  it('data URL として読めない結果は弾く', async () => {
    mockCompress.mockResolvedValueOnce('こわれた').mockResolvedValueOnce(dataUrl(6_000));
    await expect(buildSlipPhotoUpload(fileOf(1000))).rejects.toThrow('読み取れませんでした');
  });
});

describe('表示の小物', () => {
  it('見出しは 枚数/上限', () => {
    expect(slipPhotoCountLabel(0)).toBe('写真（0/4）');
    expect(slipPhotoCountLabel(4)).toBe('写真（4/4）');
  });

  it('4 枚に達したら追加ボタンを出さない', () => {
    expect(canAddMoreSlipPhotos(0)).toBe(true);
    expect(canAddMoreSlipPhotos(3)).toBe(true);
    expect(canAddMoreSlipPhotos(4)).toBe(false);
    expect(canAddMoreSlipPhotos(5)).toBe(false);
  });

  it('後端が返した base64 を <img src> へ戻す（原図とサムネで列名が違う）', () => {
    expect(slipPhotoDataUrl({ mime: 'image/jpeg', imageBase64: 'QUJD' }))
      .toBe('data:image/jpeg;base64,QUJD');
    expect(slipThumbDataUrl({ thumbMime: 'image/png', thumbBase64: 'QUJD' }))
      .toBe('data:image/png;base64,QUJD');
  });
});

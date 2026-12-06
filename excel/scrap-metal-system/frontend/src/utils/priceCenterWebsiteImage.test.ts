import { describe, expect, it } from 'vitest';
import {
  imagePushStateText,
  isImagePushTrouble,
  parseImageDataUrl,
  websiteImageDataUrl,
} from './priceCenterWebsiteImage';

describe('parseImageDataUrl', () => {
  it('compressImage の JPEG data URL を保存ボディへ分解する', () => {
    expect(parseImageDataUrl('data:image/jpeg;base64,abc+/=')).toEqual({
      mime: 'image/jpeg',
      imageBase64: 'abc+/=',
    });
    expect(parseImageDataUrl('data:image/png;base64,QUJD')).toEqual({
      mime: 'image/png',
      imageBase64: 'QUJD',
    });
  });

  it('対応外の形式・壊れた文字列は null（黙って送らない）', () => {
    expect(parseImageDataUrl('data:image/gif;base64,abc')).toBeNull();
    expect(parseImageDataUrl('data:image/jpeg;base64,%%%')).toBeNull();
    expect(parseImageDataUrl('https://example.com/a.jpg')).toBeNull();
    expect(parseImageDataUrl('')).toBeNull();
  });

  it('websiteImageDataUrl と往復できる', () => {
    const payload = parseImageDataUrl('data:image/jpeg;base64,QUJD')!;
    expect(websiteImageDataUrl(payload)).toBe('data:image/jpeg;base64,QUJD');
  });
});

describe('imagePushStateText', () => {
  it('SENT は反映済み、PENDING は待ち、FAILED だけ失敗表示', () => {
    expect(imagePushStateText({ pushState: 'SENT', lastPushError: null })).toBe('官网へ反映済み');
    expect(imagePushStateText({ pushState: 'PENDING', lastPushError: null })).toContain('送信待ち');
    expect(imagePushStateText({ pushState: 'FAILED', lastPushError: 'HTTP 500' })).toContain('失敗');
    expect(imagePushStateText({ pushState: 'FAILED', lastPushError: 'HTTP 500' })).toContain('HTTP 500');
    expect(imagePushStateText(null)).toBe('');
  });

  it('カード待ちの PENDING は理由を添える', () => {
    expect(
      imagePushStateText({ pushState: 'PENDING', lastPushError: '官网側にまだ商品カードがありません（公開後に自動送信）' })
    ).toContain('商品カード');
  });

  it('注意色は FAILED だけ（PENDING は正常の待ち）', () => {
    expect(isImagePushTrouble({ pushState: 'FAILED' })).toBe(true);
    expect(isImagePushTrouble({ pushState: 'PENDING' })).toBe(false);
    expect(isImagePushTrouble({ pushState: 'SENT' })).toBe(false);
    expect(isImagePushTrouble(null)).toBe(false);
  });
});

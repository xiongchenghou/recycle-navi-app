import { describe, expect, it } from 'vitest';
import {
  SCAN_MAX_AUTO_REOPEN, SCAN_NO_PICTURE_GRACE_MS,
  decideNoPicture, noFrameNextStep, videoHasPicture,
} from './counterScanPicture';

describe('videoHasPicture', () => {
  it('寸法があり、今のコマを持っていて初めて「絵が在る」', () => {
    expect(videoHasPicture({ videoWidth: 3840, videoHeight: 2160, readyState: 4 })).toBe(true);
    expect(videoHasPicture({ videoWidth: 3840, videoHeight: 2160, readyState: 2 })).toBe(true);
  });
  it('🔴 本番の no-image の形（寸法 0）。metadata だけでコマが無い便も白いまま', () => {
    expect(videoHasPicture({ videoWidth: 0, videoHeight: 0, readyState: 0 })).toBe(false);
    expect(videoHasPicture({ videoWidth: 3840, videoHeight: 2160, readyState: 1 })).toBe(false);
    expect(videoHasPicture({ videoWidth: 3840, videoHeight: 0, readyState: 4 })).toBe(false);
  });
});

describe('decideNoPicture', () => {
  it('猶予の内は待つ', () => {
    expect(decideNoPicture({ noPictureMs: SCAN_NO_PICTURE_GRACE_MS - 1, autoReopens: 0 })).toBe('WAIT');
  });
  it('猶予を過ぎたら上限まで開き直す', () => {
    for (let n = 0; n < SCAN_MAX_AUTO_REOPEN; n++) {
      expect(decideNoPicture({ noPictureMs: SCAN_NO_PICTURE_GRACE_MS, autoReopens: n })).toBe('REOPEN');
    }
  });
  it('🔴 上限を超えて開き直さない（呼ぶたびに許可の窓が出得る）', () => {
    expect(decideNoPicture({ noPictureMs: SCAN_NO_PICTURE_GRACE_MS, autoReopens: SCAN_MAX_AUTO_REOPEN })).toBe('GIVE_UP');
  });
});

describe('noFrameNextStep', () => {
  it('🔴 撮れなかった（NO_IMAGE）は客のせいではない。置き直しと言わずカメラを開き直す', () => {
    expect(noFrameNextStep('NO_IMAGE', false)).toBe('REOPEN_CAMERA');
  });
  it('切り抜けなかった（NOT_CROPPED）は今までどおり置き直し', () => {
    expect(noFrameNextStep('NOT_CROPPED', false)).toBe('RETRY');
  });
  it('「テスト用：読めなかった」は置き直しの頁を見るための釦なのでカメラに触らない', () => {
    expect(noFrameNextStep('NO_IMAGE', true)).toBe('RETRY');
  });
});

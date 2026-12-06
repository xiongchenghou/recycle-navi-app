import { describe, expect, it } from 'vitest';
import {
  IPP_TAG,
  PRINTER_STATE,
  readPrinterReadiness,
  type IppResponse,
  type IppValue,
} from './ippCodec';

/** 複合機が返した属性だけを持つ最小の応答を組む。 */
function attrs(map: Record<string, IppValue[]>): IppResponse {
  return {
    version: [2, 0],
    statusCode: 0x0000,
    requestId: 1,
    groups: [
      {
        tag: IPP_TAG.PRINTER_ATTRIBUTES,
        attributes: Object.entries(map).map(([name, values]) => ({
          tag: IPP_TAG.KEYWORD,
          name,
          values,
        })),
      },
    ],
  };
}

/** 出せる状態の複合機（どの門にも当たらない）。 */
const HEALTHY = {
  'printer-is-accepting-jobs': [true],
  'printer-state': [PRINTER_STATE.IDLE],
  'printer-state-reasons': ['none'],
};

describe('readPrinterReadiness — 送る前に「いま出せるか」を聞く', () => {
  it('健康な複合機は通す', () => {
    expect(readPrinterReadiness(attrs(HEALTHY))).toEqual({ ready: true });
  });

  it('印刷中でも通す（processing は「出せない」ではない）', () => {
    const res = readPrinterReadiness(
      attrs({ ...HEALTHY, 'printer-state': [PRINTER_STATE.PROCESSING] })
    );
    expect(res.ready).toBe(true);
  });

  it('依頼を受け付けない状態なら断る', () => {
    const res = readPrinterReadiness(attrs({ ...HEALTHY, 'printer-is-accepting-jobs': [false] }));
    expect(res.ready).toBe(false);
    expect(res.reason).toContain('受け付けない');
  });

  it('停止中なら断る', () => {
    const res = readPrinterReadiness(
      attrs({ ...HEALTHY, 'printer-state': [PRINTER_STATE.STOPPED] })
    );
    expect(res.ready).toBe(false);
    expect(res.reason).toContain('停止');
  });

  it('印刷を妨げている理由（-error）があれば断り、その語を残す', () => {
    const res = readPrinterReadiness(
      attrs({ ...HEALTHY, 'printer-state-reasons': ['media-empty-error'] })
    );
    expect(res.ready).toBe(false);
    expect(res.reason).toContain('media-empty-error');
  });

  it('紙が少ないだけ（-warning / -report）では断らない', () => {
    // ⚠️ ここを断ると、インクが減っただけで身分証のコピーが出せなくなる。
    const res = readPrinterReadiness(
      attrs({
        ...HEALTHY,
        'printer-state-reasons': ['media-low-warning', 'toner-low-report'],
      })
    );
    expect(res.ready).toBe(true);
  });

  it('属性を1つも返さない機種は通す（ここは印刷の門であって走査の門ではない）', () => {
    expect(readPrinterReadiness(attrs({}))).toEqual({ ready: true });
  });
});

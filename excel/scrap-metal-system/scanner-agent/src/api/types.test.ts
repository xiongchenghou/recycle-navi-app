import { describe, expect, it } from 'vitest';
import { isScanJob, scanJobMode, scanJobUploadsImage, SCAN_JOB_MODES, type ScanJob } from './types';

/**
 * 契約の写しの守衛（V76）。
 *
 * ここで固定するのは 1 つ: **画像を上げてよいかを `printCopy` から決めない**。
 * `printCopy` は「紙を出すか」しか言えないので、`COPY_ONLY`（紙は出すが画像は残さない）と
 * `SCAN_AND_COPY` は `printCopy:true` として同じ形に見える。
 */

const BASE: ScanJob = { id: 1, customerId: 7, side: 'FRONT', printCopy: true };

describe('scanJobUploadsImage — 上げてよいか', () => {
  it('COPY_ONLY だけが上げない', () => {
    expect(scanJobUploadsImage({ ...BASE, mode: 'SCAN_AND_COPY' })).toBe(true);
    expect(scanJobUploadsImage({ ...BASE, mode: 'SCAN_ONLY', printCopy: false })).toBe(true);
    expect(scanJobUploadsImage({ ...BASE, mode: 'COPY_ONLY' })).toBe(false);
  });

  it('🔴 printCopy では見分けられない（この関数が要る理由そのもの）', () => {
    const copyOnly: ScanJob = { ...BASE, mode: 'COPY_ONLY' };
    const scanAndCopy: ScanJob = { ...BASE, mode: 'SCAN_AND_COPY' };
    expect(copyOnly.printCopy).toBe(scanAndCopy.printCopy);
    expect(scanJobUploadsImage(copyOnly)).not.toBe(scanJobUploadsImage(scanAndCopy));
  });

  it('mode を送ってこない古いサーバーでは printCopy から導く（あの版に COPY_ONLY は無い）', () => {
    expect(scanJobMode(BASE)).toBe('SCAN_AND_COPY');
    expect(scanJobMode({ ...BASE, printCopy: false })).toBe('SCAN_ONLY');
    expect(scanJobUploadsImage(BASE)).toBe(true);
  });
});

describe('isScanJob — 受け取る前の形の検査', () => {
  it('mode が無くても通す（古いサーバー）', () => {
    expect(isScanJob(BASE)).toBe(true);
  });

  /**
   * 🔴 V77。顧客がまだ決まっていない受付では、サーバーは顧客を持たない依頼を作る。
   * さらにサーバーは `non_null` なので、そのとき **`customerId` の鍵ごと応答から消える**
   * （`null` すら来ない）。ここを必須のままにすると、代理はその依頼を丸ごと弾き、
   * 依頼は `CLAIMED` のまま**二度と配られない** —— 押した人からは
   * 「押したのに何も起きない」に見えて、原因はどのログにも出ない。
   */
  it('🔴 顧客未定の依頼を弾かない（customerId の鍵ごと無い形が実際に来る）', () => {
    const unowned = { id: 9, side: 'FRONT', printCopy: true, plateNo: '横浜 300 あ 1234' };
    expect(isScanJob(unowned)).toBe(true);
    expect(isScanJob({ id: 9, side: 'FRONT', printCopy: true, customerId: null })).toBe(true);
  });

  it('在るなら整数の顧客番号であること（0 や文字列は化けた値の疑い）', () => {
    expect(isScanJob({ ...BASE, customerId: 0 })).toBe(false);
    expect(isScanJob({ ...BASE, customerId: '7' })).toBe(false);
    expect(isScanJob({ ...BASE, customerId: 1.5 })).toBe(false);
  });

  it('車号は文字列か、無いか（数字で来たら形が違う）', () => {
    expect(isScanJob({ ...BASE, plateNo: '横浜 300 あ 1234' })).toBe(true);
    expect(isScanJob({ ...BASE, plateNo: 1234 })).toBe(false);
  });

  it('知っている mode は全部通す', () => {
    for (const mode of SCAN_JOB_MODES) {
      expect(isScanJob({ ...BASE, mode })).toBe(true);
    }
  });

  it('🔴 知らない mode は弾く — 推測して走ると上げてはいけない画像を上げる', () => {
    expect(isScanJob({ ...BASE, mode: 'SCAN_AND_SHRED' })).toBe(false);
    expect(isScanJob({ ...BASE, mode: 'copy_only' })).toBe(false);
    expect(isScanJob({ ...BASE, mode: 123 })).toBe(false);
    expect(isScanJob({ ...BASE, mode: null })).toBe(false);
  });

  it('従来の検査は緩んでいない（対照）', () => {
    expect(isScanJob({ ...BASE, id: 0 })).toBe(false);
    expect(isScanJob({ ...BASE, side: 'TOP' })).toBe(false);
    expect(isScanJob({ ...BASE, printCopy: 'yes' })).toBe(false);
    expect(isScanJob(null)).toBe(false);
  });
});

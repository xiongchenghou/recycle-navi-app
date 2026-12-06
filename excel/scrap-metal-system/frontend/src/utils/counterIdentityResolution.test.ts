import { describe, expect, it } from 'vitest';
import { AMBIGUOUS_CANDIDATES_SHOWN, ambiguousCandidateIds, canUndoAutoRecognition, documentChoiceCandidateIds, identityBanner, legacyCandidateIds, legacyUpgradeName, parseIdentityResolution } from './counterIdentityResolution';

describe('今回の証明書の帰属確認待ち', () => {
  const blocked = (extra: Record<string, unknown> = {}) => parseIdentityResolution(JSON.stringify({
    outcome: 'AMBIGUOUS', pickedCustomerId: 11, candidates: [11, 22],
    operatorChoiceCandidateIds: [11, 11, 0, -2, 1.5, '22'],
    documentResolution: { state: 'NEEDS_CHOICE', intakeId: 55, intakeSha256: 'a'.repeat(64), reason: '今回の帰属確認が必要' }, ...extra,
  }));
  it('手選び済みでも現在の証明書の阻断を隠さず、サーバー許可のIDだけを読む', () => {
    const r = blocked();
    expect(r).toMatchObject({ operatorChoiceCandidateIds: [11], documentResolution: { state: 'NEEDS_CHOICE', intakeId: 55 } });
    expect(identityBanner(r, 55)).toMatchObject({ tone: 'ask' });
    expect(identityBanner(r, 55)?.text).toContain('今回の帰属確認が必要');
    expect(ambiguousCandidateIds(r)).toEqual([]);
  });
  it('別のintakeの旧阻断を現在の確認として表示しない', () => {
    expect(identityBanner(blocked(), 56)).toBeNull();
  });
  it('server適格の選択中顧客は6番目以後でも最初に表示する', () => {
    expect(documentChoiceCandidateIds(blocked({ pickedCustomerId: 11, operatorChoiceCandidateIds: [1, 2, 3, 4, 5, 11] }), 55)).toEqual([11, 1, 2, 3, 4]);
  });
  it('選択中でもserver不適格なら候補に追加しない', () => {
    expect(documentChoiceCandidateIds(blocked({ pickedCustomerId: 11, operatorChoiceCandidateIds: [1, 2, 3, 4, 5, 6] }), 55)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('便1: 引き当て結果の読み取り', () => {
  it('1 件に決まった便を読む', () => {
    const r = parseIdentityResolution(
      '{"outcome":"ONE","customerId":43168,"candidates":[],"hints":[],"reason":"氏名と生年月日で 1 件"}');
    expect(r?.outcome).toBe('ONE');
    expect(r?.customerId).toBe(43168);
  });

  it('複数候補を読む', () => {
    const r = parseIdentityResolution(
      '{"outcome":"AMBIGUOUS","candidates":[1,2,3],"hints":[],"reason":"同姓同生年月日が 3 人"}');
    expect(r?.candidates).toEqual([1, 2, 3]);
    expect(r?.customerId).toBeUndefined();
  });

  it('🔴 AMBIGUOUS でも候補 0 人なら、空の候補選択を促さず不足情報を案内する', () => {
    const b = identityBanner(parseIdentityResolution(
      '{"outcome":"AMBIGUOUS","candidates":[],"hints":[],"reason":"会社の担当者が選ばれていません"}'));
    expect(b?.tone).toBe('ask');
    expect(b?.text).toContain('候補から選ばず');
    expect(b?.text).toContain('会社の担当者が選ばれていません');
    expect(b?.text).not.toContain('0 人います');
  });

  it('🔴 壊れた JSON で落ちない（受付条ごと消えるのが最悪）', () => {
    expect(parseIdentityResolution('{壊れた')).toBeNull();
    expect(parseIdentityResolution('')).toBeNull();
    expect(parseIdentityResolution(null)).toBeNull();
    expect(parseIdentityResolution(undefined)).toBeNull();
  });

  it('🔴 知らない outcome は null へ倒す —— 化けた値で「決まった」と言わせない', () => {
    expect(parseIdentityResolution('{"outcome":"MAYBE","customerId":1}')).toBeNull();
    expect(parseIdentityResolution('{"customerId":1}')).toBeNull();
  });

  it('candidates が配列でなくても落ちない', () => {
    const r = parseIdentityResolution('{"outcome":"AMBIGUOUS","candidates":"abc","reason":"x"}');
    expect(r?.candidates).toEqual([]);
  });

  it('🔴 どの結末にも理由が付く —— 操作員に「なぜ」を見せるため', () => {
    for (const raw of [
      '{"outcome":"ONE","customerId":1,"reason":"氏名と生年月日で 1 件"}',
      '{"outcome":"AMBIGUOUS","candidates":[1,2],"reason":"同姓が 2 人"}',
      '{"outcome":"NOT_FOUND","reason":"控えに無い"}',
    ]) {
      const b = identityBanner(parseIdentityResolution(raw));
      expect(b?.text).toContain('（');
      expect(b?.text.length).toBeGreaterThan(8);
    }
  });

  it('引き当てていない便では何も出さない', () => {
    expect(identityBanner(null)).toBeNull();
  });

  it('1 件のときは緑、複数のときは訊く形', () => {
    expect(identityBanner(parseIdentityResolution('{"outcome":"ONE","customerId":1,"reason":"r"}'))?.tone)
      .toBe('ok');
    expect(identityBanner(parseIdentityResolution('{"outcome":"AMBIGUOUS","candidates":[1,2],"reason":"r"}'))?.tone)
      .toBe('ask');
  });
});

describe('手選びの受付の照合（④・0 の決定 2026-09-27）', () => {
  const picked = (outcome: string, customerId: number | null, pickedId: number) => parseIdentityResolution(JSON.stringify({
    outcome, customerId, candidates: [], hints: [], reason: '一致', pickedCustomerId: pickedId,
  }));

  it('pickedCustomerId を読む', () => {
    expect(picked('ONE', 7, 7)?.pickedCustomerId).toBe(7);
  });

  it('🔴 選んだ人と証明書の人が違えば、「引き当てました」と言わずに違うと言う', () => {
    const b = identityBanner(picked('ONE', 8, 7));
    expect(b?.tone).toBe('ask');
    expect(b?.text).toContain('違います');
    expect(b?.text).not.toContain('引き当てました');
  });

  it('同じ人なら「証明書でも同じ方」', () => {
    expect(identityBanner(picked('ONE', 7, 7))?.text).toContain('証明書でも同じ方');
  });

  it('当たらない・複数は手選びの便では黙る（操作員はもう選んでいる）', () => {
    expect(identityBanner(picked('NOT_FOUND', null, 7))).toBeNull();
    expect(identityBanner(picked('AMBIGUOUS', null, 7))).toBeNull();
  });
});

describe('ambiguousCandidateIds（大王 2026-09-29: 候補を並べて選ばせる）', () => {
  const r = (o: Record<string, unknown>) => parseIdentityResolution(JSON.stringify({ hints: [], reason: '', candidates: [], ...o }));
  it('AMBIGUOUS の候補を重複なく・上限まで返す', () => {
    expect(ambiguousCandidateIds(r({ outcome: 'AMBIGUOUS', candidates: [3, 1, 3, 2] }))).toEqual([3, 1, 2]);
    expect(ambiguousCandidateIds(r({ outcome: 'AMBIGUOUS', candidates: [1, 2, 3, 4, 5, 6, 7] }))).toHaveLength(AMBIGUOUS_CANDIDATES_SHOWN);
  });
  it('ONE・NOT_FOUND・手選び・読めない値では並べない', () => {
    expect(ambiguousCandidateIds(r({ outcome: 'ONE', customerId: 1 }))).toEqual([]);
    expect(ambiguousCandidateIds(r({ outcome: 'NOT_FOUND' }))).toEqual([]);
    expect(ambiguousCandidateIds(r({ outcome: 'AMBIGUOUS', candidates: [1, 2], pickedCustomerId: 1 }))).toEqual([]);
    expect(ambiguousCandidateIds(null)).toEqual([]);
  });
});

describe('以前のお客様（Excel 時代・姓だけ・証明書未登録）を並べる（大王 2026-09-29）', () => {
  const r = (o: Record<string, unknown>) => parseIdentityResolution(JSON.stringify({ candidates: [], hints: [], reason: 'x', ...o }));

  it('NOT_FOUND の hints を並べ、帯は「同じ方なら押して」と言う', () => {
    const legacy = r({ outcome: 'NOT_FOUND', hints: [7, 7, 8] });
    expect(legacyCandidateIds(legacy)).toEqual([7, 8]);
    expect(identityBanner(legacy)).toMatchObject({ tone: 'ask' });
    expect(identityBanner(legacy)?.text).toContain('以前のお客様');
  });

  it('陰性対照: hints が空・手選び・ONE/AMBIGUOUS では並べない（帯は従来どおり）', () => {
    expect(legacyCandidateIds(r({ outcome: 'NOT_FOUND' }))).toEqual([]);
    expect(identityBanner(r({ outcome: 'NOT_FOUND' }))?.tone).toBe('none');
    expect(legacyCandidateIds(r({ outcome: 'NOT_FOUND', hints: [7], pickedCustomerId: 7 }))).toEqual([]);
    expect(legacyCandidateIds(r({ outcome: 'AMBIGUOUS', candidates: [1, 2], hints: [7] }))).toEqual([]);
  });

  it('🔴 手選び・並べた人を選んだタブは、伝票の氏名を全名へ替える（前方一致で長いときだけ）', () => {
    const picked = r({ outcome: 'NOT_FOUND', pickedCustomerId: 7 });
    expect(legacyUpgradeName(picked, 7, '佐藤', '佐藤 祥泰')).toBe('佐藤 祥泰');
    expect(legacyUpgradeName(r({ outcome: 'NOT_FOUND', hints: [7] }), 7, '佐藤', '佐藤 祥泰')).toBe('佐藤 祥泰');
  });

  it('替えない: 林≠小林・既に全名・別の顧客・ONE・申告が無い', () => {
    const picked = r({ outcome: 'NOT_FOUND', pickedCustomerId: 7 });
    expect(legacyUpgradeName(picked, 7, '林', '小林 太郎')).toBeNull();
    expect(legacyUpgradeName(picked, 7, '佐藤 祥泰', '佐藤祥泰')).toBeNull();
    expect(legacyUpgradeName(picked, 8, '佐藤', '佐藤 祥泰')).toBeNull();
    expect(legacyUpgradeName(r({ outcome: 'ONE', customerId: 7 }), 7, '佐藤', '佐藤 祥泰')).toBeNull();
    expect(legacyUpgradeName(picked, 7, '佐藤', null)).toBeNull();
  });
});

describe('Q-20261008-01: 車号＋姓の機械認定の表示', () => {
  const auto = (basis: string) => parseIdentityResolution(JSON.stringify({
    outcome: 'ONE', customerId: 7, candidates: [], hints: [], reason: '車号と証明書の姓で一意に一致しました',
    documentResolution: { state: 'EXISTING', customerId: 7, intakeId: 55, basis, reason: '車号と証明書の姓で一意に一致しました' },
  }));
  it('basis=PLATE_SURNAME は「車号＋姓で自動認定」と名乗り、別の人へ直せる印を返す', () => {
    const r = auto('PLATE_SURNAME');
    expect(r?.plateSurnameAuto).toBe(true);
    expect(identityBanner(r, 55)?.text).toContain('車号＋姓で自動認定');
  });
  it('他の basis や、別 intake の PLATE_SURNAME は名乗らない', () => {
    expect(auto('DOC_NO')?.plateSurnameAuto).toBeUndefined();
    expect(identityBanner(auto('DOC_NO'), 55)?.text).not.toContain('車号＋姓');
    expect(identityBanner(auto('PLATE_SURNAME'), 99)?.text).not.toContain('車号＋姓で自動認定');
  });
});

describe('Q-20261008-01: 「別の人」を出してよい受付', () => {
  const sha = 'a'.repeat(64);
  const resolution = (extra: Record<string, unknown> = {}) => parseIdentityResolution(JSON.stringify({
    outcome: 'ONE', customerId: 7, candidates: [], hints: [], reason: '車号と証明書の姓で一意に一致しました',
    documentResolution: { state: 'EXISTING', customerId: 7, intakeId: 55, intakeSha256: sha, basis: 'PLATE_SURNAME', reason: 'r' }, ...extra,
  }));
  const session = (extra: Record<string, unknown> = {}) => ({
    id: 's1', status: 'IN_PROGRESS', intakeId: 55, customerId: 7, signedAt: null, collectedAt: null, slipId: null, ...extra,
  });
  it('自動認定された受付は、取消に必要な 3 つ（客・証明書 id・証明書の版）を返す', () => {
    expect(canUndoAutoRecognition(session(), resolution())).toEqual({ customerId: 7, intakeId: 55, intakeSha256: sha });
  });
  it('署名・受け取り・伝票結び付け・終了のどれかが済んだら出さない（サーバーも 409）', () => {
    expect(canUndoAutoRecognition(session({ signedAt: '2026-10-08T10:00:00' }), resolution())).toBeNull();
    expect(canUndoAutoRecognition(session({ collectedAt: '2026-10-08T10:00:00' }), resolution())).toBeNull();
    expect(canUndoAutoRecognition(session({ slipId: 9 }), resolution())).toBeNull();
    expect(canUndoAutoRecognition(session({ status: 'COMPLETED' }), resolution())).toBeNull();
  });
  it('別の証明書・別の客・自動認定でない・手選びのときは出さない', () => {
    expect(canUndoAutoRecognition(session({ intakeId: 56 }), resolution())).toBeNull();
    expect(canUndoAutoRecognition(session({ customerId: 8 }), resolution())).toBeNull();
    expect(canUndoAutoRecognition(session(), parseIdentityResolution(JSON.stringify({ outcome: 'ONE', customerId: 7, candidates: [], hints: [], reason: 'x',
      documentResolution: { state: 'EXISTING', intakeId: 55, intakeSha256: sha, basis: 'DOC_NO' } })))).toBeNull();
    expect(canUndoAutoRecognition(session(), resolution({ pickedCustomerId: 7 }))).toBeNull();
    expect(canUndoAutoRecognition(null, resolution())).toBeNull();
    expect(canUndoAutoRecognition(session(), null)).toBeNull();
  });
});

describe('identityBanner の文言は i18n（Q-20261008-11）', () => {
  const t = (key: string, params: Record<string, string | number> = {}) => `[${key}]${JSON.stringify(params)}`;
  const cases: Array<[string, string, string]> = [
    ['NOT_FOUND hints', '{"outcome":"NOT_FOUND","candidates":[],"hints":[3],"reason":"r"}', 'identityBanner.legacyHint'],
    ['AMBIGUOUS 2', '{"outcome":"AMBIGUOUS","candidates":[1,2],"hints":[],"reason":"r"}', 'identityBanner.candidates'],
    ['AMBIGUOUS 0', '{"outcome":"AMBIGUOUS","candidates":[],"hints":[],"reason":"r"}', 'identityBanner.noCandidates'],
    ['ONE', '{"outcome":"ONE","customerId":1,"reason":"r"}', 'identityBanner.resolved'],
    ['NOT_FOUND', '{"outcome":"NOT_FOUND","candidates":[],"hints":[],"reason":"r"}', 'identityBanner.notFound'],
  ];
  it.each(cases)('%s は t を通り、日本語を直書きしない', (_n, raw, key) => {
    const b = identityBanner(parseIdentityResolution(raw), undefined, t as never);
    expect(b?.text).toContain(`[${key}]`);
    expect(b?.text).not.toMatch(/[\u3040-\u30ff]/u);
  });
});

describe('🔴 客が「法人」を選んで会社待ちのときは「顧客欄で会社を選ぶ」と言う（2026-10-10 P0・死路）', () => {
  const waiting = parseIdentityResolution('{"outcome":"AMBIGUOUS","candidates":[],"hints":[],"reason":"会社の担当者が選ばれていません"}');
  it('「候補から選ばず」とは言わない（以前の文言は操作員を止めていた）', () => {
    const b = identityBanner(waiting, 1, undefined, true);
    expect(b?.tone).toBe('ask');
    expect(b?.text).toContain('顧客欄で会社を選ぶ');
    expect(b?.text).not.toContain('候補から選ばず');
  });
  it('解決結果が無い（まだ引き当て前）でも会社待ちなら言う', () => {
    expect(identityBanner(null, 1, undefined, true)?.text).toContain('顧客欄で会社を選ぶ');
  });
  it('会社待ちでなければ従来どおり', () => {
    expect(identityBanner(waiting, 1)?.text).toContain('候補から選ばず');
    expect(identityBanner(null, 1)).toBeNull();
  });
});

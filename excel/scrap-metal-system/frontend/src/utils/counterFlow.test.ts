import { describe, it, expect } from 'vitest';
import {
  buildSignaturePayload,
  counterProfileRowCount,
  COUNTER_OCCUPATIONS,
  COUNTER_OCCUPATION_OTHER,
  COUNTER_OCCUPATION_OTHER_MAX,
  counterProfileGate,
  validateCounterAge,
  counterNameHint,
  counterAddressNotice,
  counterProgress,
  isListedCounterOccupation,
  normalizeOtherOccupation,
  fitProfileRows,
  isSignatureUsable,
  nextProfilePage,
  normalizeCounterPhone,
  previousProfilePage,
  serializeSignature,
  summarizeSignature,
  validateCounterPhone,
  counterPhoneHint,
  visibleShellOffset,
  type SignatureStroke,
} from './counterFlow';

const pt = (x: number, y: number, t: number, p: number) => ({ x, y, t, p });

describe('客が歩く頁の順番', () => {
  it('証明書の次は「ご確認」の 1 枚（氏名・住所・電話をまとめて出す）', () => {
    expect(nextProfilePage('scan', 'INDIVIDUAL', false)).toBe('confirm');
    expect(previousProfilePage('confirm', 'INDIVIDUAL', false)).toBe('scan');
  });

  it('🔴 先頭からは戻さない —— 戻すと本人確認をやり直す形になる', () => {
    expect(previousProfilePage('scan', 'INDIVIDUAL', false)).toBeNull();
  });

  it('🔴 最後は null＝「PROFILE を終えて次の段へ」の合図', () => {
    expect(nextProfilePage('confirm', 'INDIVIDUAL', false)).toBeNull();
  });

  it('🔴 個人が見る頁は 4 枚。1 枚目は<b>証明書</b>（大王の裁定 2026-09-15）', () => {
    // 大王:「我们在pc端输入车号后，就应该让客户拿证件扫描」——
    // PC を押した瞬間 iPad は証明書の頁。「〇〇様ですか？」を先に挟まない
    expect(counterProgress('PROFILE', 'scan', 'INDIVIDUAL', false)).toEqual({ current: 1, total: 4 });
    expect(counterProgress('PROFILE', 'confirm', 'INDIVIDUAL', false).current).toBe(2);
    // 🔴 2026-09-20 に署名と明細を入れ替えた（§7.2d-2）。署名は本人確認の申告に対する物
    // ⚠️ 第 4 引数 false は「常連」（便5 で足した）。初回は 1 枚多いので別のテストで見る
    expect(counterProgress('SIGNATURE', 'confirm', 'INDIVIDUAL', false).current).toBe(3);
    expect(counterProgress('DETAILS', 'confirm', 'INDIVIDUAL', false).current).toBe(4);
  });

  it('🔴 法人の 1 枚目（IDENTITY）と個人の 1 枚目（証明書）は同じ番号 —— 総数が揃う', () => {
    // 法人は証件を読まない（大王裁定）。①お取引先の確認 ②ご確認 ③明細 ④署名 で 4 枚。
    // ここが 1 でなくなったら、法人と個人で進度条の母数がずれている
    expect(counterProgress('IDENTITY', 'scan', 'INDIVIDUAL', false)).toEqual({ current: 1, total: 4 });
    expect(counterProgress('IDENTITY', 'scan', 'INDIVIDUAL', false).total)
      .toBe(counterProgress('PROFILE', 'scan', 'INDIVIDUAL', false).total);
  });

  it('進度が母数を超えない（客に「6 / 5」を見せない）', () => {
    for (const step of ['IDENTITY', 'PROFILE', 'DETAILS', 'SIGNATURE', 'DONE']) {
      for (const page of ['scan', 'confirm'] as const) {
        const p = counterProgress(step, page, 'INDIVIDUAL', false);
        expect(p.current, `${step}/${page}`).toBeLessThanOrEqual(p.total);
      }
    }
  });

  it('知らない段でも落ちない（客の前で白画面にしない）', () => {
    expect(counterProgress('WAT' as never, 'scan', 'INDIVIDUAL', false).current).toBe(4);
    expect(counterProgress(null, 'scan', 'INDIVIDUAL', false).total).toBe(4);
  });
});

describe('電話番号（裁定 6-3: 形だけ見る）', () => {
  it('🔴 全角・ハイフン・空白は直して受け取る —— 客に打ち直させない', () => {
    expect(normalizeCounterPhone('０９０-1234 5678')).toBe('09012345678');
    expect(validateCounterPhone('０９０-1234-5678').ok).toBe(true);
  });

  it('10 桁も 11 桁も通る', () => {
    expect(validateCounterPhone('0451234567').ok).toBe(true);
    expect(validateCounterPhone('09012345678').ok).toBe(true);
  });

  /* 🔴 草稿 v3.2（大王 10-10・A 審の可选）: 桁数は PC の操作員代輸と<b>同じ規則（9〜15 桁）</b>。
     一桁違うだけで「決定」が灰色になって先へ進めない形をやめる。携帯の 11 桁は一行の案内で頼む（止めない） */
  it('9 桁・15 桁も通る（PC の操作員代輸と同じ 9〜15 桁）', () => {
    expect(validateCounterPhone('012345678').ok).toBe(true);
    expect(validateCounterPhone('012345678901234').ok).toBe(true);
  });

  it('短すぎ・長すぎは理由つきで断る', () => {
    expect(validateCounterPhone('12345678').errorKey).toBe('counterTablet.phone.length');
    expect(validateCounterPhone('0123456789012345').errorKey).toBe('counterTablet.phone.length');
  });

  it('携帯（070/080/090）が 10 桁のときだけ「あと 1 けた」を案内する（止めない）', () => {
    expect(counterPhoneHint('0901234567')).toBe('counterTablet.phone.mobileShort');
    expect(validateCounterPhone('0901234567').ok).toBe(true);
    expect(counterPhoneHint('09012345678')).toBeNull();
    expect(counterPhoneHint('0451234567')).toBeNull();
    expect(counterPhoneHint('')).toBeNull();
  });

  it('空は「未入力」であって「桁数違い」ではない（文面を分ける）', () => {
    expect(validateCounterPhone('').errorKey).toBe('counterTablet.phone.required');
    expect(validateCounterPhone('   ').errorKey).toBe('counterTablet.phone.required');
  });
});

describe('署名の要約（裁定 15: 筆圧動的署名）', () => {
  it('点と線を数える', () => {
    const strokes: SignatureStroke[] = [
      [pt(0, 0, 0, 0.3), pt(1, 1, 10, 0.5)],
      [pt(2, 2, 40, 0.4)],
    ];
    const s = summarizeSignature(strokes, 'pen');
    expect(s.pointCount).toBe(3);
    expect(s.strokeCount).toBe(2);
    expect(s.durationMs).toBe(40);
    expect(s.inputKind).toBe('PEN');
  });

  it('🔴 筆圧が一定なら「筆圧あり」と名乗らない —— 指で書くと端末は同じ値を返す', () => {
    const flat: SignatureStroke[] = [[pt(0, 0, 0, 0.5), pt(1, 1, 10, 0.5), pt(2, 2, 20, 0.5)]];
    expect(summarizeSignature(flat, 'touch').hasPressure).toBe(false);

    const zeros: SignatureStroke[] = [[pt(0, 0, 0, 0), pt(1, 1, 10, 0), pt(2, 2, 20, 0)]];
    expect(summarizeSignature(zeros, 'touch').hasPressure).toBe(false);
  });

  it('🔴 ばらついて初めて「筆圧あり」', () => {
    const varied: SignatureStroke[] = [[pt(0, 0, 0, 0.2), pt(1, 1, 10, 0.8)]];
    expect(summarizeSignature(varied, 'pen').hasPressure).toBe(true);
  });

  it('ごくわずかな揺れは筆圧と認めない（雑音を生体特徴にしない）', () => {
    const noise: SignatureStroke[] = [[pt(0, 0, 0, 0.500), pt(1, 1, 10, 0.505)]];
    expect(summarizeSignature(noise, 'touch').hasPressure).toBe(false);
  });

  it('入力の種類を記録する（後から「Apple Pencil ではなかった」と判る）', () => {
    expect(summarizeSignature([[pt(0, 0, 0, 1)]], 'mouse').inputKind).toBe('MOUSE');
    expect(summarizeSignature([[pt(0, 0, 0, 1)]], null).inputKind).toBe('UNKNOWN');
    expect(summarizeSignature([[pt(0, 0, 0, 1)]], 'touch').inputKind).toBe('TOUCH');
  });
});

describe('送信してよい署名か', () => {
  it('🔴 一画でも通す ——「一」も「レ」も実在する姓・略署名', () => {
    expect(isSignatureUsable(summarizeSignature([[pt(0, 0, 0, 0.5)]], 'pen'))).toBe(true);
  });

  it('触っただけ（線が無い）は通さない', () => {
    expect(isSignatureUsable(summarizeSignature([], 'pen'))).toBe(false);
    expect(isSignatureUsable(summarizeSignature([[]], 'pen'))).toBe(false);
  });
});

describe('筆跡の保存形', () => {
  it('座標は丸めて桁を落とす（0.1px に意味は無く、本文が数倍になる）', () => {
    const json = serializeSignature([[pt(1.23456, 2.34567, 12.7, 0.123456)]]);
    expect(JSON.parse(json)).toEqual([[[1.2, 2.3, 13, 0.123]]]);
  });

  it('空の線は捨てる（「書いた」という記録だけが残る形を作らない）', () => {
    expect(JSON.parse(serializeSignature([[], [pt(0, 0, 0, 1)]]))).toHaveLength(1);
  });

  it('🔴 筆圧は落とさない —— これが裁定 15 の本体', () => {
    const json = serializeSignature([[pt(0, 0, 0, 0.75)]]);
    expect(json).toContain('0.75');
  });
});

describe('ご確認の頁の門（進めるか・何が足りないか・釦の文字）', () => {
  const full = { name: '山田 太郎', address: '横浜市鶴見区1-2-3', phone: '09012345678' };

  it('三つ揃えば進める', () => {
    const g = counterProfileGate(full);
    expect(g.canGo).toBe(true);
    expect(g.blocking).toBeNull();
  });

  it('🔴 空欄があれば、その欄を名指しした文字を釦に出す —— 灰色の釦が黙る形を作らない', () => {
    expect(counterProfileGate({ ...full, phone: '0901' }).messageKey).toBe('counterTablet.phone.length');
  });

  it('🔴 大王 10-11「姓名先做成硬必填」: 氏名が空なら小額の便でも止め、釦は灰色（「お名前を書く」で開く 10-10 の形はやめた）', () => {
    const g = counterProfileGate({ ...full, name: '  ' });
    expect(g.blocking).toBe('name');
    expect(g.canGo).toBe(false);
    expect(g.writeName).toBe(false);
    expect(g.fix).toEqual(['name']);
    expect(g.messageKey).toBe('counterTablet.name.required');
    expect(counterProfileGate(full).writeName).toBe(false);
    expect(counterProfileGate({ ...full, address: '' }).writeName).toBe(false);
  });

  it('🔴 v3.2: 電話は空でも進める（とばせる）。打ちかけの番号だけは理由を言って止める', () => {
    const g = counterProfileGate({ ...full, phone: '' });
    expect(g.canGo).toBe(true);
    expect(g.blocking).toBeNull();
    expect(counterProfileGate({ ...full, phone: '0901' }).blocking).toBe('phone');
  });

  it('🔴 v3.2 T2b: 住所は空でも止めない。まだとばしていなければ「頼む頁」を挟む印、とばした後は挟まない', () => {
    const g = counterProfileGate({ ...full, address: '' });
    expect(g.canGo).toBe(true);
    expect(g.blocking).toBeNull();
    expect(g.remindAddress).toBe(true);
    expect(counterProfileGate({ ...full, address: '', addressSkipped: true }).remindAddress).toBe(false);
    expect(counterProfileGate(full).remindAddress).toBe(false);
  });

  it('平常（証明書を読めた便）は職業と年齢を一切見ない —— 裁定 22・27', () => {
    const g = counterProfileGate({ ...full, age: '' });
    expect(g.canGo).toBe(true);
  });

  it('🔴 v3.2: 証明書なしの年齢はとばせる。入れた年齢は 1〜120 だけ（職業は尋ねない）', () => {
    const d = { ...full, declaration: true, age: '' };
    expect(counterProfileGate(d).canGo).toBe(true);
    expect(counterProfileGate({ ...d, age: '  ' }).canGo).toBe(true);
    expect(counterProfileGate({ ...d, age: '48' }).canGo).toBe(true);
    expect(counterProfileGate({ ...d, age: '0' }).blocking).toBe('age');
    expect(counterProfileGate({ ...d, age: '121' }).messageKey).toBe('counterTablet.age.range');
  });
});

describe('ご確認の行の詰め方（一屏契約）', () => {
  it('🔴 行数は引数で受ける —— 第④種の 5 行を 3 行のまま計算しない', () => {
    // 5 行が最小の姿（釦 56 ＋ 余白 2×2 ＋ 罫 1 ＝ 61）でやっと入る高さ
    const just = 5 * 61;
    expect(fitProfileRows(just, 5, 0, []).fits).toBe(true);
    expect(fitProfileRows(just, 5, 0, []).editH).toBe(56);
    // 同じ高さを 3 行と思い込むと「ゆったりで入る」と嘘をつく
    expect(fitProfileRows(just, 3, 0, []).editH).toBe(64);
  });

  it('🔴 下限（釦 56・余白 2）より下は詰めず、足りない分を px で言う', () => {
    const f = fitProfileRows(5 * 61 - 30, 5, 0, []);
    expect(f.editH).toBe(56);
    expect(f.padY).toBe(2);
    expect(f.fits).toBe(false);
    expect(f.shortfallPx).toBe(30);
  });

  it('🔴 釦より高い値（2 行に折れた住所 90px）を勘定に入れる —— 実測 1024×717 で 18px 溢れた形', () => {
    // 本番の実測値: 主役の箱 403px・5 行・住所の値だけ 90px（他は釦が決める）
    const wrapped = [45, 90, 45, 45, 45];
    const f = fitProfileRows(403, 5, 0, wrapped);
    // 釦だけを見ていた頃は「余白 7・釦 64 で入る」と答え、実際は 421px で 18px 溢れた
    const needIfButtonOnly = 5 * (64 + 7 * 2 + 1);
    expect(needIfButtonOnly).toBeLessThanOrEqual(403);           // 旧い見積りは「入る」と言う
    expect(5 * (f.editH + f.padY * 2 + 1) + (90 - f.editH)).toBeLessThanOrEqual(403); // 実際も入る
    expect(f.fits).toBe(true);
    expect(f.editH).toBe(64);   // 釦は据え置き（裁定 5-4 の 56 まで落とす必要は無い）
    expect(f.padY).toBeLessThan(7);
  });

  it('値が釦より低い行は釦が決める（値の高さは無視されない代わりに支配もしない）', () => {
    expect(fitProfileRows(5 * 89, 5, 0, [10, 10, 10, 10, 10])).toEqual(
      fitProfileRows(5 * 89, 5, 0, [])
    );
  });
});

describe('職業の一覧（第④種でだけ聞く・需求書 B-3）', () => {
  it('13 項目。最後は「その他」', () => {
    expect(COUNTER_OCCUPATIONS).toHaveLength(13);
    expect(COUNTER_OCCUPATIONS[COUNTER_OCCUPATIONS.length - 1].ja).toBe('その他');
    expect(COUNTER_OCCUPATION_OTHER).toBe('その他');
  });

  it('需求書 B-3 の 13 項目と一字一句同じ（順番も）', () => {
    expect(COUNTER_OCCUPATIONS.map((o) => o.ja)).toEqual([
      '会社員', '公務員', '会社役員', '自営業', '建設業', '解体業', '電気工事',
      '設備', '運送業', '農業', '学生', '無職', 'その他',
    ]);
  });

  it('🔴 保存される値は日本語 —— 画面の言語で台帳の字が変わってはいけない', () => {
    // 表示用の鍵と保存用の字は別物。ja が i18n の鍵になっていたら台帳が言語に釣られる
    for (const o of COUNTER_OCCUPATIONS) {
      expect(o.ja).not.toMatch(/^counterTablet\./);
      expect(o.labelKey).toMatch(/^counterTablet\.occupation\.opt\./);
    }
  });

  it('一覧に在るかどうかで「その他の自由記入」を見分ける', () => {
    expect(isListedCounterOccupation('建設業')).toBe(true);
    expect(isListedCounterOccupation(' 建設業 ')).toBe(true);
    expect(isListedCounterOccupation('便利屋')).toBe(false);   // その他で打たれた字
    expect(isListedCounterOccupation('')).toBe(false);
    expect(isListedCounterOccupation(null)).toBe(false);
  });

  it('その他は 20 字で切り、前後の空白を落とす（台帳の列は 40 字だが約束は 20）', () => {
    expect(COUNTER_OCCUPATION_OTHER_MAX).toBe(20);
    expect(normalizeOtherOccupation('  便利屋  ')).toBe('便利屋');
    expect(normalizeOtherOccupation('あ'.repeat(30))).toHaveLength(20);
    // 「その他」を選んだ直後の空白 1 文字は空になる（台帳へ空白を載せない）
    expect(normalizeOtherOccupation(' ')).toBe('');
  });
});

describe('buildSignaturePayload —— 「同意して送信」の本文（2026-09-26）', () => {
  it('🔴 同意文案の版を必ず載せる（後端は版と時刻が在る申告だけを残す）', () => {
    const body = buildSignaturePayload({
      sessionId: 's-1', displayJson: undefined, consentVersion: 'v1.5',
      data: { pngBase64: 'AA', strokes: [], width: 10, height: 20,
        summary: { pointCount: 3, strokeCount: 1, durationMs: 500, hasPressure: false, inputKind: 'TOUCH' } },
    });
    expect(body.consentVersion).toBe('v1.5');
    expect(body).toMatchObject({ sessionId: 's-1', imageWidth: 10, imageHeight: 20, pointCount: 3, displayJson: null });
  });
});

describe('職業を収集しない確認頁', () => {
  it('本人情報だけで進める', () => {
    expect(counterProfileGate({ name:'合成 太郎',address:'合成市',phone:'09012345678' }).canGo).toBe(true);
  });
  it('本人4行、証明書なしは年齢を加え5行', () => {
    expect(counterProfileRowCount('COMPANY', false)).toBe(4);
    expect(counterProfileRowCount('INDIVIDUAL', false)).toBe(4);
    expect(counterProfileRowCount('INDIVIDUAL', true)).toBe(5);
  });
});

describe('v3.2 T2a: とばした欄・年齢・姓だけの名前', () => {
  it('年齢は 1〜120 の整数だけ受ける（空は「聞いていない」＝可）', () => {
    expect(validateCounterAge('')).toEqual({ ok: true, value: '' });
    expect(validateCounterAge('48')).toEqual({ ok: true, value: '48' });
    expect(validateCounterAge('1').ok).toBe(true);
    expect(validateCounterAge('120').ok).toBe(true);
    expect(validateCounterAge('0').ok).toBe(false);
    expect(validateCounterAge('121').ok).toBe(false);
    expect(validateCounterAge('048').value).toBe('48');
  });

  it('姓だけ（空白なし・3 字以下）で、まだ平板で書いていないときだけ「下のお名前も」と頼む（止めない）', () => {
    expect(counterNameHint('山田', false)).toBe('counterTablet.name.givenMissing');
    expect(counterNameHint('林', false)).toBe('counterTablet.name.givenMissing');
    expect(counterNameHint('山田', true)).toBeNull();
    expect(counterNameHint('山田 太郎', false)).toBeNull();
    expect(counterNameHint('山田太郎', false)).toBeNull();
    expect(counterNameHint('', false)).toBeNull();
  });
});

describe('v3.2 T2b②: 次の来店の住所の知らせ', () => {
  it('前回とばし今もどこにも無い → FIRM、主档にある → ON_FILE、どちらでもなければ null', () => {
    expect(counterAddressNotice({ addressSkippedLastTime: true, addressOnFile: false })).toBe('FIRM');
    expect(counterAddressNotice({ addressSkippedLastTime: false, addressOnFile: true })).toBe('ON_FILE');
    expect(counterAddressNotice({})).toBeNull();
    expect(counterAddressNotice(null)).toBeNull();
  });
});

describe('visibleShellOffset — 殻を見えている窓へ合わせる（Q-20260927-15 ①）', () => {
  it('🔴 キーボードで iOS が窓を下へずらしたら、その分だけ殻も下げる', () => {
    expect(visibleShellOffset({ offsetTop: 190, scale: 1 })).toBe(190);
    expect(visibleShellOffset({ offsetTop: 12.4, scale: 1 })).toBe(12);
  });
  it('ずれていない・測れない・拡大中は下げない', () => {
    expect(visibleShellOffset({ offsetTop: 0, scale: 1 })).toBe(0);
    expect(visibleShellOffset(null)).toBe(0);
    expect(visibleShellOffset({ offsetTop: Number.NaN, scale: 1 })).toBe(0);
    expect(visibleShellOffset({ offsetTop: 200, scale: 2 })).toBe(0);
  });
});

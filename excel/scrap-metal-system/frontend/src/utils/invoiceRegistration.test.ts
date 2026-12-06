import { describe, it, expect } from 'vitest';
import {
  hasValidInvoiceCheckDigit,
  INVOICE_REGISTRATION_RE,
  resolveInvoiceBadge,
  isInvoiceHolderKind,
  invoiceHolderForSlip,
  normalizeInvoiceRegistration,
  validateInvoiceRegistration,
  resolveInvoiceCommit,
  invoiceVerificationPatch,
  stripLegacyInvoiceFromName,
  corporationSearchQuery,
  registrationStatusFace,
  ntaRowUse,
  ntaRowPickable,
  PREFECTURES,
} from './invoiceRegistration';
import type { RegistrationStatus } from '../api/nta';

/**
 * 純粋関数のみ。React も i18n も import しない（T4 の要件）。
 * ここでの断言はすべて「表示文言」ではなく「値・分岐」を見る。
 */

/**
 * 対照表 docs/fixtures/invoice-registration-normalization.json は<b>このパッケージの外</b>にある。
 * 静的 import にすると `tsc -b` がコンパイル時に実体を要求し、このディレクトリだけを上げる
 * Vercel の本番ビルドで TS2307 になって落ちる（2026-09-16 に実際に落ちた。8/22 の node:fs と同じ
 * 「tsc -b の射程」の穴）。import.meta.glob なら型は実体を要求せず、vitest の実行時にだけ読む。
 * ⚠️ 読めなかったときに空の表で緑にならないよう、件数を先に断言している。
 */
type ParityCase = { input: string; expected: string };
type ParityFixture = { cases: ParityCase[] };
const PARITY_FILES = import.meta.glob('../../../docs/fixtures/invoice-registration-normalization.json', {
  eager: true,
  import: 'default',
}) as Record<string, ParityFixture>;
const parity: ParityFixture = Object.values(PARITY_FILES)[0] ?? { cases: [] };

describe('INVOICE_REGISTRATION_RE', () => {
  it('T+半角13桁だけを受理する', () => {
    expect(INVOICE_REGISTRATION_RE.test('T1234567890123')).toBe(true);
    expect(INVOICE_REGISTRATION_RE.test('T123456789012')).toBe(false); // 12桁
    expect(INVOICE_REGISTRATION_RE.test('T12345678901234')).toBe(false); // 14桁
    expect(INVOICE_REGISTRATION_RE.test('1234567890123')).toBe(false); // Tなし
    expect(INVOICE_REGISTRATION_RE.test('t1234567890123')).toBe(false); // 小文字t
  });
});

describe('normalizeInvoiceRegistration', () => {
  it('全角Ｔ＋全角数字を半角Tと半角数字へ揃える', () => {
    expect(normalizeInvoiceRegistration('Ｔ１２３４５６７８９０１２３')).toBe('T1234567890123');
  });

  it('空白・括弧・ハイフンが混じっていても除去する', () => {
    expect(normalizeInvoiceRegistration('T 1234567890123')).toBe('T1234567890123');
    expect(normalizeInvoiceRegistration('(1234567890123)')).toBe('T1234567890123');
    expect(normalizeInvoiceRegistration('「Ｔ－１２３４５６７８９０１２３」')).toBe('T1234567890123');
  });

  it('裸の半角13桁にはTを補う', () => {
    expect(normalizeInvoiceRegistration('1234567890123')).toBe('T1234567890123');
  });

  it('14桁は不正な形のまま返す（Tは補わない・ここでは検証しない）', () => {
    expect(normalizeInvoiceRegistration('T12345678901234')).toBe('T12345678901234');
    expect(INVOICE_REGISTRATION_RE.test(normalizeInvoiceRegistration('T12345678901234'))).toBe(false);
  });

  it('空文字は空文字のまま', () => {
    expect(normalizeInvoiceRegistration('')).toBe('');
  });

  /**
   * STRIP_CHARS_RE の Javadoc が警告する2文字 —— MINUS SIGN(U+2212) と
   * 長音記号「ー」(U+30FC) —— は意図して除去対象に含めていない。
   * 「ー」はカナの名前にも出る文字なので、ここで拾うと巻き添えで壊す（査読1巡目）。
   * 除去されず残ることで、値は保存可能な形に「こっそり修復」されず、
   * validateInvoiceRegistration が正しく弾くことまで確かめる。
   */
  it('MINUS SIGN(U+2212)は除去せず残す（誤って有効な形に化けさせない）', () => {
    const raw = `T1234567890123${'−'}`;
    const normalized = normalizeInvoiceRegistration(raw);
    expect(normalized).toContain('−');
    expect(validateInvoiceRegistration(normalized)).not.toBeNull();
  });

  it('長音記号「ー」(U+30FC)は除去せず残す（カナの名前に出る文字のため）', () => {
    const raw = `${'ー'}T1234567890123`;
    const normalized = normalizeInvoiceRegistration(raw);
    expect(normalized).toContain('ー');
    expect(validateInvoiceRegistration(normalized)).not.toBeNull();
  });

  /**
   * 後端 util/InvoiceRegistrationNormalizer.java（コミット a26d2818）の normalize() を
   * 実際にコンパイル・実行して得た出力を、そのままここへ写した表（ドリフトの早期発見が目的）。
   * 手順は Java 側と同じ順（Ｔ/ｔ→T → 全角数字→半角 → toUpperCase → 記号除去 → 裸13桁にT補完）。
   */
  // ⚠️ 対照表は docs/fixtures/invoice-registration-normalization.json に 1 つだけ置く。
  //    kaisha-web/（会社しらべ）にも同じ純関数の写しがあり、そちらのテストも同じファイルを読む ——
  //    実装を共有せず<b>テストベクトルを共有</b>して、3 つの実装（Java / frontend / kaisha-web）が
  //    黙って離れないようにしている。行を足すときは Java 側で実測してから JSON へ。
  it('対照表が読めている（Java 実測 14 件以上。0 件で緑にしない）', () => {
    expect(parity.cases.length).toBeGreaterThanOrEqual(14);
  });

  const JAVA_PARITY_CASES: ReadonlyArray<[string, string]> = parity.cases.map(
    (c: ParityCase): [string, string] => [c.input, c.expected],
  );

  it.each(JAVA_PARITY_CASES)(
    '後端 InvoiceRegistrationNormalizer と同じ結果: %s → %s',
    (input, expected) => {
      expect(normalizeInvoiceRegistration(input)).toBe(expected);
    }
  );
});

describe('validateInvoiceRegistration', () => {
  it('正しい形式は null（エラーなし）', () => {
    expect(validateInvoiceRegistration('T1234567890123')).toBeNull();
  });

  it('空はクリア扱いで null', () => {
    expect(validateInvoiceRegistration('')).toBeNull();
  });

  it('T無し・桁数違いはエラー文言を返す', () => {
    expect(validateInvoiceRegistration('1234567890123')).not.toBeNull();
    expect(validateInvoiceRegistration('T12345678901234')).not.toBeNull();
    expect(validateInvoiceRegistration('T123456789012')).not.toBeNull();
  });
});

describe('resolveInvoiceCommit — 3態', () => {
  it('現在値と同じ（正規化後）なら noop', () => {
    expect(resolveInvoiceCommit('T1234567890123', 'T1234567890123')).toEqual({ action: 'noop' });
    // 生の見た目が違っても正規化後が同じなら noop
    expect(resolveInvoiceCommit('Ｔ１２３４５６７８９０１２３', 'T1234567890123')).toEqual({ action: 'noop' });
    // 空→空も noop（クリア済みのものをもう一度クリアしない）
    expect(resolveInvoiceCommit('', '')).toEqual({ action: 'noop' });
  });

  it('現在値と違う正しい形式なら save', () => {
    expect(resolveInvoiceCommit('T9234567890123', '')).toEqual({
      action: 'save',
      value: 'T9234567890123',
    });
    // クリア（空にする）も save
    expect(resolveInvoiceCommit('', 'T1234567890123')).toEqual({ action: 'save', value: '' });
  });

  it('不正な形式なら reject（現在値は変更しない）', () => {
    const r = resolveInvoiceCommit('T12345678901234', '');
    expect(r.action).toBe('reject');
    if (r.action === 'reject') expect(r.error.length).toBeGreaterThan(0);
  });
});

describe('invoiceVerificationPatch — 保存する核验状态', () => {
  it('国税庁で登録を確認できた番号は VERIFIED_REGISTERED にする', () => {
    expect(invoiceVerificationPatch({ registered: 'yes', nameMismatch: false })).toEqual({
      invoiceRegistrationStatus: 'VERIFIED_REGISTERED',
      invoiceRegistrationVerificationSource: 'NTA_API',
      invoiceRegistrationVerificationUpdate: true,
    });
  });

  it.each(['no', 'expired', 'disposed'] as const)(
    '国税庁で %s の番号は VERIFIED_NOT_FOUND にする',
    (registered) => {
      expect(invoiceVerificationPatch({ registered, nameMismatch: false })).toEqual({
        invoiceRegistrationStatus: 'VERIFIED_NOT_FOUND',
        invoiceRegistrationVerificationSource: 'NTA_API',
        invoiceRegistrationVerificationUpdate: true,
      });
    }
  );

  it('照会できない番号は、推測せず UNVERIFIED にする', () => {
    expect(invoiceVerificationPatch({ registered: 'unknown', nameMismatch: false })).toEqual({
      invoiceRegistrationStatus: 'UNVERIFIED',
      invoiceRegistrationVerificationSource: 'MANUAL_ENTRY',
      invoiceRegistrationVerificationUpdate: true,
    });
  });

  it('人工确认は国税庁结果と同じ状态构造で来源だけ MANUAL にする', () => {
    expect(
      invoiceVerificationPatch(
        { registered: 'unknown', nameMismatch: false },
        'VERIFIED_REGISTERED'
      )
    ).toEqual({
      invoiceRegistrationStatus: 'VERIFIED_REGISTERED',
      invoiceRegistrationVerificationSource: 'MANUAL',
      invoiceRegistrationVerificationUpdate: true,
    });
  });
});

describe('stripLegacyInvoiceFromName', () => {
  it('14桁の実例（（有）イシダ工業（T10210020346911）) — 14桁は found=null だが cleaned は外す', () => {
    const r = stripLegacyInvoiceFromName('（有）イシダ工業（T10210020346911）');
    expect(r.cleaned).toBe('（有）イシダ工業');
    expect(r.found).toBeNull();
  });

  it('全角の実例（(株)ＣＸＺリューションズ（Ｔ５０１０００１１０２１７８）) — 正しい13桁は found に入る', () => {
    const r = stripLegacyInvoiceFromName('(株)ＣＸＺリューションズ（Ｔ５０１０００１１０２１７８）');
    expect(r.cleaned).toBe('(株)ＣＸＺリューションズ');
    expect(r.found).toBe('T5010001102178');
  });

  it('外すと名前が空になる場合は原文を cleaned として返す（found は掴めた番号のまま）', () => {
    const r = stripLegacyInvoiceFromName('（Ｔ５０１０００１１０２１７８）');
    expect(r.cleaned).toBe('（Ｔ５０１０００１１０２１７８）');
    expect(r.found).toBe('T5010001102178');
  });

  it('電話番号風11桁は触らない（一致なし）', () => {
    const r = stripLegacyInvoiceFromName('田中商店09012345678');
    expect(r.cleaned).toBe('田中商店09012345678');
    expect(r.found).toBeNull();
  });

  it('一致が無ければ found は null・cleaned は原文', () => {
    const r = stripLegacyInvoiceFromName('山田商店');
    expect(r.cleaned).toBe('山田商店');
    expect(r.found).toBeNull();
  });
});

describe('corporationSearchQuery', () => {
  it('前に付いた法人格の語を外す', () => {
    expect(corporationSearchQuery('株式会社サンプル商事')).toBe('サンプル商事');
  });

  it('後ろに付いた法人格の語を外す', () => {
    expect(corporationSearchQuery('サンプル商事株式会社')).toBe('サンプル商事');
  });

  it('記号形（全角括弧）を外す', () => {
    expect(corporationSearchQuery('（株）サンプル商事')).toBe('サンプル商事');
    expect(corporationSearchQuery('サンプル商事（株）')).toBe('サンプル商事');
  });

  it('記号形（半角括弧）を外す', () => {
    expect(corporationSearchQuery('(株)サンプル商事')).toBe('サンプル商事');
  });

  it('㈱ / ㈲ の合字も外す', () => {
    expect(corporationSearchQuery('サンプル商事㈱')).toBe('サンプル商事');
  });

  it('全角英数字はそのまま残す（Ｍ．Ｉ．Ｈ株式会社 → Ｍ．Ｉ．Ｈ）', () => {
    expect(corporationSearchQuery('Ｍ．Ｉ．Ｈ株式会社')).toBe('Ｍ．Ｉ．Ｈ');
  });

  it('法人格の語だけの入力は外した結果が空になるため原文を返す', () => {
    expect(corporationSearchQuery('株式会社')).toBe('株式会社');
  });

  it('旧番号のかたまりも外してから法人格を外す', () => {
    expect(corporationSearchQuery('株式会社サンプル商事（T1234567890123）')).toBe('サンプル商事');
  });
});

describe('registrationStatusFace', () => {
  function status(over: Partial<RegistrationStatus> = {}): RegistrationStatus {
    return {
      registrationNumber: 'T1234567890123',
      registered: true,
      name: '株式会社サンプル商事',
      address: '東京都',
      kind: '2',
      kindLabel: '法人',
      registrationDate: '2023-10-01',
      disposalDate: null,
      expireDate: null,
      process: '01',
      processLabel: '新規',
      latest: true,
      ...over,
    };
  }

  it('undefined → unknown', () => {
    expect(registrationStatusFace(undefined)).toEqual({ registered: 'unknown', nameMismatch: false });
  });

  it('registered:false → no', () => {
    const f = registrationStatusFace(status({ registered: false, name: '' }));
    expect(f.registered).toBe('no');
  });

  // process==='03' と expireDate は OR — 片方だけでも expired になることを
  // それぞれ単独で確かめる（両方同時に立てるテストだと ||→&& の退行を検出できない。査読1巡目）
  describe('expired — process==="03" と expireDate は独立に効く（OR）', () => {
    it('process=03 だけで expired（expireDate は無い）', () => {
      const f = registrationStatusFace(status({ process: '03' }));
      expect(f.registered).toBe('expired');
    });

    it('expireDate だけで expired（process は 03/04 のどちらでもない）', () => {
      const f = registrationStatusFace(status({ expireDate: '2026-01-01' }));
      expect(f.registered).toBe('expired');
      expect(f.date).toBe('2026-01-01');
    });
  });

  // process==='04' と disposalDate も同様（OR）
  describe('disposed — process==="04" と disposalDate は独立に効く（OR）', () => {
    it('process=04 だけで disposed（disposalDate は無い）', () => {
      const f = registrationStatusFace(status({ process: '04' }));
      expect(f.registered).toBe('disposed');
    });

    it('disposalDate だけで disposed（process は 03/04 のどちらでもない）', () => {
      const f = registrationStatusFace(status({ disposalDate: '2026-02-02' }));
      expect(f.registered).toBe('disposed');
      expect(f.date).toBe('2026-02-02');
    });
  });

  it('それ以外 → yes（日付は registrationDate）', () => {
    const f = registrationStatusFace(status());
    expect(f.registered).toBe('yes');
    expect(f.date).toBe('2023-10-01');
  });

  describe('nameMismatch — 両方の名前があり、緩く比べて違うときだけ true', () => {
    it('全角半角・空白・法人格の語が違うだけなら false（同一とみなす）', () => {
      const f = registrationStatusFace(
        status({ name: '株式会社ＡＢＣ商事' }),
        'ABC商事'
      );
      expect(f.nameMismatch).toBe(false);
    });

    it('明確に違う名前なら true', () => {
      const f = registrationStatusFace(status({ name: '株式会社サンプル商事' }), '全然別の名前商事');
      expect(f.nameMismatch).toBe(true);
    });

    it('片方の名前が無ければ false（比較材料が無いので警告しない）', () => {
      const f = registrationStatusFace(status({ name: '株式会社サンプル商事' }), undefined);
      expect(f.nameMismatch).toBe(false);
    });
  });
});

describe('PREFECTURES', () => {
  it('47件ちょうど', () => {
    expect(PREFECTURES.length).toBe(47);
  });

  it('コードが一意', () => {
    const codes = PREFECTURES.map((p) => p.code);
    expect(new Set(codes).size).toBe(47);
  });

  it('コードは0埋め2桁で01〜47', () => {
    for (const p of PREFECTURES) {
      expect(p.code).toMatch(/^\d{2}$/);
    }
    expect(PREFECTURES[0].code).toBe('01');
    expect(PREFECTURES[46].code).toBe('47');
  });

  it('14が神奈川県（JIS X 0401 の並び）', () => {
    expect(PREFECTURES.find((p) => p.code === '14')?.name).toBe('神奈川県');
  });

  it('01が北海道・47が沖縄県', () => {
    expect(PREFECTURES[0].name).toBe('北海道');
    expect(PREFECTURES[46].name).toBe('沖縄県');
  });
});

describe('resolveInvoiceBadge', () => {
  /**
   * 🔴 **元は「顧客が決まっていなければ何も出さない」だった。**
   * 大王の裁定 2026-09-05 で変わった:
   *
   * > 「この 2 つの選択肢は**常年**表示されているべき。法人なら**名刺を受け取った第一時間に
   * > スキャン＆コピーする**。その時点では車牌も名前もまだ入れていない。
   * > それだと会社名でインボイス番号を引く機能が使えないのか？」
   *
   * 隠していたので、**名刺を手にした瞬間に押せる物が画面に 1 つも無かった**。
   *
   * ⚠️ ただし元の規則が守っていたもの（**前の客の番号が新しい伝票へ残らない**）は
   * そのまま守る —— 規則を消すのではなく、**見る先を変える**。
   */
  it('顧客が決まっていなくても押せる形で出す（名刺を受け取った第一時間のため）', () => {
    expect(resolveInvoiceBadge({ customerId: null }).kind).toBe('unassigned');
    expect(resolveInvoiceBadge({}).kind).toBe('unassigned');
  });

  it('🔴 顧客が決まっていないとき、顧客マスタの番号は絶対に見ない（前の客の番号を残さない）', () => {
    // registration は「前に選んでいた客の値」が残っていることがある。
    // これを出すと、別の客の伝票に他人の登録番号が載る
    const state = resolveInvoiceBadge({ customerId: null, registration: 'T1234567890123' });
    expect(state.kind).toBe('unassigned');
    expect(JSON.stringify(state)).not.toContain('T1234567890123');
  });

  it('顧客が決まる前に控えた番号は、このタブの分だけを出す', () => {
    const state = resolveInvoiceBadge({
      customerId: null,
      registration: 'T9999999999999',      // 前の客の値。出してはいけない
      pendingRegistration: 'T1234567890123', // このタブが預かっている値
    });
    expect(state).toEqual({ kind: 'registered', value: 'T1234567890123' });
  });

  it('0 を「顧客なし」に落とさない（== ではなく == null で見ていることの確認）', () => {
    expect(resolveInvoiceBadge({ customerId: 0, registration: '' }).kind).toBe('none');
  });

  it('取得中は「確認中」— まだ判らないものを「なし」と言わない', () => {
    expect(resolveInvoiceBadge({ customerId: 7, registration: undefined, loading: true }).kind).toBe('loading');
  });

  it('取れなかったときは「未取得」— これも「なし」に倒さない', () => {
    expect(resolveInvoiceBadge({ customerId: 7, registration: undefined, loading: false }).kind).toBe('unknown');
    expect(resolveInvoiceBadge({ customerId: 7, registration: undefined }).kind).toBe('unknown');
  });

  /**
   * これが今回直した欠陥そのもの。前は `reg || t('登録なし')` の 1 本で潰していたので、
   * 顧客を選んだ瞬間（まだ引けていない）に「登録なし」が閃いていた。
   */
  it('undefined と空文字は別の答えになる', () => {
    const notYet = resolveInvoiceBadge({ customerId: 7, registration: undefined, loading: true });
    const reallyNone = resolveInvoiceBadge({ customerId: 7, registration: '', loading: true });
    expect(notYet.kind).toBe('loading');
    expect(reallyNone.kind).toBe('none');
    expect(notYet.kind).not.toBe(reallyNone.kind);
  });

  it('取得済みで空なら「なし」— loading が立っていても引けた結果を優先する', () => {
    expect(resolveInvoiceBadge({ customerId: 7, registration: '', loading: true }).kind).toBe('none');
    expect(resolveInvoiceBadge({ customerId: 7, registration: '', loading: false }).kind).toBe('none');
  });

  it('番号があればそのまま持ち上げる（整形も検証もここではしない）', () => {
    expect(resolveInvoiceBadge({ customerId: 7, registration: 'T1234567890123' }))
      .toEqual({ kind: 'registered', value: 'T1234567890123' });
    // 妥当でない値でも黙って隠さない — 隠すと直す手がかりが画面から消える
    expect(resolveInvoiceBadge({ customerId: 7, registration: 'T123' }))
      .toEqual({ kind: 'registered', value: 'T123' });
  });
});

describe('registrationStatusFace: 失効・取消を「登録されていません」に潰さない', () => {
  /**
   * 🔴 2026-09-16 に本番同型の応答で実測して見つけた既存の穴。
   * 後端は <b>失効(03)・取消(04) にも registered=false</b> を入れる（`UNREGISTERED_PROCESSES`）。
   * 判定の 1 行目が `registered === false` だったので、失効・取消の枝へは<b>永久に到達しなかった</b> ——
   * 「以前は登録されていた（期間中の取引は適格）」が「一度も登録がない」と同じ札になっていた。税務上は別物。
   */
  const base = {
    registrationNumber: 'T1021003009645', name: '合同会社塩谷鈴木工業', address: null,
    kind: '2', kindLabel: '法人', registrationDate: '2023-10-01', disposalDate: null,
    expireDate: null, process: '01', processLabel: '新規', latest: true,
  };

  it('失効（process=03・registered=false）は expired', () => {
    const face = registrationStatusFace({ ...base, registered: false, process: '03', expireDate: '2025-03-31' } as never);
    expect(face.registered).toBe('expired');
    expect(face.date).toBe('2025-03-31');
  });

  it('取消（process=04・registered=false）は disposed', () => {
    const face = registrationStatusFace({ ...base, registered: false, process: '04', disposalDate: '2024-12-31' } as never);
    expect(face.registered).toBe('disposed');
    expect(face.date).toBe('2024-12-31');
  });

  it('そもそも載っていない番号（process なし）は no のまま', () => {
    const face = registrationStatusFace({ ...base, registered: false, process: null, processLabel: null, registrationDate: null } as never);
    expect(face.registered).toBe('no');
  });

  it('生きている登録は yes のまま', () => {
    expect(registrationStatusFace({ ...base, registered: true } as never).registered).toBe('yes');
  });
});

describe('ntaRowUse（大王 2026-10-23「写清楚＋不印假号」: 法人番号の行から未登録の番号を選ばせない）', () => {
  it('登録あり → 使える', () => {
    expect(ntaRowUse('yes', false)).toBe('use');
    expect(ntaRowPickable('use')).toBe(true);
  });
  it('照会中・照会失敗（unknown）→ 「未確認」で使える', () => {
    expect(ntaRowUse('unknown', false)).toBe('unverified');
    expect(ntaRowPickable('unverified')).toBe(true);
  });
  it('🔴 法人番号はあるがインボイス未登録 → 使えない（VAXAL の形）', () => {
    expect(ntaRowUse('no', false)).toBe('noInvoice');
    expect(ntaRowPickable('noInvoice')).toBe(false);
  });
  it('失効・取消 → 使えない', () => {
    expect(ntaRowUse('expired', false)).toBe('lapsed');
    expect(ntaRowUse('disposed', false)).toBe('lapsed');
    expect(ntaRowPickable('lapsed')).toBe(false);
  });
  it('閉鎖は登録状況にかかわらず使えない', () => {
    expect(ntaRowUse('yes', true)).toBe('closed');
    expect(ntaRowUse('unknown', true)).toBe('closed');
    expect(ntaRowPickable('closed')).toBe(false);
  });
});

describe('🔴 個人で番号が無ければ発票の札を出さない（大王 2026-10-26）', () => {
  it('区分: 法人・個人事業主だけが番号を持ちうる', () => {
    expect(isInvoiceHolderKind('CORPORATE')).toBe(true);
    expect(isInvoiceHolderKind('SOLE_PROPRIETOR')).toBe(true);
    expect(isInvoiceHolderKind('INDIVIDUAL')).toBe(false);
    expect(isInvoiceHolderKind(null)).toBe(false);
    expect(isInvoiceHolderKind(undefined)).toBe(false);
  });

  it('個人: 未入力・なし・確認中・未取得のどれも出さない', () => {
    for (const input of [
      { customerId: null },
      { customerId: 7, registration: '' },
      { customerId: 7, registration: undefined, loading: true },
      { customerId: 7, registration: undefined, loading: false },
    ]) {
      expect(resolveInvoiceBadge({ ...input, invoiceHolder: false }).kind).toBe('hidden');
    }
  });

  it('個人でも番号が在れば出す（主档の番号・このタブが預かった番号）—— 在る番号を隠さない', () => {
    expect(resolveInvoiceBadge({ customerId: 7, registration: 'T1234567890123', invoiceHolder: false }))
      .toEqual({ kind: 'registered', value: 'T1234567890123' });
    expect(resolveInvoiceBadge({ customerId: null, pendingRegistration: 'T1234567890123', invoiceHolder: false }))
      .toEqual({ kind: 'registered', value: 'T1234567890123' });
  });

  it('法人・個人事業主はこれまでどおり（未入力も押せる形で出す）', () => {
    expect(resolveInvoiceBadge({ customerId: null, invoiceHolder: true }).kind).toBe('unassigned');
    expect(resolveInvoiceBadge({ customerId: 7, registration: '', invoiceHolder: true }).kind).toBe('none');
  });
});

describe('🔴 明確に個人のときだけ隠す・空白の新しい伝票は出す（大王 2026-10-26 問答卡）', () => {
  it('空白の新しい伝票（押していない・顧客なし）→ undefined＝出す。販売の顧客未決も同じ', () => {
    expect(invoiceHolderForSlip({ choice: null, customerId: null })).toBeUndefined();
    expect(resolveInvoiceBadge({ customerId: null, invoiceHolder: invoiceHolderForSlip({ choice: null }) })).toEqual({ kind: 'unassigned' });
  });
  it('操作員が「個人」を押した → false（番号が無ければ隠す）／法人・その他 → true', () => {
    expect(invoiceHolderForSlip({ choice: 'INDIVIDUAL', customerId: null })).toBe(false);
    expect(resolveInvoiceBadge({ customerId: null, invoiceHolder: invoiceHolderForSlip({ choice: 'INDIVIDUAL' }) })).toEqual({ kind: 'hidden' });
    expect(invoiceHolderForSlip({ choice: 'CORPORATE' })).toBe(true);
    expect(invoiceHolderForSlip({ choice: 'SOLE_PROPRIETOR' })).toBe(true);
  });
  it('個人の顧客を選んだ → false／法人の顧客 → true／主档の区分が不明 → undefined', () => {
    expect(invoiceHolderForSlip({ choice: null, customerId: 5, masterKind: 'INDIVIDUAL' })).toBe(false);
    expect(invoiceHolderForSlip({ choice: null, customerId: 5, masterKind: 'CORPORATE' })).toBe(true);
    expect(invoiceHolderForSlip({ choice: null, customerId: 5, masterKind: null })).toBeUndefined();
  });
  it('押した区分は主档より優先', () => {
    expect(invoiceHolderForSlip({ choice: 'CORPORATE', customerId: 5, masterKind: 'INDIVIDUAL' })).toBe(true);
  });
});

describe('検査用数字（裁定 158〔仮番〕・10-30 渡辺製作所の打ち直し）', () => {
  it('正しい番号は通り、2 桁入れ替えは落ちる', () => {
    expect(hasValidInvoiceCheckDigit('T2810754663577')).toBe(true);
    expect(hasValidInvoiceCheckDigit('T2801754663577')).toBe(false);
    expect(hasValidInvoiceCheckDigit('T9234567890123')).toBe(true);
    expect(hasValidInvoiceCheckDigit('T1234567890123')).toBe(false);
    expect(hasValidInvoiceCheckDigit('T123')).toBe(false);
  });
  it('新しく打った番号だけ止める（同じ番号は noop のまま）', () => {
    expect(resolveInvoiceCommit('T2801754663577', '').action).toBe('reject');
    expect(resolveInvoiceCommit('T1234567890123', 'T1234567890123').action).toBe('noop');
    expect(resolveInvoiceCommit('T2810754663577', '')).toEqual({ action: 'save', value: 'T2810754663577' });
  });
});

import { describe, it, expect } from 'vitest';
import {
  COUNTER_DISCARD_AFTER_MS,
  COUNTER_VEIL_AFTER_MS,
  parseCounterDisplay,
  resolveCounterFace,
  resolveIdleState,
  shownCustomerAddress,
  shownContactBirthDate,
  COUNTER_IDLE_VIDEO_AFTER_MS,
  shouldPlayIdleVideo,
  type CounterFace,
} from './counterTablet';

describe('客に見せてよい内容の白名単（V93）', () => {
  it('🔴 知らない鍵は捨てる —— PC が電話や生年月日を積んでも画面へ出さない', () => {
    const display = parseCounterDisplay(
      JSON.stringify({
        name: '田中',
        plateNo: '1234',
        // 以下は「積まれたら漏れる」もの。1 つでも通ったらこの断言は落ちる
        phone: '090-0000-0000',
        birthDate: '1980-01-01',
        idDocumentNo: '123456789012',
      })
    );

    expect(display).toEqual({ name: '田中', plateNo: '1234' });
    // 値そのものが混ざっていないことも見る（鍵名を変えて積まれる形への保険）
    expect(JSON.stringify(display)).not.toContain('090-');
    expect(JSON.stringify(display)).not.toContain('1980');
    expect(JSON.stringify(display)).not.toContain('123456789012');
  });

  /**
   * 🔴 ご住所もお電話も<b>捨てる</b>（根の裁定表 2026-09-25「住所・生年月日は従来どおり出さない」・Q-20）。
   *
   * <p>2026-09-18〜25 はここに「ご住所は通す」が立っていた（09-18「地址也显示」）。09-25 の裁定で戻したので、
   * 守っている字も同じ便で直した（決まりを変えたら守衛の文言も直す —— 逆向きの安全装置にしない）。</p>
   */
  it('🔴 ご住所もお電話も捨てる（主档の控えを客の端末へ出さない）', () => {
    const display = parseCounterDisplay(
      JSON.stringify({
        name: '田中',
        plateNo: '1234',
        address: '神奈川県横浜市…',
        phone: '090-0000-0000',
        contact: { name: '架空 来店', furigana: 'カクウ', birthDate: '1970-01-01' },
      })
    );

    // toEqual は<b>過不足なし</b>の照合 —— 住所・電話・担当者の生年月日が通れば余分な鍵として落ちる
    expect(display).toEqual({ name: '田中', plateNo: '1234', contact: { name: '架空 来店', furigana: 'カクウ' } });
    expect(JSON.stringify(display)).not.toContain('横浜');
    expect(JSON.stringify(display)).not.toContain('1970');
  });

  /**
   * 裁定 71-1（2026-09-18）。**住所（裁定 70-4）とは逆方向の裁定**で、
   * 車牌の 3 項は主档の値でも客の画面へ出してよい —— 大王が代価を承知のうえで決めた。
   * 理由: 車牌は自宅住所ほど機微ではなく、その車は現に外に停まっている。
   *
   * ⚠️ この it は「白名単を通ること」だけを見る。**詰める送り手はまだ居ない**
   * （`SlipForm.tsx` の 2 か所は PR #149 と衝突するので別便）。
   * 受け皿だけ先に置いた状態を、この注記ごと固定する。
   */
  it('🔴 車牌の地名・分類・かなは出してよい（裁定 71-1・受け皿のみ、送り手は別便）', () => {
    expect(
      parseCounterDisplay(
        JSON.stringify({ plateRegion: '相模', plateClass: '300', plateKana: 'さ' })
      )
    ).toEqual({ plateRegion: '相模', plateClass: '300', plateKana: 'さ' });
  });

  it('車牌 3 項は空文字なら鍵ごと落ちる（欠けは undefined であって空文字ではない）', () => {
    expect(
      parseCounterDisplay(JSON.stringify({ plateRegion: '', plateClass: '  ', plateKana: 'さ' }))
    ).toEqual({ plateKana: 'さ' });
  });

  it('🔴 前回ご来店は客の iPad に出さない —— PC が誤って送っても落とす（裁定 71-8・45-4 を廃止）', () => {
    expect(parseCounterDisplay(JSON.stringify({ lastVisit: '8月12日' }))).toEqual({});
    expect(parseCounterDisplay(JSON.stringify({ lastVisit: '8月12日', plateNo: '1234' }))).toEqual({ plateNo: '1234' });
  });

  it('🔴 壊れた JSON で落ちない —— 白画面は客の前で復旧できない', () => {
    expect(parseCounterDisplay('{ここは JSON ではない')).toEqual({});
    expect(parseCounterDisplay('null')).toEqual({});
    expect(parseCounterDisplay('[1,2,3]')).toEqual({});
    expect(parseCounterDisplay('"ただの文字列"')).toEqual({});
    expect(parseCounterDisplay(undefined)).toEqual({});
    expect(parseCounterDisplay(null)).toEqual({});
    expect(parseCounterDisplay('   ')).toEqual({});
  });

  it('文字列でない値・空白だけの値は無いものとして扱う', () => {
    expect(parseCounterDisplay(JSON.stringify({ name: 123, plateNo: '  ' }))).toEqual({
      name: undefined,
      plateNo: undefined,
    });
  });
});

describe('どの面を出すか', () => {
  const base = { hasCredential: true, online: true, session: null, justFinished: false };

  it('資格が無ければ、通信が死んでいても「未登録」と言う（原因を取り違えさせない）', () => {
    expect(resolveCounterFace({ ...base, hasCredential: false, online: false })).toBe('unregistered');
  });

  it('資格があって仕事が無ければ待機', () => {
    expect(resolveCounterFace(base)).toBe('idle');
  });

  it('仕事が来たら接客中', () => {
    expect(resolveCounterFace({ ...base, session: { id: 'x' } })).toBe('serving');
  });

  it('送信直後は完了画面（仕事が消えても「ありがとう」を出し切る）', () => {
    expect(resolveCounterFace({ ...base, justFinished: true })).toBe('done');
  });

  it('後端へ届かなければオフライン', () => {
    expect(resolveCounterFace({ ...base, online: false })).toBe('offline');
  });

  it('🔴 係員が取り消したら名乗る（裁定 4-3）—— 黙って待機へ戻さない', () => {
    expect(resolveCounterFace({ ...base, justCancelled: true })).toBe('cancelled');
  });

  it('🔴 取消は完了より強い —— 「ありがとうございます」と入れ替わって見えない', () => {
    expect(resolveCounterFace({ ...base, justCancelled: true, justFinished: true })).toBe('cancelled');
  });

  it('🔴 取消はオフラインより強い —— 知った時点では繋がっていた。伝え切る', () => {
    expect(resolveCounterFace({ ...base, justCancelled: true, online: false })).toBe('cancelled');
  });

  it('資格が無ければ取消より登録が先（画面に出せる情報が無い）', () => {
    expect(resolveCounterFace({ ...base, hasCredential: false, justCancelled: true })).toBe('unregistered');
  });

  it('陰性対照: 取り消されていなければ従来どおり', () => {
    expect(resolveCounterFace({ ...base, justCancelled: false })).toBe('idle');
    expect(resolveCounterFace({ ...base, session: { id: 'x' }, justCancelled: false })).toBe('serving');
  });
});

describe('客が席を離れたとき（裁定 62-1）', () => {
  it('🔴 3 分では捨てない —— 覆うだけ。車のナンバーを見に出ただけで入力が消える形を作らない', () => {
    expect(resolveIdleState(COUNTER_VEIL_AFTER_MS)).toBe('veiled');
    expect(resolveIdleState(COUNTER_DISCARD_AFTER_MS - 1)).toBe('veiled');
  });

  it('10 分でようやく捨てる', () => {
    expect(resolveIdleState(COUNTER_DISCARD_AFTER_MS)).toBe('discarded');
  });

  it('触っている間は何も起きない', () => {
    expect(resolveIdleState(0)).toBe('active');
    expect(resolveIdleState(COUNTER_VEIL_AFTER_MS - 1)).toBe('active');
  });

  it('覆う時刻は捨てる時刻より必ず早い（逆転したら「消えてから覆う」になる）', () => {
    expect(COUNTER_VEIL_AFTER_MS).toBeLessThan(COUNTER_DISCARD_AFTER_MS);
  });
});

/**
 * iPad に出すご住所（大王 2026-09-26 問答卡「带出上次的住址，客人可改（09-18 说法）」）。
 * 主档の住所は<b>証件で一意に当たった老客</b>の分（後端の一意照合の結果）だけが来る —— PC が手で選んだ客・証件なしの客には来ない。
 * 順は <b>客がその場で選んだ値 → 一意照合の主档 → 今回の証件</b>。生年月日は従来どおり出さない。
 */
describe('iPad に出すご住所', () => {
  it('客がその場で選んだ住所がいちばん強い', () => {
    expect(shownCustomerAddress('いま選んだ住所', '主档の住所', '証明書に書いてある住所')).toBe('いま選んだ住所');
  });
  it('🔴 証明書で一意に当たった老客は主档の住所を出す（客が直せる）—— 証明書の住所より先', () => {
    expect(shownCustomerAddress(undefined, '主档の住所', '証明書に書いてある住所')).toBe('主档の住所');
  });
  it('当たらなければ今回の証明書の住所', () => {
    expect(shownCustomerAddress(undefined, undefined, '証明書に書いてある住所')).toBe('証明書に書いてある住所');
  });
  it('🔴 証明書を読んでいない便は空欄 → 客が選んで入れる（Q-20）', () => {
    expect(shownCustomerAddress(undefined, undefined, undefined)).toBe('');
  });
  it('空白だけの値は「無い」として扱う', () => {
    expect(shownCustomerAddress('   ', '  ', '証明書')).toBe('証明書');
  });
});

describe('担当者の生年月日（主档の控えは使わない）', () => {
  it('その場の入力 → 今回の証明書', () => {
    expect(shownContactBirthDate('1980-02-02', '1960-03-03')).toBe('1980-02-02');
    expect(shownContactBirthDate(undefined, '1960-03-03')).toBe('1960-03-03');
  });
  it('🔴 どちらも無ければ空欄', () => {
    expect(shownContactBirthDate(undefined, undefined)).toBe('');
  });
});

describe('待機の面で流す説明の短片（裁定 2026-09-20）', () => {
  it('待機の面で 30 秒を越えたら流す', () => {
    expect(shouldPlayIdleVideo('idle', COUNTER_IDLE_VIDEO_AFTER_MS)).toBe(true);
    expect(shouldPlayIdleVideo('idle', COUNTER_IDLE_VIDEO_AFTER_MS + 1_000)).toBe(true);
  });

  it('30 秒に満たないうちは流さない', () => {
    expect(shouldPlayIdleVideo('idle', 0)).toBe(false);
    expect(shouldPlayIdleVideo('idle', COUNTER_IDLE_VIDEO_AFTER_MS - 1)).toBe(false);
  });

  // 🔴 これが本体。どれか 1 つでも true になったら、客の業務の上に宣伝が被さる
  it.each<CounterFace>(['serving', 'done', 'cancelled', 'offline', 'unregistered'])(
    '待機以外の面（%s）では、何分経っても流さない',
    (face) => {
      expect(shouldPlayIdleVideo(face, 0)).toBe(false);
      expect(shouldPlayIdleVideo(face, COUNTER_IDLE_VIDEO_AFTER_MS)).toBe(false);
      expect(shouldPlayIdleVideo(face, 60 * 60_000)).toBe(false);
    },
  );

  it('接客中の覆いのしきい値とは別の数である', () => {
    expect(COUNTER_IDLE_VIDEO_AFTER_MS).toBeLessThan(COUNTER_VEIL_AFTER_MS);
  });
});

it('allows the selected company contact phone while keeping private address and document identifiers out of the display',()=>{
 expect(parseCounterDisplay(JSON.stringify({company:{name:'合成法人',phone:'045-000-9999',address:'非表示住所',birthDate:'1970-01-01',docNo:'SYNTHETIC'}})).company).toEqual({name:'合成法人',phone:'045-000-9999'});
});


describe('operator document choice source in display', () => {
  it('keeps only the server version and does not generate a choice for ordinary displays', () => {
    expect(parseCounterDisplay(JSON.stringify({ operatorDocumentChoiceVersion: 'server-choice-B', unknownNonce: 'x' }))).toMatchObject({ operatorDocumentChoiceVersion: 'server-choice-B' });
    expect(parseCounterDisplay('{}').operatorDocumentChoiceVersion).toBeUndefined();
    expect(parseCounterDisplay(JSON.stringify({ operatorDocumentChoiceVersion: 'server-choice-B' }), 'CORPORATE_QUICK').operatorDocumentChoiceVersion).toBeUndefined();
  });
  it.each([null, 42, {}, '', ['x']])('rejects invalid version %j', operatorDocumentChoiceVersion => {
    expect(parseCounterDisplay(JSON.stringify({ operatorDocumentChoiceVersion })).operatorDocumentChoiceVersion).toBeUndefined();
  });
});


describe('司機直接署名の印を OCR 端が読む白名単（Q-21 (d)）', () => {
  const stamp = { customerId: 7, contactId: 21, newIntakeId: 99, driverName: '山田 太郎', companyName: '架空運送株式会社', driverVersion: 'v1', adoptedAt: '2026-10-08T10:00:00' };
  it('司機名・会社名・司機 id・預かり id だけを拾う（版・時刻・顧客 id は端末へ出さない）', () => {
    const d = parseCounterDisplay(JSON.stringify({ driverDirectSign: stamp }));
    expect(d.driverDirectSign).toEqual({ contactId: 21, intakeId: 99, driverName: '山田 太郎', companyName: '架空運送株式会社' });
  });
  it('形が崩れた印は無いものとして扱う（名前が無い・id が整数でない）', () => {
    expect(parseCounterDisplay(JSON.stringify({ driverDirectSign: { ...stamp, driverName: '' } })).driverDirectSign).toBeUndefined();
    expect(parseCounterDisplay(JSON.stringify({ driverDirectSign: { ...stamp, contactId: '21' } })).driverDirectSign).toBeUndefined();
    expect(parseCounterDisplay(JSON.stringify({ driverDirectSign: 'x' })).driverDirectSign).toBeUndefined();
    expect(parseCounterDisplay(JSON.stringify({})).driverDirectSign).toBeUndefined();
  });
  it('法人の快速受付の表示には混ぜない', () => {
    expect(parseCounterDisplay(JSON.stringify({ driverDirectSign: stamp }), 'CORPORATE_QUICK').driverDirectSign).toBeUndefined();
  });
});

describe('明細の撤回: iPad は後端の withdrawnRev を拾う', () => {
  it('detailsSync.withdrawnRev を details へ', () => {
    const display = parseCounterDisplay(JSON.stringify({ detailsSync: { withdrawnRev: 'r1' } }));
    expect(display.details?.withdrawnRev).toBe('r1');
    expect(display.details?.rev).toBeUndefined();
  });
});

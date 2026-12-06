import { describe, it, expect } from 'vitest';
import { jaJP } from './locales/ja-JP';
import { zhCN } from './locales/zh-CN';
import { enUS } from './locales/en-US';
import { LOCALES, DEFAULT_LOCALE, MESSAGES, resolveLocale, translate } from './index';
import type { TranslationKey } from './types';

/**
 * 三言語化の守衛。
 *
 * <p><b>この守衛が守るのは 1 つ</b>: 「画面の言語は変えてよい。業務データ・現金計算・
 * 税理士 CSV・伝票印刷・客に渡る伝票は<b>一切変わってはいけない</b>」。</p>
 *
 * <p>後半は文字列の突き合わせではなく<b>依存の向き</b>で守る —— CSV・印刷・計算の
 * モジュールが i18n を <b>import しない</b>ことを検査する。文言を1つずつ数える守衛は
 * 追加のたびに漏れるが、「そもそも参照できない」なら漏れようが無い。</p>
 */

/* ============ ① キー集合が三言語で一致する ============ */
describe('三言語のキー集合', () => {
  const tables = { 'ja-JP': jaJP, 'zh-CN': zhCN, 'en-US': enUS } as const;

  it('材料が空でない（検出器が空振りしていないことを先に確かめる）', () => {
    for (const [name, table] of Object.entries(tables)) {
      expect(Object.keys(table).length, name).toBeGreaterThan(50);
    }
  });

  it('zh-CN / ja-JP / en-US のキーが完全に一致する', () => {
    const ja = Object.keys(jaJP).sort();
    expect(Object.keys(zhCN).sort()).toEqual(ja);
    expect(Object.keys(enUS).sort()).toEqual(ja);
  });

  it('値が undefined / null になっているキーが無い', () => {
    for (const [name, table] of Object.entries(tables)) {
      for (const [key, value] of Object.entries(table)) {
        expect(typeof value, `${name}:${key}`).toBe('string');
      }
    }
  });

  it('キー名がそのまま値になっている（訳し忘れ）キーが無い', () => {
    for (const [name, table] of Object.entries(tables)) {
      for (const [key, value] of Object.entries(table)) {
        expect(value, `${name}:${key}`).not.toBe(key);
      }
    }
  });

  it('中文・English に日本語の仮名が残っていない（訳し漏れの検出）', () => {
    // ⚠️ 免除は一件も無い。大王の裁定 2026-09-17「中英日页面要一定分开，不要掺在一起」
    // 経過: 2026-09-01 に過剰免除を削り、2026-09-17 に残る 4 キー
    //（'売り' を業務の実値として出していた 3 つと 'purchaseMatrix.drilldownRemove' の「外す」）も
    // 文案ごと中国語・英語へ直して全廃した。**ここに例外を足す前に、まず訳せないか考えること。**
    const kana = /[ぁ-んァ-ヶ]/;
    for (const [name, table] of [['zh-CN', zhCN], ['en-US', enUS]] as const) {
      for (const [key, value] of Object.entries(table)) {
        expect(kana.test(value), `${name}:${key} = ${value}`).toBe(false);
      }
    }
  });

  /**
   * 🔴 大王の裁定 2026-09-17「中文就是中文，不需要中文跟日文加在一起」。
   *
   * <p>上の仮名の守衛は<b>漢字だけの日本語をすり抜ける</b>。実際 2026-09-17 に
   * 「買取」を中文へ訳すとき `'收购（買取）'` と書いた便が通ってしまい、本番で大王に
   * 二度指摘された（一度目は手機で車号の × を覆った幅の話、二度目がこの中日混排そのもの）。
   * 数え直したら zh-CN 5,533 件のうち <b>22 件</b>が同じ形だった。</p>
   *
   * <p>判定は「日本語の語」ではなく<b>簡体字に無い字</b>で見る —— 大王は繁体字も読みにくいと
   * 明言しているので（`use-simplified-chinese`）、日本の略字も繁体字も同じ一本で弾ける。
   * <b>English も同じ一本で見る</b>（裁定「中英日页面要一定分开」）—— 以前は
   * `Purchase (買取)` `Monthly (月結)` のように<b>日本語を括弧で添える</b>書き方が 21 件あった。
   * 紙の伝票と突き合わせるためだったが、大王は言語を混ぜないほうを選んだ。
   * ⚠️ この表は<b>この repo で実際に出た字</b>の積み上げ。新しい取りこぼしを見つけたら足すこと。</p>
   */
  it('中文・English に日本語/繁体の漢字が混ざっていない（大王の裁定 2026-09-17）', () => {
    // 簡体字では別の字になる（＝中文・English の画面に出てはいけない）漢字
    const NOT_SIMPLIFIED = /[売買価伝働込廃顧確証帳結現販処実発関経営図単済増]/;
    const hits: string[] = [];
    for (const [name, table] of [['zh-CN', zhCN], ['en-US', enUS]] as const) {
      for (const [key, value] of Object.entries(table)) {
        const m = value.match(NOT_SIMPLIFIED);
        if (m) hits.push(`${name}:${key} = ${value}（${m[0]}）`);
      }
    }
    expect(hits, `中文/English に日本語・繁体の字が残っている:\n${hits.join('\n')}`).toEqual([]);
  });

  /**
   * 🔴 <b>逆向き</b>。上の一本は「中文・English に日本語が混ざる」だけを見ていて、
   * <b>ja-JP に簡体字が混ざる</b>ほうは素通りする。
   *
   * <p>実際に踏んだ（2026-09-18・便6 段6）: 職業の 13 項目を 3 言語へ入れるとき、
   * 添字を 1 つずらして <b>ja-JP へ中文を、zh-CN へ English を</b>書き込んだ。
   * 鍵の集合は一致し、仮名の守衛も日本語→中文の守衛も通り、
   * <b>36 例の単体試験も全部緑</b>。見つけたのは画面の写真で、
   * 見出し「ご職業」の下に「公司职员・公务员」が並んでいた。</p>
   *
   * <p>⚠️ この表も<b>実際に出た字</b>の積み上げ。取りこぼしを見つけたら足すこと。</p>
   */
  it('🔴 ja-JP に簡体字が混ざっていない（逆向きの取りこぼし・2026-09-18 に実際に踏んだ）', () => {
    const SIMPLIFIED_ONLY = /[职员务业电备运输农无个经营车门问间说语读认证顾张银铁铜钱长马鸟鱼见贝买卖东场华发权龙岁层开关闭击终结给继续销]/;
    const hits: string[] = [];
    for (const [key, value] of Object.entries(jaJP)) {
      const m = value.match(SIMPLIFIED_ONLY);
      if (m) hits.push(`ja-JP:${key} = ${value}（${m[0]}）`);
    }
    expect(hits, `日本語の画面に簡体字が混ざっている:\n${hits.join('\n')}`).toEqual([]);
  });

  it('その逆向きの検出器も実際に赤くなる（変異で確かめる）', () => {
    const SIMPLIFIED_ONLY = /[职员务业电备运输农无个经营车门问间说语读认证顾张银铁铜钱长马鸟鱼见贝买卖东场华发权龙岁层开关闭击终结给继续销]/;
    // 2026-09-18 に実在した値（添字を 1 つずらして書き込んでしまった中文）
    expect(SIMPLIFIED_ONLY.test('公司职员')).toBe(true);
    expect(SIMPLIFIED_ONLY.test('公务员')).toBe(true);
    expect(SIMPLIFIED_ONLY.test('电气工程')).toBe(true);
    expect(SIMPLIFIED_ONLY.test('运输业')).toBe(true);
    // 直した後の日本語は通す（過剰検出で作業を止めない）
    expect(SIMPLIFIED_ONLY.test('会社員')).toBe(false);
    expect(SIMPLIFIED_ONLY.test('公務員')).toBe(false);
    expect(SIMPLIFIED_ONLY.test('電気工事')).toBe(false);
    expect(SIMPLIFIED_ONLY.test('運送業')).toBe(false);
    /* 🔴 <b>過剰検出でこちらが赤くなるほうが厄介</b>。最初の表には 届・双・尽 を入れて
       しまい、`Excel から届いていない` のような<b>正しい日本語 9 件</b>で赤くなった。
       日中で字形が同じ漢字は<b>足してはいけない</b>。 */
    expect(SIMPLIFIED_ONLY.test('学生')).toBe(false);
    expect(SIMPLIFIED_ONLY.test('設備')).toBe(false);
    expect(SIMPLIFIED_ONLY.test('その他')).toBe(false);
    expect(SIMPLIFIED_ONLY.test('Excel から Web へ届いていない伝票があります')).toBe(false);
    expect(SIMPLIFIED_ONLY.test('双方')).toBe(false);
    expect(SIMPLIFIED_ONLY.test('尽きる')).toBe(false);
  });

  it('その検出器は実際に赤くなる（変異で確かめる — 落ちない守衛は飾り）', () => {
    const NOT_SIMPLIFIED = /[売買価伝働込廃顧確証帳結現販処実発関経営図単済増]/;
    // 2026-09-17 に実在した値。これを通すような検出器なら守っていない
    expect(NOT_SIMPLIFIED.test('收购（買取）')).toBe(true);
    expect(NOT_SIMPLIFIED.test('非现金支出（月結・振込）')).toBe(true);
    expect(NOT_SIMPLIFIED.test('把交易区分更正为「売り」')).toBe(true);
    // 正しく直した後の値は通す（過剰検出で作業を止めない）
    expect(NOT_SIMPLIFIED.test('收购')).toBe(false);
    expect(NOT_SIMPLIFIED.test('非现金支出（月结・转账）')).toBe(false);
    expect(NOT_SIMPLIFIED.test('把交易区分更正为「销售」')).toBe(false);
    // English 側も同じ一本で見ている（2026-09-17 に実在した値）
    expect(NOT_SIMPLIFIED.test('Purchase (買取)')).toBe(true);
    expect(NOT_SIMPLIFIED.test('Monthly (月結)')).toBe(true);
    expect(NOT_SIMPLIFIED.test('Purchase')).toBe(false);
    expect(NOT_SIMPLIFIED.test('Monthly')).toBe(false);
  });

  /**
   * 🔴 <b>中点「・」(U+30FB)</b>。上の二本は<b>漢字しか見ていない</b>ので、
   * 記号で混ざる形は素通りする。大王の裁定 2026-09-17「一屏只用一种语言，中英日绝对不混」は
   * 字だけの話ではない —— 2026-09-20 に数えたら zh-CN の値 <b>102 件</b>が
   * 「非现金支出（月结・银行转账）」「已核验・无有效登记」のように日本語の中点のままだった。
   * 前の便（2026-09-17 の漢字掃除）で「月結」→「月结」とは直したのに、
   * <b>区切り記号だけが日本語のまま残った</b>。
   *
   * <p>直した先（大王の裁定 2026-09-20・4 分類）:
   * 並列列挙は<b>頓号「、」</b>／行頭の箇条書きは<b>「· 」</b>／
   * 数値・項目の区切りは<b>「 · 」</b>（前後に半角空き）／
   * 同格の言い換えは<b>「 — 」</b>。いずれも U+30FB ではない。</p>
   *
   * <p>⚠️ <b>ja-JP は対象外</b>（311 箇所の「・」は正しい日本語）。
   * en-US も同じ一本で見る —— 英語の画面に U+30FB が出てよい理由は無い。
   * 英語の中点は<b>ラテン中点「·」(U+00B7)</b> で、これは弾かない。</p>
   */
  const NAKAGURO = /\u30fb/;
  /** 検出器の本体。本番の表にも、変異させた表にも<b>同じこの関数</b>を通す。 */
  const findNakaguro = (tables: Record<string, Record<string, string>>): string[] => {
    const hits: string[] = [];
    for (const [name, table] of Object.entries(tables)) {
      for (const [key, value] of Object.entries(table)) {
        if (NAKAGURO.test(value)) hits.push(`${name}:${key} = ${value}`);
      }
    }
    return hits;
  };

  it('🔴 中文・English の値に日本語の中点 U+30FB が無い（大王の裁定 2026-09-20）', () => {
    const hits = findNakaguro({ 'zh-CN': zhCN, 'en-US': enUS });
    expect(hits, `日本語の中点が残っている:\n${hits.join('\n')}`).toEqual([]);
  });

  it('その検出器は実際に赤くなる（変異 — 本物の表に 1 件混ぜて同じ関数へ通す）', () => {
    // 母数の確認: そもそも表が空だと上の一本は自動的に緑になる
    expect(Object.keys(zhCN).length).toBeGreaterThan(50);
    // 2026-09-20 まで実在した値を 1 件だけ戻す
    const mutated = { ...zhCN, 'ledger.kpi.nonCashOut': '非现金支出（月结・银行转账）' };
    const hits = findNakaguro({ 'zh-CN': mutated });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toContain('ledger.kpi.nonCashOut');
    // en-US 側も同じ一本が見ている
    expect(findNakaguro({ 'en-US': { ...enUS, x: 'Monthly・transfer' } })).toHaveLength(1);
    // ラテン中点「·」(U+00B7) と全角読点「、」は通す（直した後の値で赤くならないこと）
    expect(NAKAGURO.test('非现金支出（月结、银行转账）')).toBe(false);
    expect(NAKAGURO.test('平均 ¥12,345 · 8 笔/天')).toBe(false);
    expect(NAKAGURO.test('收购 — 我们付钱')).toBe(false);
    expect(NAKAGURO.test('Avg. ¥12,345 · 8 entries/day')).toBe(false);
    // ja-JP は対象外 —— 正しい日本語まで赤くしない
    expect(findNakaguro({ 'zh-CN': zhCN, 'en-US': enUS })).toEqual([]);
    expect(NAKAGURO.test(jaJP['ledger.kpi.nonCashOut'])).toBe(true);
  });

});

/* ============ ② 消毒とフォールバック ============ */
describe('resolveLocale の消毒', () => {
  it('正しい言語コードはそのまま通る', () => {
    for (const l of LOCALES) expect(resolveLocale(l)).toBe(l);
  });

  it('未知・壊れた値はすべて既定（中文）へ倒れる', () => {
    for (const bad of [undefined, null, '', 'ja', 'en_US', 'zh', 0, {}, [], true, 'ZH-CN']) {
      expect(resolveLocale(bad)).toBe(DEFAULT_LOCALE);
    }
  });

  it('既定は中文（大王の指示 2026-09-01）', () => {
    expect(DEFAULT_LOCALE).toBe('zh-CN');
  });
});

describe('translate のフォールバック', () => {
  it('画面にキー名や undefined が出ない', () => {
    for (const locale of LOCALES) {
      for (const key of Object.keys(jaJP) as TranslationKey[]) {
        const out = translate(locale, key);
        expect(out).toBeTypeOf('string');
        // 空文字列は「意図した空」だけ許す。キー名がそのまま出るのは禁止
        if (out !== '') expect(out).not.toBe(key);
      }
    }
  });

  it('意図した空文字列はフォールバックしない（英語の助数詞が日本語に化けない）', () => {
    // en の 'ledger.kpi.countUnit' は空。`table[key] || fallback` と書くとここが「件」になる
    expect(MESSAGES['en-US']?.['ledger.kpi.countUnit']).toBe('');
    expect(translate('en-US', 'ledger.kpi.countUnit')).toBe('');
    expect(translate('ja-JP', 'ledger.kpi.countUnit')).toBe('件');
  });

  it('差し込みが埋まる', () => {
    expect(translate('ja-JP', 'ledger.chart.weekdayWithDays', { day: '月曜日', count: 3 }))
      .toBe('月曜日（3日ぶん）');
    expect(translate('zh-CN', 'ledger.chart.weekdayWithDays', { day: '周一', count: 3 }))
      .toBe('周一（共 3 天）');
    expect(translate('en-US', 'ledger.chart.weekdayWithDays', { day: 'Monday', count: 3 }))
      .toBe('Monday (3 days)');
  });

  it('渡し忘れた差し込みは undefined ではなくプレースホルダのまま残る', () => {
    expect(translate('ja-JP', 'ledger.chart.weekdayWithDays', { day: '月曜日' }))
      .toBe('月曜日（{count}日ぶん）');
  });
});

/* ============ ⑥ 中文に日本語の字形・「传票」を残さない ============ */
/**
 * 🔴 上の NOT_SIMPLIFIED は<b>実際に出た字の積み上げ</b>なので、表に無い字は素通りする。
 * 2026-11-13 の監査で zh-CN の <b>43 キー</b>が「繰越」「円」「要補完」「{name}様」「一時中断」
 * 「等待記入」のまま残っていた（どれも表に無い字）。
 *
 * <p>判定は表ではなく<b>簡体字の字集合 GB2312（6,763 字）の外</b>で見る —— 日本の新字体
 * （円・様・繰・補・収・県）も繁体字も、GB2312 に無いので一本で弾ける。
 * 字集合は Node の TextDecoder('gbk') で GB2312 の漢字区（0xB0A1〜0xF7FE）を復号して作る。</p>
 *
 * <p>「传票」は日本語の「伝票」を字だけ簡体にした語で中文の画面語ではない ——
 * 大王 2026-10-25 令で中文の「伝票」は「订单」。字形は簡体なので上の一本では捕まらず、語で見る。</p>
 */
describe('中文に日本語の字形・語（传票・受付・担当）が無い（2026-11-13 監査）', () => {
  const GB2312_HANZI: ReadonlySet<string> = (() => {
    const dec = new TextDecoder('gbk');
    const set = new Set<string>();
    for (let hi = 0xb0; hi <= 0xf7; hi++) {
      for (let lo = 0xa1; lo <= 0xfe; lo++) {
        const ch = dec.decode(Uint8Array.from([hi, lo]));
        if (/^[一-鿿]$/.test(ch)) set.add(ch);
      }
    }
    return set;
  })();

  /**
   * わざと日本語の字形のまま残すキーと、その字。<b>キーと字の両方</b>が一致したときだけ通す。
   * 足すときは理由を書くこと（中文の画面に日本語を出す理由が要る）。
   */
  const KEEP_JAPANESE_GLYPH: Readonly<Record<string, string>> = {
    // 言語の名前はその言語で書く（en も「日本語」）
    'language.ja-JP': '語',
    // 日本の住所の入力例（打つのは日本語の地名）
    'counterTablet.address.placeholder': '県',
    'slipRecovery.regionPlaceholder': '習',
    // CSV の列に書く原値そのもの（en も「公開／非公開」）
    'priceTemplate.publicInvalid': '開',
    // 現金の袋に書いてある字（店員は袋の字を見て探す）
    'offSlip.remind.cash': '別収',
    'offSlip.remind.nonCash': '別収',
  };

  /** 検出器の本体。本番の表にも、変異させた表にも<b>同じこの関数</b>を通す。 */
  const findJapaneseGlyph = (table: Record<string, string>): string[] => {
    const hits: string[] = [];
    for (const [key, value] of Object.entries(table)) {
      const keep = KEEP_JAPANESE_GLYPH[key] ?? '';
      const bad = [...value].filter(
        (c) => /[一-鿿]/.test(c) && !GB2312_HANZI.has(c) && !keep.includes(c),
      );
      if (bad.length) hits.push(`zh-CN:${key} = ${value}（${[...new Set(bad)].join('')}）`);
    }
    return hits;
  };
  /**
   * 字形は簡体でも中文の画面語ではない日本語の語と、中文での言い方。
   * 传票→订单（大王 2026-10-25 令）・受付→接待／担当→负责人（裁定 277・大王 2026-11-13 卡答）。
   */
  const JAPANESE_WORDS: Readonly<Record<string, string>> = { 传票: '订单', 受付: '接待', 担当: '负责人' };
  const findJapaneseWord = (table: Record<string, string>): string[] =>
    Object.entries(table).flatMap(([k, v]) =>
      Object.keys(JAPANESE_WORDS).filter((w) => v.includes(w)).map((w) => `zh-CN:${k} = ${v}（${w}→${JAPANESE_WORDS[w]}）`));

  it('字集合の母数が GB2312 の漢字数（6,763）と一致する（復号器が空振りしていない）', () => {
    expect(GB2312_HANZI.size).toBe(6763);
    expect(GB2312_HANZI.has('啊')).toBe(true);
    expect(GB2312_HANZI.has('订')).toBe(true);
  });

  it('🔴 zh-CN の値に GB2312 外の漢字（日本の新字体・繁体字）が無い', () => {
    const hits = findJapaneseGlyph(zhCN);
    expect(hits, `中文に日本語・繁体の字形が残っている:\n${hits.join('\n')}`).toEqual([]);
  });

  it('🔴 zh-CN の値に「传票」「受付」「担当」が無い（订单・接待・负责人へ・大王 10-25 令／裁定 277）', () => {
    const hits = findJapaneseWord(zhCN);
    expect(hits, `中文に日本語の語が残っている:\n${hits.join('\n')}`).toEqual([]);
  });

  it('その検出器は実際に赤くなる（変異 — 本物の表に 1 件混ぜて同じ関数へ通す）', () => {
    expect(Object.keys(zhCN).length).toBeGreaterThan(50);
    // 2026-11-13 まで実在した値を 1 件ずつ戻す
    const mutated = {
      ...zhCN,
      'taxReport.expenseOpening.row.carry': '{year}年{month}月分的繰越',
      'cashDialog.denomAmount.1000': '1,000円',
      'counterSlot.pc.normal': '{name}様 中奖：从柜子拿 1 瓶',
    };
    const hits = findJapaneseGlyph(mutated);
    expect(hits).toHaveLength(3);
    expect(hits.join('\n')).toContain('（繰）');
    expect(hits.join('\n')).toContain('（円）');
    expect(hits.join('\n')).toContain('（様）');
    expect(findJapaneseWord({ ...zhCN, x: '这期间我们会准备好传票和现金。' })).toHaveLength(1);
    expect(findJapaneseWord({ ...zhCN, x: '今日受付', y: '当前担当者 {name}' })).toHaveLength(2);
    // 残す字は<b>そのキーでだけ</b>通す（他のキーに「県」が出たら赤）
    expect(findJapaneseGlyph({ 'counterTablet.address.placeholder': '神奈川県横浜市…' })).toEqual([]);
    expect(findJapaneseGlyph({ 'some.other': '神奈川県' })).toHaveLength(1);
    // 直した後の値は通す（過剰検出で作業を止めない）
    expect(findJapaneseGlyph({ a: '{year}年{month}月的结转', b: '1,000日元', c: '{name} 中奖' })).toEqual([]);
    expect(findJapaneseWord({ a: '这期间我们会准备好订单和现金。', b: '今日接待', c: '当前负责人 {name}' })).toEqual([]);
  });
});

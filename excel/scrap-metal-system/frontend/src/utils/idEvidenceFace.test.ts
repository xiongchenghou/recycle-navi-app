import { describe, expect, it } from 'vitest';
import { translate, type TranslateParams, type TranslationKey } from '../i18n';
import type { SlipIdThumb } from '../types';
import {
  ID_EVIDENCE_STATES,
  idEvidenceDate,
  idEvidenceFace,
  idEvidenceKind,
  idZoomBackPlan,
  idZoomBackSource,
  idZoomDescription,
  idZoomFrontSource,
  idZoomStateLabel,
  MY_NUMBER_DOC_TYPE,
  wantsIdThumb,
  type IdEvidenceSource,
} from './idEvidenceFace';

/**
 * 取引履歴の「証件」列 —— 8 態の見せ方（規格 §2.6.3）。
 * 文字は本物の日本語の表（ja-JP）を通して見る（キーの取り違えも拾うため）。
 */
const ja = (key: TranslationKey, params?: TranslateParams) => translate('ja-JP', key, params);
const zh = (key: TranslationKey, params?: TranslateParams) => translate('zh-CN', key, params);

const face = (src: IdEvidenceSource) => idEvidenceFace(src, ja);

describe('🔴 材料が無い行は何も描かない（「なし」と描かない・brief §6）', () => {
  it('idEvidence が無い・null・空・知らない値 → null', () => {
    expect(face({})).toBeNull();
    expect(face({ idEvidence: null })).toBeNull();
    expect(face({ idEvidence: '' as never })).toBeNull();
    expect(face({ idEvidence: 'SOMETHING_NEW' as never })).toBeNull();
    // 陽性対照: 同じ関数が NONE なら「なし」を返す（＝上の null は「描かない」の意味で返っている）
    expect(face({ idEvidence: 'NONE' })?.boxText).toBe('なし');
  });

  it('8 態はどれも面を返す（母数）', () => {
    expect(ID_EVIDENCE_STATES).toHaveLength(8);
    for (const kind of ID_EVIDENCE_STATES) {
      const f = face({ idEvidence: kind });
      expect(f, kind).not.toBeNull();
      expect(f!.kind).toBe(kind);
      expect(f!.title.length, kind).toBeGreaterThan(0);
      expect(f!.chip.length, kind).toBeGreaterThan(0);
    }
  });
});

describe('THIS_SLIP — この取引で読んだ証明書', () => {
  it('小図・拡大できる・角標なし・title に読んだ日', () => {
    const f = face({ idEvidence: 'THIS_SLIP', idEvidenceAt: '2026-10-10T09:12:00' })!;
    expect(f.showsThumb).toBe(true);
    expect(f.zoomable).toBe(true);
    expect(f.faded).toBe(false);
    expect(f.cornerTag).toBeNull();
    expect(f.boxText).toBeNull();
    expect(f.title).toBe('この取引で読んだ証明書（2026/10/10）・クリックで拡大');
    expect(f.chip).toBe('この取引で確認');
    expect(f.expired).toBe(false);
  });

  it('日付が無ければ日付を書かない（「（）」を残さない）', () => {
    expect(face({ idEvidence: 'THIS_SLIP' })!.title).toBe('この取引で読んだ証明書・クリックで拡大');
  });

  it('🔴 期限切れ: 赤点＋読み上げ文字＋title 末尾＋小札の末尾（色だけで伝えない）', () => {
    const f = face({ idEvidence: 'THIS_SLIP', idEvidenceAt: '2026-10-10T09:12:00', idExpired: true })!;
    expect(f.expired).toBe(true);
    expect(f.expiredText).toBe('期限切れ');
    expect(f.title).toBe('この取引で読んだ証明書（2026/10/10）・クリックで拡大・期限切れの証明書');
    expect(f.chip).toBe('この取引で確認（期限切れ）');
  });
});

describe('🔴 REUSED — 既往（本日提示と書かない・09-29 裁定）', () => {
  it('小図＋橙の角標「既往」・title は「読んでいません」・小札も「既往」', () => {
    const f = face({ idEvidence: 'REUSED', idEvidenceAt: '2026-09-29T14:00:00' })!;
    expect(f.showsThumb).toBe(true);
    expect(f.zoomable).toBe(true);
    expect(f.cornerTag).toBe('既往');
    expect(f.cornerTone).toBe('reused');
    expect(f.title).toBe('この取引では読んでいません。2026/09/29 に読んだ写しを使いました（本日提示なし）・クリックで拡大');
    expect(f.chip).toBe('既往');
    // 「この取引で読んだ」「この取引で確認」とは名乗らない
    expect(f.title).not.toContain('この取引で読んだ');
    expect(f.chip).not.toContain('この取引で確認');
  });

  it('期限切れも同じく付く', () => {
    const f = face({ idEvidence: 'REUSED', idEvidenceAt: '2026-09-29T14:00:00', idExpired: true })!;
    expect(f.expired).toBe(true);
    expect(f.title.endsWith('・期限切れの証明書')).toBe(true);
    expect(f.chip).toBe('既往（期限切れ）');
  });
});

describe('ON_FILE — 控えだけ', () => {
  it('淡い小図＋灰の角標「控え」', () => {
    const f = face({ idEvidence: 'ON_FILE', idEvidenceAt: '2026-08-01T10:00:00' })!;
    expect(f.showsThumb).toBe(true);
    expect(f.faded).toBe(true);
    expect(f.cornerTag).toBe('控え');
    expect(f.cornerTone).toBe('onFile');
    expect(f.afterTag).toBeNull();
    expect(f.title).toBe('この取引では読んでいません。顧客の控え（現在）を表示しています・クリックで拡大');
    expect(f.chip).toBe('控え');
  });

  it('🔴 控えの初回登録が取引より後 →「取引後」（title・小札にも）', () => {
    const f = face({ idEvidence: 'ON_FILE', idOnFileAfterTxn: true })!;
    expect(f.afterTag).toBe('取引後');
    expect(f.title).toBe('この取引では読んでいません。顧客の控え（現在）を表示しています（この客の証明書はこの取引の後に初めて登録）・クリックで拡大');
    expect(f.chip).toBe('控え（取引後）');
  });

  it('期限切れの印は控えには付けない（受付の証明書の期限だけを見る）', () => {
    expect(face({ idEvidence: 'ON_FILE', idExpired: true })!.expired).toBe(false);
  });
});

describe('NONE — なし（赤）', () => {
  it('小図なし・拡大なし・赤の「なし」', () => {
    const f = face({ idEvidence: 'NONE' })!;
    expect(f.showsThumb).toBe(false);
    expect(f.zoomable).toBe(false);
    expect(f.boxText).toBe('なし');
    expect(f.boxTone).toBe('none');
    expect(f.subText).toBeNull();
    expect(f.title).toBe('証明書の記録がありません');
    expect(f.chip).toBe('なし');
  });

  it.each([
    ['DECLARATION_AND_SIGNATURE', '申告・署名', 'なし（申告・署名）'],
    ['SIGNATURE_ONLY', '署名のみ', 'なし（署名のみ）'],
  ])('確認の方法 %s → 小字「%s」・小札「%s」', (method, sub, chip) => {
    const f = face({ idEvidence: 'NONE', idCheckMethod: method })!;
    expect(f.subText).toBe(sub);
    expect(f.chip).toBe(chip);
    expect(f.boxText).toBe('なし');
  });

  it('その他の方法・null は小字なし', () => {
    for (const m of ['ID_PRESENTED', 'PC_VISIT_VERIFIED', 'REUSED_FRONT_SIGNATURE_ONLY', null]) {
      expect(face({ idEvidence: 'NONE', idCheckMethod: m })!.subText, String(m)).toBeNull();
    }
  });

  it('裏面だけ在る客は title に「裏面のみ登録」', () => {
    expect(face({ idEvidence: 'NONE', idBackOnly: true })!.title).toBe('証明書の記録がありません（裏面のみ登録）');
  });

  it('期限切れは NONE には付かない', () => {
    expect(face({ idEvidence: 'NONE', idExpired: true })!.expired).toBe(false);
  });
});

describe('対象外・不明（灰・拡大なし）', () => {
  it.each([
    ['CORP_QUICK', '法人', 'muted', '法人の快速受付（会社名で署名）', '法人'],
    ['SALE', '—', 'sale', '販売伝票（本人確認の対象外）', '—'],
    ['EXCEL', 'Excel', 'muted', 'Excel（VBA）から同期した伝票', 'Excel'],
    ['UNKNOWN', '?', 'muted', '台帳の記録がまだありません（不明）', '不明'],
  ] as const)('%s → 箱「%s」', (kind, box, tone, title, chip) => {
    const f = face({ idEvidence: kind })!;
    expect(f.showsThumb).toBe(false);
    expect(f.zoomable).toBe(false);
    expect(f.boxText).toBe(box);
    expect(f.boxTone).toBe(tone);
    expect(f.title).toBe(title);
    expect(f.chip).toBe(chip);
  });
});

describe('小図を取りに行くのは 3 態だけ', () => {
  it('THIS_SLIP / REUSED / ON_FILE だけ true', () => {
    const want = ID_EVIDENCE_STATES.filter((k) => wantsIdThumb({ idEvidence: k }));
    expect(want).toEqual(['THIS_SLIP', 'REUSED', 'ON_FILE']);
    expect(wantsIdThumb({})).toBe(false);
    expect(wantsIdThumb({ idEvidence: 'X' as never })).toBe(false);
  });

  it('idEvidenceKind は 8 態以外を null に倒す', () => {
    expect(idEvidenceKind('REUSED')).toBe('REUSED');
    expect(idEvidenceKind('reused')).toBeNull();
    expect(idEvidenceKind(undefined)).toBeNull();
  });
});

describe('日付の読み（JST の壁時計をそのまま）', () => {
  it('時区の無い LocalDateTime は日付の部分をそのまま', () => {
    expect(idEvidenceDate('2026-10-10T23:59:00')).toBe('2026/10/10');
    expect(idEvidenceDate('2026-10-10T00:01:00.123456')).toBe('2026/10/10');
    expect(idEvidenceDate('2026-10-10')).toBe('2026/10/10');
  });
  it('時区付きは Asia/Tokyo の日付へ（UTC 15:30 = JST 翌日 00:30）', () => {
    expect(idEvidenceDate('2026-10-09T15:30:00Z')).toBe('2026/10/10');
    expect(idEvidenceDate('2026-10-10T08:00:00+09:00')).toBe('2026/10/10');
  });
  it('読めない値は null', () => {
    expect(idEvidenceDate(null)).toBeNull();
    expect(idEvidenceDate('')).toBeNull();
    expect(idEvidenceDate('昨日')).toBeNull();
  });
});

describe('拡大', () => {
  it('見出しの札は 3 態だけ（蓝・橙・灰）', () => {
    expect(idZoomStateLabel('THIS_SLIP', ja)).toEqual({ text: 'この取引で読んだ証明書', tone: 'blue' });
    expect(idZoomStateLabel('REUSED', ja)).toEqual({ text: '既往の写し', tone: 'orange' });
    expect(idZoomStateLabel('ON_FILE', ja)).toEqual({ text: '控え（現在）', tone: 'gray' });
    expect(idZoomStateLabel('NONE', ja)).toBeNull();
  });

  it('説明文は草稿の文（REUSED は「老客の再利用・本日提示なし」）', () => {
    expect(idZoomDescription({ idEvidence: 'REUSED', idEvidenceAt: '2026-09-29T10:00:00' }, ja))
      .toBe('この取引では証明書を読んでいません。2026/09/29 に読んだ写しを使いました（老客の再利用・本日提示なし）。');
    expect(idZoomDescription({ idEvidence: 'THIS_SLIP', idEvidenceAt: '2026-10-10T10:00:00' }, ja))
      .toBe('この取引で 2026/10/10 に読んだ証明書です。');
    expect(idZoomDescription({ idEvidence: 'ON_FILE', idEvidenceAt: '2026-08-01T10:00:00' }, ja))
      .toBe('この取引では証明書を読んでいません。顧客の控え（現在のもの）を表示しています。この客の証明書の初回登録は 2026/08/01 です。');
    expect(idZoomDescription({ idEvidence: 'ON_FILE' }, ja))
      .toBe('この取引では証明書を読んでいません。顧客の控え（現在のもの）を表示しています。');
    expect(idZoomDescription({ idEvidence: 'NONE' }, ja)).toBeNull();
  });

  it('表の取り先: 小図の応答（後端が決めた出どころ）だけを使う', () => {
    const intake: SlipIdThumb = { slipId: 1, source: 'INTAKE', intakeId: 55 };
    const doc: SlipIdThumb = { slipId: 1, source: 'DOCUMENT', customerId: 7, contactId: 3 };
    const personal: SlipIdThumb = { slipId: 1, source: 'DOCUMENT', customerId: 7 };
    expect(idZoomFrontSource(intake)).toEqual({ kind: 'intake', intakeId: 55 });
    expect(idZoomFrontSource(doc)).toEqual({ kind: 'document', customerId: 7, side: 'FRONT', contactId: 3 });
    expect(idZoomFrontSource(personal)).toEqual({ kind: 'document', customerId: 7, side: 'FRONT' });
  });

  it('🔴 小図の応答が無ければ表は取りに行かない（一覧の材料から推さない —— 裏・テストの写しを「表」に出さない）', () => {
    // 後端が「出せる表が無い」と言った（null）・まだ分からない（undefined）のどちらも取り先なし。
    // 推すと受付の口は表裏を見ずに出すので、裏の預かりが「表」として出る
    expect(idZoomFrontSource(null)).toBeNull();
    expect(idZoomFrontSource(undefined)).toBeNull();
    // 応答が在っても id の欠けた物は取り先にしない
    expect(idZoomFrontSource({ slipId: 1, source: 'INTAKE' })).toBeNull();
    expect(idZoomFrontSource({ slipId: 1, source: 'DOCUMENT' })).toBeNull();
  });

  it('🔴 裏は idBackViewable=true のときだけ取りに行く（番号法・マイナンバーカード）', () => {
    expect(idZoomBackPlan({ idBackViewable: true }, '運転免許証')).toBe('fetch');
    expect(idZoomBackPlan({ idBackViewable: false }, MY_NUMBER_DOC_TYPE)).toBe('myNumber');
    expect(idZoomBackPlan({}, MY_NUMBER_DOC_TYPE)).toBe('myNumber');
    expect(idZoomBackPlan({}, '運転免許証')).toBe('elsewhere');
    expect(idZoomBackPlan({}, undefined)).toBe('elsewhere');
    expect(idZoomBackSource({ idBackViewable: false, customerId: 7 })).toBeNull();
    expect(idZoomBackSource({ customerId: 7 })).toBeNull();
    expect(idZoomBackSource({ idBackViewable: true })).toBeNull();
    // 🔴 裏は顧客本人の枠だけ（後端が判定したのはその枠の裏）。担当者を指定しない
    expect(idZoomBackSource({ idBackViewable: true, customerId: 7 }))
      .toEqual({ kind: 'document', customerId: 7, side: 'BACK' });
  });
});

describe('三言語（中文の画面に日本語を混ぜない）', () => {
  it('中文でも 8 態とも文字が出て、仮名が無い', () => {
    for (const kind of ID_EVIDENCE_STATES) {
      const f = idEvidenceFace({ idEvidence: kind, idEvidenceAt: '2026-10-10T09:00:00', idExpired: true, idOnFileAfterTxn: true, idCheckMethod: 'DECLARATION_AND_SIGNATURE' }, zh)!;
      expect(/[ぁ-んァ-ヶ]/.test(f.title + f.chip + (f.boxText ?? '') + (f.subText ?? '') + (f.cornerTag ?? '')), kind).toBe(false);
    }
  });
});

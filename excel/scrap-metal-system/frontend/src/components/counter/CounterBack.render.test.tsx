// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContactFace, ProfileFace } from './CounterFaces';
import tabletSource from '../../pages/CounterTabletPage.tsx?raw';

/**
 * 「戻る」は 1 層だけ（大王 2026-09-26 18:2x）。鍵盤・面板が開いているときの「戻る」は、それを閉じるだけで頁を戻らない。
 * 行き先の判断は utils/counterBack.ts —— ここは画面が本当にそう動くかを見る。
 */
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (k: string) => k, lang: 'ja-JP', setLang: () => {} }),
}));
vi.mock('../../hooks/useMeasuredBox', () => ({
  useMeasuredBox: () => [() => {}, { width: 880, height: 400 }],
}));

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });
afterEach(cleanup);

function profile(onBack: () => void, mode: 'INDIVIDUAL' | 'COMPANY' = 'INDIVIDUAL') {
  return render(
    <ProfileFace
      registrationKind={mode === 'COMPANY' ? 'CORPORATE' : 'INDIVIDUAL'}
      name="架空 太郎"
      address="架空県架空市1-2-3"
      phone="09000000000"
      plate={{ region: '', plateClass: '', kana: '', plateNo: '8888' }}
      fromIdDoc={false}
      onChangeName={() => {}}
      onChangeAddress={() => {}}
      onChangePhone={() => {}}
      onConfirm={() => {}}
      onBack={onBack}
    />
  );
}

describe('ご確認の頁（個人・法人の会社頁）', () => {

  it('🔴 電話の鍵盤を開いて「戻る」→ 鍵盤だけ閉じる（法人の会社頁も同じ部品）', () => {
    const onBack = vi.fn();
    profile(onBack, 'COMPANY');
    fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
    expect(screen.getByTestId('counter-phone-pad')).toBeTruthy();

    fireEvent.click(screen.getByTestId('counter-phone-back'));

    expect(screen.queryByTestId('counter-phone-pad')).toBeNull();
    expect(onBack).not.toHaveBeenCalled();
  });

  it('🔴 v3.2: 何も開いていなければ「前へもどる」は出さない（読み取り頁へ戻ると打ち直しが消えた・草稿 痛点 #1）', () => {
    const onBack = vi.fn();
    profile(onBack);
    expect(screen.queryByTestId('counter-profile-back')).toBeNull();
    expect(onBack).not.toHaveBeenCalled();
  });
});

describe('法人の担当者の頁', () => {
  it('🔴 電話の鍵盤を開いて「戻る」→ 鍵盤だけ閉じる', () => {
    const onBack = vi.fn();
    render(
      <ContactFace
        name="架空 来店"
        furigana="カクウ ライテン"
        birthDate=""
        phone="09000000000"
        onChangeName={() => {}}
        onChangeFurigana={() => {}}
        onChangeBirthDate={() => {}}
        onChangePhone={() => {}}
        onConfirm={() => {}}
        onBack={onBack}
      />
    );
    fireEvent.click(screen.getByTestId('counter-row-contactPhone-edit'));
    expect(screen.getByTestId('counter-phone-pad')).toBeTruthy();

    fireEvent.click(screen.getByTestId('counter-phone-back'));

    expect(screen.queryByTestId('counter-phone-pad')).toBeNull();
    expect(onBack).not.toHaveBeenCalled();
  });
});

describe('接線: 署名の頁の「戻る」は counterBackDestination で行き先を決める（最後の資料頁へ）', () => {
  it('iPad の頁が counterBackDestination を使う', () => {
    expect(tabletSource).toContain('counterBackDestination(');
  });
});

/** 2026-09-29: 鍵盤は縦横とも全画面。離席覆いより下へ置く。精修 v2 ③（11-03）: 頂部帯の下から（帯は消さない・高さは --counter-header-h） */
describe('電話の鍵盤は全画面へ開く（ナンバーの面板は 2026-10-18 に廃止）', () => {
  it('🔴 電話の鍵盤', () => {
    profile(() => {});
    fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
    expect(screen.getByTestId('counter-phone-pad').className.split(/\s+/)).toEqual(expect.arrayContaining(['fixed','inset-x-0','bottom-0','top-[var(--counter-header-h,0px)]','z-10']));
  });

  it('縦置きにも同じ全画面指定を使う', () => {
    profile(() => {});
    fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
    expect(screen.getByTestId('counter-phone-pad').className.split(/\s+/)).toEqual(expect.arrayContaining(['fixed','inset-x-0','bottom-0','top-[var(--counter-header-h,0px)]','z-10']));
  });
});

/** 鍵盤の裏の確認頁は非表示・続行不可。値は閉じたあとに戻る。 */
describe('鍵盤が開いている間は背後の資料を操作させない', () => {
  const covered = (id: string) => screen.getByTestId(id).closest('[hidden]') !== null;

  it('🔴 電話の鍵盤', () => {
    profile(() => {});
    expect(covered('counter-profile-list')).toBe(false);
    fireEvent.click(screen.getByTestId('counter-row-phone-edit'));
    expect(covered('counter-profile-list')).toBe(true);
    expect(screen.getByTestId('counter-profile-ok')).toHaveProperty('disabled', true);
  });

  it('🔴 担当者の頁の電話の鍵盤', () => {
    render(
      <ContactFace
        name="架空 来店" furigana="カクウ ライテン" birthDate="" phone="09000000000"
        onChangeName={() => {}} onChangeFurigana={() => {}} onChangeBirthDate={() => {}} onChangePhone={() => {}}
        onConfirm={() => {}} onBack={() => {}}
      />
    );
    expect(covered('counter-contact-list')).toBe(false);
    fireEvent.click(screen.getByTestId('counter-row-contactPhone-edit'));
    expect(covered('counter-contact-list')).toBe(true);
    expect(screen.getByTestId('counter-contact-ok')).toHaveProperty('disabled', true);
  });
});

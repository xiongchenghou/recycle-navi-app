// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { ScanFace } from './CounterFaces';

// 枠は寸法が取れてから描く（`{frame && …}`）。jsdom は 0 を返すので、枠の中の札を確かめるには寸法を与える
vi.mock('../../hooks/useMeasuredBox', () => ({
  useMeasuredBox: () => [() => {}, { width: 880, height: 400 }],
}));

/**
 * OCR 平板 v3.2 T3b ③（大王 10-10 草稿）: 読めない／時間切れの頁にだけ「証明書がない」。
 * 押しても PC へ知らせるだけ（道は操作員）。最初の「置いてください」では出さない —— まず読ませる。
 */
beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

function face(phase: 'IDLE' | 'RETRY' | 'WAITING_STAFF', extra: { onNoId?: () => void; noIdNotice?: 'SENDING' | 'SENT' | 'FAILED' } = {}) {
  render(<ScanFace phase={phase} camera="READY" testMode={false} onRead={vi.fn()} {...extra} />);
}

describe('🔴 カメラが使えない札（UNAVAILABLE）にも出口を出す', () => {
  it('読み取りも押せず置き直しの頁にも入らないので、ここで出さないと客の出口が無い', () => {
    render(<ScanFace phase="IDLE" camera="UNAVAILABLE" testMode={false} onRead={vi.fn()} onNoId={vi.fn()} />);
    expect(screen.getByTestId('counter-scan-no-id')).toBeTruthy();
    expect(screen.getByTestId('counter-scan-camera-card')).toBeTruthy();
  });
  it('🔴 裁定 111: 浮かせる。見出しの行の高さに効かせない（0×0 の席に absolute・56px）。置き直しの頁は従来どおり行に載る', () => {
    render(<ScanFace phase="IDLE" camera="UNAVAILABLE" testMode={false} onRead={vi.fn()} onNoId={vi.fn()} />);
    const seat = screen.getByTestId('counter-scan-no-id-float');
    expect(seat.className).toContain('h-0');
    expect(seat.className).toContain('w-0');
    expect(seat.firstElementChild?.className).toContain('absolute');
    expect(seat.contains(screen.getByTestId('counter-scan-no-id'))).toBe(true);
    cleanup();
    render(<ScanFace phase="RETRY" camera="UNAVAILABLE" testMode={false} onRead={vi.fn()} onNoId={vi.fn()} />);
    expect(screen.queryByTestId('counter-scan-no-id-float')).toBeNull();
    expect(screen.getByTestId('counter-scan-no-id')).toBeTruthy();
  });
  it.each(['OPENING', 'DENIED'] as const)('%s は手で直せる／待てば開くので出さない', (camera) => {
    render(<ScanFace phase="IDLE" camera={camera} testMode={false} onRead={vi.fn()} onNoId={vi.fn()} />);
    expect(screen.queryByTestId('counter-scan-no-id')).toBeNull();
  });
});

describe('③「証明書がない」', () => {
  it('最初の「置いてください」では出さない', () => {
    face('IDLE', { onNoId: vi.fn() });
    expect(screen.queryByTestId('counter-scan-no-id')).toBeNull();
  });

  it.each(['RETRY', 'WAITING_STAFF'] as const)('%s の頁では「もう一度読む」と並べて出し、押せば知らせる（灰色にしない）', (phase) => {
    const onNoId = vi.fn();
    face(phase, { onNoId });
    const button = screen.getByTestId('counter-scan-no-id') as HTMLButtonElement;
    expect(button.textContent).toContain('証明書がない');
    expect(button.disabled).toBe(false);
    expect(screen.getByTestId('counter-scan-read')).toBeTruthy();
    fireEvent.click(button);
    expect(onNoId).toHaveBeenCalledTimes(1);
  });

  it.each(['RETRY', 'WAITING_STAFF'] as const)('%s: 「読み取る」と離す —— 見出しの行の右端に置き、下の釦の列には入れない（大王 10-18 草稿）', (phase) => {
    face(phase, { onNoId: vi.fn() });
    const button = screen.getByTestId('counter-scan-no-id');
    const actions = screen.getByTestId('counter-actions');
    expect(actions.contains(button)).toBe(false);
    expect(actions.contains(screen.getByTestId('counter-scan-read'))).toBe(true);
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.parentElement?.contains(button)).toBe(true);
  });

  it('伝え終えたら「係員に連絡しました」。読み直す釦は残す', () => {
    face('RETRY', { onNoId: vi.fn(), noIdNotice: 'SENT' });
    const sent = screen.getByTestId('counter-scan-no-id-sent').textContent;
    expect(sent).toContain('係員に連絡しました');
    // 見つかったら読み直せる（草稿 v3.2）。🔴 言う釦の名前は<b>この画面の実際の釦の字</b>（A 審 P2: 別の名前だと客が探せない）
    expect(sent).toContain(`「${screen.getByTestId('counter-scan-read').textContent?.trim()}」`);
    expect(screen.getByTestId('counter-scan-read')).toBeTruthy();
  });

  /* 🔴 本番 10-17: 送れなかったとき何も出さなかった（catch で黙って return）。客も PC も気づかない */
  it('送っている間は「係員を呼んでいます…」を出し、釦を押せなくする（連打させない）', () => {
    const onNoId = vi.fn();
    face('RETRY', { onNoId, noIdNotice: 'SENDING' });
    expect(screen.getByTestId('counter-scan-no-id-status').textContent).toContain('係員を呼んでいます');
    // 草稿 v2: 呼んでいる間も「見つかったら読める」を言う
    expect(screen.getByTestId('counter-scan-no-id-status').textContent).toContain('証明書が見つかったら');
    const button = screen.getByTestId('counter-scan-no-id') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onNoId).not.toHaveBeenCalled();
    expect(screen.queryByTestId('counter-scan-no-id-sent')).toBeNull();
  });

  it('札は釦の上に浮く（流れの外・出ても「読み取る」を押し動かさない・111・A 意見 #1291 ④）', () => {
    face('RETRY', { onNoId: vi.fn(), noIdNotice: 'SENDING' });
    const classes = screen.getByTestId('counter-scan-no-id-status').className.split(/\s+/);
    expect(classes).toContain('absolute');
    expect(classes).toContain('bottom-full');
  });

  it('何度送っても届かなければ「係員に直接お声がけください」（黙らない）。もう一度押せる・読み直す釦も残す', () => {
    const onNoId = vi.fn();
    face('RETRY', { onNoId, noIdNotice: 'FAILED' });
    expect(screen.getByTestId('counter-scan-no-id-status').textContent).toContain('係員に直接お声がけください');
    expect(screen.getByTestId('counter-scan-no-id-status').textContent).toContain('呼び出しがうまく届きませんでした');
    expect(screen.getByTestId('counter-scan-no-id-status').textContent).toContain('証明書が見つかったら');
    expect(screen.queryByTestId('counter-scan-no-id-sent')).toBeNull();
    const button = screen.getByTestId('counter-scan-no-id') as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onNoId).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('counter-scan-read')).toBeTruthy();
  });

  it.each([
    ['zh-CN', '正在呼叫店员', '请直接告诉店员'],
    ['en-US', 'Calling the staff', 'Please speak to the staff directly'],
  ] as const)('%s でも同じ 2 つを言う（界面の言語に従う）', (locale, sending, failed) => {
    useLayoutStore.setState({ locale });
    face('RETRY', { onNoId: vi.fn(), noIdNotice: 'SENDING' });
    expect(screen.getByTestId('counter-scan-no-id-status').textContent).toContain(sending);
    cleanup();
    face('RETRY', { onNoId: vi.fn(), noIdNotice: 'FAILED' });
    expect(screen.getByTestId('counter-scan-no-id-status').textContent).toContain(failed);
  });
});

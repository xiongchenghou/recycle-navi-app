// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { ScanFace } from './CounterFaces';

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

describe('模擬スキャン釦（テスト用受付コードの受付だけ・大王 2026-10-16）', () => {
  it('onTestScan を渡されたときだけ釦が出て、押すと呼ばれる。カメラが無い机でも押せる', () => {
    const onClick = vi.fn();
    render(<ScanFace phase="IDLE" camera="UNAVAILABLE" testMode={false} onRead={vi.fn()} onTestScan={{ onClick, disabled: false }} />);
    const btn = screen.getByTestId('counter-test-scan') as HTMLButtonElement;
    expect(btn.textContent).toBe('テスト用：新しい客');
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
  it('disabled を渡されたら押せない（読み取り中）', () => {
    render(<ScanFace phase="READING" camera="READY" testMode={false} onRead={vi.fn()} onTestScan={{ onClick: vi.fn(), disabled: true }} />);
    expect((screen.getByTestId('counter-test-scan') as HTMLButtonElement).disabled).toBe(true);
  });
  it('渡さない営業の回には釦そのものが無い', () => {
    render(<ScanFace phase="IDLE" camera="READY" testMode={false} onRead={vi.fn()} />);
    expect(screen.queryByTestId('counter-test-scan')).toBeNull();
  });
});

describe('「テスト用：読めなかった」釦（総司令 2026-10-17 実測）', () => {
  it('onTestScanFail を渡されたときだけ模擬スキャンの隣に出て、押すと呼ばれる', () => {
    const onClick = vi.fn();
    render(<ScanFace phase="IDLE" camera="UNAVAILABLE" testMode={false} onRead={vi.fn()}
      onTestScan={{ onClick: vi.fn(), disabled: false }} onTestScanFail={{ onClick, disabled: false }} />);
    const btn = screen.getByTestId('counter-test-scan-fail') as HTMLButtonElement;
    expect(btn.textContent).toBe('テスト用：読めなかった');
    expect(btn.parentElement).toBe(screen.getByTestId('counter-test-scan').parentElement);
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
  it('disabled を渡されたら押せない（読み取り中）・渡さない営業の回には無い', () => {
    const { unmount } = render(<ScanFace phase="READING" camera="READY" testMode={false} onRead={vi.fn()} onTestScanFail={{ onClick: vi.fn(), disabled: true }} />);
    expect((screen.getByTestId('counter-test-scan-fail') as HTMLButtonElement).disabled).toBe(true);
    unmount();
    render(<ScanFace phase="IDLE" camera="READY" testMode={false} onRead={vi.fn()} />);
    expect(screen.queryByTestId('counter-test-scan-fail')).toBeNull();
  });
  it('置き直しの頁（RETRY）では「証明書がない」も出る —— 読めなかったを押した先で試せる', () => {
    render(<ScanFace phase="RETRY" camera="UNAVAILABLE" testMode={false} onRead={vi.fn()} onNoId={vi.fn()}
      onTestScanFail={{ onClick: vi.fn(), disabled: false }} />);
    expect(screen.getByTestId('counter-scan-no-id')).toBeTruthy();
  });
});

describe('「テスト用：前に来た客」釦（大王 2026-11-02「选情况再扫」）', () => {
  it('3 つの模擬の釦が同じ行に並び、前に来た客を押すとその口が呼ばれる', () => {
    const returning = vi.fn();
    render(<ScanFace phase="IDLE" camera="UNAVAILABLE" testMode={false} onRead={vi.fn()}
      onTestScan={{ onClick: vi.fn(), disabled: false }} onTestScanReturning={{ onClick: returning, disabled: false }}
      onTestScanFail={{ onClick: vi.fn(), disabled: false }} />);
    const btn = screen.getByTestId('counter-test-scan-returning') as HTMLButtonElement;
    expect(btn.textContent).toBe('テスト用：前に来た客');
    expect(btn.parentElement).toBe(screen.getByTestId('counter-test-scan').parentElement);
    expect(btn.parentElement).toBe(screen.getByTestId('counter-test-scan-fail').parentElement);
    fireEvent.click(btn);
    expect(returning).toHaveBeenCalledTimes(1);
  });
  it('渡さない営業の回には無い', () => {
    render(<ScanFace phase="IDLE" camera="READY" testMode={false} onRead={vi.fn()} />);
    expect(screen.queryByTestId('counter-test-scan-returning')).toBeNull();
  });
});

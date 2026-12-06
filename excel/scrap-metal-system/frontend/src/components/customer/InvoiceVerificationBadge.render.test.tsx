// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import InvoiceVerificationBadge from './InvoiceVerificationBadge';
import { useLayoutStore } from '../../stores/useLayoutStore';

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });

afterEach(cleanup);

describe('InvoiceVerificationBadge: 個人事業主は国税庁に無くても刷る（裁定 158〔仮番〕）', () => {
  it('法人・区分なしの VERIFIED_NOT_FOUND は「伝票には印刷しません」', () => {
    render(<InvoiceVerificationBadge status="VERIFIED_NOT_FOUND" customerKind="CORPORATE" />);
    expect(screen.getByText(/伝票には印刷しません/)).toBeTruthy();
    cleanup();
    render(<InvoiceVerificationBadge status="VERIFIED_NOT_FOUND" />);
    expect(screen.getByText(/伝票には印刷しません/)).toBeTruthy();
  });
  it('🔴 個人事業主の VERIFIED_NOT_FOUND は「申告どおり印刷します」', () => {
    render(<InvoiceVerificationBadge status="VERIFIED_NOT_FOUND" customerKind="SOLE_PROPRIETOR" />);
    expect(screen.getByText(/申告どおり印刷します/)).toBeTruthy();
    expect(screen.queryByText(/伝票には印刷しません/)).toBeNull();
  });
});

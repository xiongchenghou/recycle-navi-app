import { describe, expect, it } from 'vitest';
import type { StoreAgentRow } from '../api/storeAgents';
import { copySources, draftFromRow, isDraftDirty, moduleBadge, secretIsSet, secretState, terminalState, toModulesPayload } from './storeAgents';

const base: StoreAgentRow = {
  id: 't1',
  name: '事務所 PC',
  status: 'ACTIVE',
  online: true,
  modules: { PRINT_SCAN: { enabled: true, settings: { windowsPrinterName: 'EPSON' } }, SCALE: { enabled: false, settings: {} } },
  leasedModules: ['PRINT_SCAN'],
  secretsSet: { CAMERA: ['nvrPassword'] },
};

describe('店舗アプリの画面の判断', () => {
  it('札: 作廃は revoked、心跳なしは offline', () => {
    expect(terminalState(base)).toBe('online');
    expect(terminalState({ ...base, online: false })).toBe('offline');
    expect(terminalState({ ...base, status: 'REVOKED', online: true })).toBe('revoked');
  });

  it('モジュールの札: 租約を持つ時だけ running、入れてあって持たなければ standby、切ってあれば off', () => {
    expect(moduleBadge(base, 'PRINT_SCAN')).toBe('running');
    expect(moduleBadge(base, 'SCALE')).toBe('off');
    expect(moduleBadge(base, 'CAMERA')).toBe('off');
    expect(moduleBadge({ ...base, leasedModules: [] }, 'PRINT_SCAN')).toBe('standby');
    // 租約が残っていても、つながっていなければ動かしているとは言わない
    expect(moduleBadge({ ...base, online: false }, 'PRINT_SCAN')).toBe('standby');
  });

  it('送る形: 空の設定と知らない設定名は落とす・全モジュールが揃う', () => {
    const draft = draftFromRow(base);
    expect(Object.keys(draft)).toEqual(['PRINT_SCAN', 'YARD', 'CAMERA', 'SCALE']);
    draft.SCALE = { enabled: true, settings: { truckPort: ' auto ', smallPort: '', evil: 'x' } };
    const payload = toModulesPayload(draft);
    expect(payload.SCALE).toEqual({ enabled: true, settings: { truckPort: 'auto' } });
    expect(payload.PRINT_SCAN).toEqual({ enabled: true, settings: { windowsPrinterName: 'EPSON' } });
  });

  it('下書きの変化: 空白だけの違いは変化ではない', () => {
    const draft = draftFromRow(base);
    expect(isDraftDirty(base, draft)).toBe(false);
    draft.PRINT_SCAN = { enabled: true, settings: { windowsPrinterName: ' EPSON ' } };
    expect(isDraftDirty(base, draft)).toBe(false);
    draft.PRINT_SCAN = { enabled: false, settings: { windowsPrinterName: 'EPSON' } };
    expect(isDraftDirty(base, draft)).toBe(true);
  });

  it('写し元は自分以外・暗証番号は名前で有無だけ', () => {
    expect(copySources([base, { ...base, id: 't2' }], 't1').map(r => r.id)).toEqual(['t2']);
    expect(secretIsSet(base, 'CAMERA', 'nvrPassword')).toBe(true);
    expect(secretIsSet(base, 'CAMERA', 'ptzPassword')).toBe(false);
  });

  it('🔴 保存はあるが今の鍵で読めない暗証番号は「設定済み」と言わない（代理には渡っていない）', () => {
    expect(secretState(base, 'CAMERA', 'nvrPassword')).toBe('set');
    expect(secretState(base, 'CAMERA', 'ptzPassword')).toBe('unset');
    const broken = { ...base, secretsUnreadable: { CAMERA: ['nvrPassword'] } };
    expect(secretState(broken, 'CAMERA', 'nvrPassword')).toBe('unreadable');
    // 保存の無い名前は、読めない一覧に紛れていても「未設定」
    expect(secretState({ ...base, secretsUnreadable: { CAMERA: ['ptzPassword'] } }, 'CAMERA', 'ptzPassword')).toBe('unset');
    expect(secretState({ ...base, secretsUnreadable: null }, 'CAMERA', 'nvrPassword')).toBe('set');
  });
});

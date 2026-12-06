import client from './client';
import type { EmergencyLockStatus } from '../utils/emergencyLock';

/**
 * 緊急ロック（裁定 300・後端 EmergencyLockController）。
 * パスワード違いは 400（401 ではない）なので全体ログアウトは起きないが、念のため skipAuthRedirect を付ける。
 */
export const emergencyLockApi = {
  status: () => client.get<EmergencyLockStatus>('/emergency-lock/status'),

  /** 全員をログアウトしてロック。応答の token がこの端末の新しい鍵（古い鍵はもう通らない） */
  lock: () => client.post<EmergencyLockStatus>('/emergency-lock/lock', {}),

  unlock: (password: string) =>
    client.post<EmergencyLockStatus>('/emergency-lock/unlock', { password }, { skipAuthRedirect: true }),

  /** 回復コードの発行（平文はこの応答 1 回だけ） */
  issueRecoveryCode: (password: string) =>
    client.post<{ recoveryCode: string } & EmergencyLockStatus>('/emergency-lock/recovery-code', { password }, { skipAuthRedirect: true }),

  /** パスワードを忘れたとき（ログイン不要）。成功 {recovered:true} */
  recover: (body: { loginCode: string; recoveryCode: string; newPassword: string; deviceId?: string }) =>
    client.post<{ recovered: boolean }>('/emergency-lock/recover', body, { skipAuthRedirect: true }),
};

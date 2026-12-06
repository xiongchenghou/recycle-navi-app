import axios from 'axios';
import { noteResponse } from '../lib/lockdown';

/**
 * 会社しらべの HTTP クライアント。
 *
 * <ul>
 *   <li>JWT は持たない。認証は端末令牌の <b>httpOnly Cookie</b>（サーバが Set-Cookie する。JS からは見えない）</li>
 *   <li>{@code withCredentials: true} — 本番は kaisha.recycle-navi.co.jp → api.recycle-navi.co.jp の跨オリジン。
 *       同一サイト（recycle-navi.co.jp）なので SameSite=Lax の Cookie が付く。後端の CORS は allowCredentials 済み</li>
 *   <li>開発は Vite の proxy（/api → localhost:8080）で同一オリジン</li>
 * </ul>
 */
const client = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
  timeout: 20_000,
});

// 緊急ロック（裁定 300）: 423 {lockdown:true} を見たら停止画面、ほかの応答が返れば解除。応答そのものは変えない
client.interceptors.response.use(
  (res) => {
    noteResponse(res.status, res.data);
    return res;
  },
  (err) => {
    if (axios.isAxiosError(err)) noteResponse(err.response?.status, err.response?.data);
    return Promise.reject(err);
  },
);

export default client;

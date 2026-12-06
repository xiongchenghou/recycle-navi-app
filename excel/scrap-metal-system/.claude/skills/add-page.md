---
name: add-page
description: >
  フロントエンドに新しいページを追加する。React Router設定、ページコンポーネント作成、
  API連携、ナビゲーションメニュー追加まで。
  Use when: 新ページ, ページ追加, add page, new page, 画面追加, ルーティング,
  React Router, ナビゲーション.
---

# 新ページ追加

## 追加手順（4ステップ）

### 1. ページコンポーネント作成

**場所**: `frontend/src/pages/NewPage.tsx`

```tsx
import React, { useState, useEffect } from 'react';
import { toast } from 'sonner';
import { xxxApi } from '../api/xxx';

// ⚠️ Toasterは Layout.tsx に統一配置済み。各ページで追加しない！

const NewPage: React.FC = () => {
  const [data, setData] = useState<XxxType[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);
      const response = await xxxApi.getAll();
      setData(response.data);
    } catch (error) {
      toast.error('データの取得に失敗しました');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-6">ページタイトル</h1>
      {loading ? (
        <div className="text-center py-8">読み込み中...</div>
      ) : (
        <div>{/* コンテンツ */}</div>
      )}
    </div>
  );
};

export default NewPage;
```

### 2. ルーティング追加

**ファイル**: `frontend/src/App.tsx`

```tsx
import NewPage from './pages/NewPage';

// Routes 内に追加
<Route path="/new-path" element={<NewPage />} />
```

### 3. ナビゲーション追加

**ファイル**: `frontend/src/components/Layout.tsx`

```tsx
// navigation 配列に追加
{ name: 'ページ名', href: '/new-path', icon: IconComponent },
```

アイコン: Heroicons（`@heroicons/react/24/outline`）を使用。

### 4. API連携追加

**ファイル**: `frontend/src/api/newApi.ts`（新規作成）

```tsx
import client from './client';
import { XxxType } from '../types';

export const xxxApi = {
  getAll: () => client.get<XxxType[]>('/xxx'),
  getById: (id: number) => client.get<XxxType>(`/xxx/${id}`),
  create: (data: XxxType) => client.post<XxxType>('/xxx', data),
  update: (id: number, data: XxxType) => client.put<XxxType>(`/xxx/${id}`, data),
  delete: (id: number) => client.delete(`/xxx/${id}`),
};
```

型定義は `frontend/src/types.ts` に追加。

## 既存ページ一覧 (12ページ)

| ページ | パス | ファイル | 主な機能 |
|-------|------|---------|---------|
| ログイン | `/login` | LoginPage.tsx | JWT認証 |
| ダッシュボード | `/dashboard` | Dashboard.tsx | 当日統計 |
| 新規伝票 | `/new-slip` | NewSlip.tsx | 伝票入力(マルチタブ) |
| 取引履歴 | `/history` | TransactionHistory.tsx | 検索+詳細+PDF |
| 顧客管理 | `/customers` | CustomerManagement.tsx | CRUD+CSV+詳細モーダル |
| 価格管理 | `/products` | PriceManagement.tsx | カテゴリ別+行内編集+競合価格 |
| 統計レポート | `/reports` | Reports.tsx | 日/月統計 |
| 現金管理 | `/cash` | CashManagementPage.tsx | 出納帳+金種計算 |
| 在庫管理 | `/inventory` | InventoryPage.tsx | スナップショット+取引 |
| 備考設定 | `/settings/remarks` | RemarkSettings.tsx | 常用備考 |
| 会社設定 | `/settings/company` | CompanySettingsPage.tsx | ロゴ+印鑑+スローガン |
| パスワード変更 | `/settings/password` | ChangePasswordPage.tsx | パスワード変更 |

## 共通パターン

| パターン | 使用技術 |
|---------|---------|
| 状態管理(ローカル) | `useState` + `useEffect` |
| 状態管理(グローバル) | Zustand store (`frontend/src/stores/`) |
| 通知 | Sonner `toast.success()` / `toast.error()` |
| APIクライアント | Axios (`frontend/src/api/client.ts`, baseURL: `/api`) |
| スタイリング | Tailwind CSS 3 ユーティリティクラス |
| 型定義 | `frontend/src/types.ts` に集約 |

## 検証

```bash
cd excel/scrap-metal-system/frontend
export PATH="/c/Program Files/nodejs:$PATH"
npm run build    # TypeScript型チェック + ビルド
npm run dev      # ブラウザで動作確認
```

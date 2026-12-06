# SKILL: Mobile App (Expo + React Native)

> ⚠️ **范围冻结(2026-07)**: App 开发已停止,只做 Web。本文档仅作历史参考,详见 `scrap-metal-system/CLAUDE.md`。

## Overview

- **Location**: `/Users/kuma/recycle-navi/scrap-metal-app/`
- **Type**: Expo managed workflow (expo-router)
- **Name**: リサイクルナビ (recycle-navi-app)
- **Version**: 1.0.0
- **Target**: iPhone + iPad (supportsTablet: true)

## Key Dependencies

> ⚠️ **2026-08-31 与实机 `package.json` 核对后订正**: 旧表列出的 `expo-notifications` /
> `expo-localization` / `react-native-gesture-handler` 在冻结时点(2026-07-27 最终提交
> `fe3ff35`)的实际依赖中并不存在(未使用或中途移除)。下表已按实物更正。

| Package | Version | 用途 |
|---------|---------|------|
| expo | ~55.0.5 | Core framework |
| react | 19.2.0 | UI library |
| react-native | 0.83.2 | Native runtime |
| expo-router | ~55.0.4 | File-based routing |
| expo-secure-store | ~55.0.8 | Secure token storage |
| expo-local-authentication | ~55.0.8 | Face ID / Touch ID |
| expo-crypto | ~55.0.17 | PIN ハッシュ化(端末ごとソルト+1000回反復SHA-256) |
| expo-status-bar | ~55.0.4 | ステータスバー制御 |
| axios | ^1.13.6 | HTTP client |
| zustand | ^5.0.11 | State management |
| react-native-safe-area-context | ~5.6.2 | Safe area |
| react-native-screens | ~4.23.0 | Native screens |
| react-native-web | ^0.21.0 | Web ビルド対応(`npm run web`) |
| react-dom | 19.2.0 | Web ビルド対応(react-native-web 用) |
| @expo/metro-runtime | ~55.0.6 | Web bundler ランタイム |

## App Structure

```
scrap-metal-app/
  app/                          # Expo Router (file-based)
    _layout.tsx                 # Root: Stack(headerShown:false) + auth init
    index.tsx                   # Entry redirect
    (auth)/
      _layout.tsx               # Auth group layout
      login.tsx                 # Operator selection + password login
      pin.tsx                   # PIN code / biometric verification
    (main)/
      _layout.tsx               # Bottom tabs (3 tabs)
      new-slip.tsx              # 伝票入力
      history.tsx               # 今日の伝票一覧
      settings.tsx              # 設定
  src/
    api/
      client.ts                 # Axios with JWT interceptor
      auth.ts                   # login, getOperators
      customers.ts              # search, searchByPlate, searchByPlateExact(+ __DEV__ 时后端不可达则回退モックデータ)
      products.ts               # getAll, getCategories + favoriteApi(getAll/toggle/incrementUse)
      slips.ts                  # create, getTodaySlips
    components/
      PlateInput.tsx            # 車号入力
      ProductGrid.tsx           # 商品グリッド選択
      WeightInput.tsx           # 重量入力(大きいボタン)
    stores/
      useAuthStore.ts           # JWT + PIN + Biometric state
      useSlipStore.ts           # todaySlips[], fetchTodaySlips
    types/
      index.ts                  # Type definitions
    utils/
      alert.ts                  # Alert wrapper
      responsive.ts             # isTablet, fontSize(), spacing()
      storage.ts                # Cross-platform: SecureStore(native) / localStorage(web)
```

## Navigation Structure

```
Stack (Root, no header)
  +-- (auth) Group
  |     +-- login.tsx    # Operator picker -> password
  |     +-- pin.tsx      # PIN entry or Face ID
  +-- (main) Group - Bottom Tabs
        +-- new-slip     # Tab: 開単 (emoji: memo)
        +-- history      # Tab: 今日 (emoji: clipboard)
        +-- settings     # Tab: 設定 (emoji: gear)
```

### Tab Configuration
- headerStyle: `{ backgroundColor: '#1e40af' }` (blue)
- tabBarActiveTintColor: `#1e40af`
- tabBarInactiveTintColor: `#94a3b8`
- iPad: larger tab height (90px vs 72px), larger icons (32 vs 26), larger labels (16 vs 14)

## API Connection

### client.ts
```typescript
const API_BASE_URL = __DEV__
  ? 'http://localhost:8080/api'    // Development
  : 'https://api.recycle-navi.co.jp/api';  // Production

// Request interceptor: JWT token from expo-secure-store
// Response interceptor: 401 -> clear stored auth
// Timeout: 15000ms
```

### Storage (utils/storage.ts)
- Cross-platform: `expo-secure-store` on native, `localStorage` on web(`Platform.OS` で分岐)
- Used by API client for JWT token retrieval
- Stores: `auth_token`, `auth_operator`, `auth_pin_salt`, `auth_pin_hash_v2`
  (旧 `auth_pin_hash` と平文 `auth_pin` は起動時に自動検出して v2 ハッシュへ移行後に削除 — 2026-07-27 PIN 硬化で導入)

## Authentication Flow

```
1. App Launch -> _layout.tsx -> initialize() + checkBiometric()
2. initialize(): Load token/operator/pin from SecureStore
3. If no token -> redirect to (auth)/login
4. login.tsx: Select operator -> enter password -> POST /auth/login
5. If PIN set -> redirect to pin.tsx for verification
6. pin.tsx: Enter PIN or use Face ID/Touch ID
7. authenticateWithBiometric() -> LocalAuthentication.authenticateAsync()
8. Success -> isAuthenticated=true -> redirect to (main)
```

### Auth Store State
```typescript
{
  token, operatorId, operatorName, role,
  isAuthenticated,  // true only after PIN/biometric
  isLoading,        // true during initialization
  pinHash,          // ソルト付き1000回反復SHA-256。平文PINは保存しない(旧 `pin` 平文格納は2026-07-27に廃止)
  hasBiometric,     // Face ID/Touch ID available
}
```

## Responsive Design

### responsive.ts
```typescript
isTablet = width > 600              // iPad detection
responsive(phone, tablet)          // Value picker
fontSize(phone, tablet?)           // Font scaling (tablet: phone * 1.3)
spacing(phone, tablet?)            // Padding scaling (tablet: phone * 1.5)
MIN_TOUCH = isTablet ? 64 : 52    // Minimum touch target (outdoor use)
```

### Key Design Decisions
- **Larger touch targets** for outdoor/glove use
- **Bigger fonts** on iPad for readability
- **3-tab bottom nav** (simplified from web's full sidebar)
- Focus on core workflow: 開単 -> 確認 -> 設定

## Platform Configuration

### iOS (app.json)
```json
{
  "supportsTablet": true,
  "bundleIdentifier": "jp.co.recycle-navi.app",
  "infoPlist": {
    "NSFaceIDUsageDescription": "Face IDを使用してログインします"
  }
}
```

### Android (app.json)
```json
{
  "package": "jp.co.recyclenavi.app",
  "adaptiveIcon": { "backgroundColor": "#1e40af" }
}
```

### Plugins
- expo-router (file-based routing)
- expo-secure-store (secure storage)
- expo-local-authentication (biometric, `faceIDPermission` 設定付き)

> ⚠️ 旧記載にあった `expo-localization` は実際の `app.json` の `plugins` 配列には無い(2026-08-31 訂正)。

## Development Commands

```bash
cd scrap-metal-app

# Start Expo dev server
npm start
# or
expo start

# iOS simulator
npm run ios

# Android emulator
npm run android

# Web (limited support)
npm run web
```

## Build & Deploy

```bash
# EAS Build (requires eas.json configuration)
eas build --platform ios
eas build --platform android

# EAS Submit
eas submit --platform ios
eas submit --platform android
```

### eas.json
Located at `scrap-metal-app/eas.json` - contains build profiles.

## Key Differences from Web Frontend

| Feature | Web | App |
|---------|-----|-----|
| Auth | JWT + localStorage | JWT + SecureStore + PIN/FaceID |
| Navigation | Sidebar + 18 pages | Bottom tabs + 3 pages |
| Tabs | Multi-tab slip editing | Single slip at a time |
| Print | Browser print API | N/A (view only) |
| Theme | Light/Dark toggle | Light only (statusBar: light) |
| Offline | No | 冻结时点未实装(App 开发已停止,不会再推进) |
| Responsive | md: breakpoint | isTablet (600px width) |

## Calculation Sync

⚠️ **2026-08-31 与实机代码核对后订正,旧记载有误**: `src/utils/calculation.ts` 并不存在。
实机 `app/(main)/new-slip.tsx` 只是把每个品目的 `netWeight`/`unitPrice`/`dustRate` 原样通过
`POST /slips` 送到后端,客户端**完全不做**ダスト引・品目金額・消費税的计算 ——
**这些计算只在后端 `SlipLineCalculator.compute()`（由 `SlipService.calculateAndBuildItem()` 调用）里跑一遍**(不像 Web 前端那样
为了画面即时预览而在客户端也保留一份 `calculateLine()`)。`WeightInput.tsx` 里唯一做的
客户端计算是总重量-皮重的简单差值(`calculatedNet`),不含ダスト引・金額・税额。
换言之,App 不在核心计算规则的三处/四处同步清单内,后续同步计算逻辑时可以跳过 App 侧。

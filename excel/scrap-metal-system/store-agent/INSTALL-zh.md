# 给大王：店铺端（店舗アプリ）安装与从旧扫描代理切换

适用于第 2 期（只有「印刷・スキャン」能用；来场相机、监控相机、秤是第 3 期）。
**装在哪台电脑**：办公室那台平时负责扫描和打印的 Windows（裁定 34：正式环境只许一台在干活，现在由服务器把关）。

## 一、安装（约 5 分钟，不需要管理员）

1. 在那台电脑上打开网页 **設定 → 店舗アプリ**，点 **「＋ この PC を追加」**，屏幕会显示 6 位数字，先别关。
2. 下载安装包 `RecycleNavi-StoreApp-*.exe`（GitHub → Actions → 这次 PR 的 CI → Artifacts 里的 `store-app-installer`）。
3. 双击安装包。因为还没有代码签名证书，Windows 可能弹出蓝色的「Windows によって PC が保護されました」：
   点 **「詳細情報」→「実行」**。之后一路「次へ」，最后保持勾选「店舗アプリを起動する」，点「完了」。
4. 浏览器会自动打开「店舗アプリの登録」页面。输入第 1 步的 6 位数字，点「登録する」。
5. 页面变成 **「登録済み: 电脑名」** 就装好了。以后每次登录 Windows 都会自动运行（桌面上有「店舗アプリ（状態を見る）」可以随时打开这个页面）。

## 二、在网页上填打印・扫描的设置

网页 **設定 → 店舗アプリ**，在这台电脑的卡片里：

1. 勾选 **「印刷・スキャン」**。
2. 按旧扫描代理 `.env` 里的值填写（对照表）：

| 网页上的项目 | 旧 `.env` 里的名字 |
|---|---|
| スキャンの方式 | `SCAN_BACKEND`（escl 或 wia） |
| スキャナのアドレス（escl） | `SCANNER_URL` |
| スキャナの名前／ID（wia） | `WIA_DEVICE_NAME`／`WIA_DEVICE_ID` |
| 印刷の方式 | `PRINT_BACKEND`（ipp／windows／none） |
| 印刷機のアドレス（ipp） | `PRINTER_IPP_URL` |
| 印刷機の名前（windows） | `WINDOWS_PRINTER_NAME` |
| 伝票の印刷機のアドレス／名前／用紙トレイ | `SLIP_PRINTER_IPP_URL`／`SLIP_PRINTER_NAME`／`SLIP_PRINT_MEDIA_SOURCE` |

3. 点「設定を保存」。

**这时店铺端还不会开始打印**，卡片会显示「止めています（旧来の代理）」——这是故意的：旧代理还在跑，两个同时跑会把同一张单打两次。

## 三、停掉旧扫描代理（切换的那一下）

选一个店里没有在接待、没有在打印的时候做。在那台电脑上用「管理者として実行」打开 PowerShell：

```powershell
schtasks /Change /TN RecycleNaviScanner /DISABLE
schtasks /End /TN RecycleNaviScanner
Get-Service -Name RecycleNaviScanner -ErrorAction SilentlyContinue | Stop-Service
Get-Service -Name RecycleNaviScanner -ErrorAction SilentlyContinue | Set-Service -StartupType Disabled
```

大约 1 分钟内，店铺端页面和网页上的卡片都会变成 **「動作中」/「この PC で動作中」**。然后在网页上点一次扫描、打一张单试试。

**要退回旧代理**：网页上取消勾选「印刷・スキャン」并保存 → 用 `schtasks /Change /TN RecycleNaviScanner /ENABLE` 和 `schtasks /Run /TN RecycleNaviScanner`（或启动服务）恢复旧代理。

## 四、以后重装/换电脑

- **同一台重装**：重装安装包 → 网页上在旧卡片点「別の PC へ移す」拿 6 位码 → 输入。设置原样回来。
- **换新电脑**：新电脑装好，用旧卡片的「別の PC へ移す」的码。旧电脑立即停用。
- **旧电脑坏了**：新电脑用「＋ この PC を追加」登记 → 在新卡片点「設定を写す」选旧卡片 → 旧卡片「停止」。

## 没验证过的（要在店里第一次装时确认）

- 只在 CI 的 Windows 机器上做过：安装、启动、打开登录页、真 DPAPI 加解密。**没有在店里那台电脑上实际扫描、打印过。**
- 以「登录后自动运行」的方式跑旧扫描代理是现在正式在用的方式；店铺端用的是同一套代码，但第一次请当场扫一次、打一张确认。

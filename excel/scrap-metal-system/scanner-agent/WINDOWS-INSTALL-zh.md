# 给大王：办公室 Windows 11 安装／升级扫描与单据打印代理

本说明对应 #430 PR-B（PR #433）。**#433 服务端已发布；本机 Windows 新代理仍须逐步安装验收，不能把服务端上线当作代理已启动。**
可以先查已有安装、准备文件、检测打印机、用合成样张测试。停旧代理、启用正式代理以及正式订单试印，须在您解除暂停、统一发布负责人核准版本并确认现场没有进行中的受付、打印、收付后进行。

## 1. 先认准电脑和唯一代理

只使用您指定的办公室商用 Windows（远程连接显示名 **jinwashoji**）。不要使用另一台名为 jinwa 的旧电脑。
正式环境只允许这台 Windows 上的**一个**代理在线。服务、登录任务、手工 `npm.cmd start` 三种启动方式不能同时使用；其他电脑和 Mac 均不能运行正式代理。

Mac 开发代理只能连这台 Mac 自己的测试后端：`localhost`、`127.0.0.1` 或 `[::1]`。iPad 访问 Mac 的网页可以用局域网地址，但 **Mac 代理的 API_BASE_URL 仍用本机地址**。
Mac 上不放生产共享密钥；不要把正式 `.env` 复制过去。直接探测局域网打印机、打印合成样张与连接生产订单后端是不同操作，前两项不启动正式代理。

在办公室 Windows 按开始菜单，搜索 **Windows PowerShell**，右键“以管理员身份运行”。本指南的 npm 执行命令一律写 `npm.cmd`，避免 PowerShell 选择 `npm.ps1`；不要为此修改执行策略。输入：

```powershell
hostname
$env:COMPUTERNAME
node --version
npm.cmd --version
```

记录实际计算机名。**jinwashoji 可能只是远程连接显示名，不要直接拿它代替 hostname 的结果。**
Node 必须至少 22.13.0；这台电脑此前诊断使用 24.13.1。没有 Node 时，从 [Node 官方下载页](https://nodejs.org/en/download)安装受支持 LTS 的 Windows MSI，并保留 Add to PATH；关闭、重开 PowerShell 再检查。

## 2. 判断现在有没有装过

1. 看正常商用网页上的 **「スキャナー オンライン」**。它只证明后端近期收到代理心跳，**不能单凭绿色判断代理在哪台电脑，也不能证明本次单据打印功能已经装好**。
2. 在办公室 PowerShell 运行以下只读命令（“找不到”也有用，表示没有这个默认名称）：

```powershell
schtasks /Query /TN RecycleNaviScanner /V /FO LIST
Get-Service -Name RecycleNaviScanner -ErrorAction SilentlyContinue
Get-Command nssm.exe -ErrorAction SilentlyContinue
```

如果找到了 NSSM，再运行：

```powershell
nssm status RecycleNaviScanner
nssm get RecycleNaviScanner Application
nssm get RecycleNaviScanner AppDirectory
nssm get RecycleNaviScanner AppParameters
```

服务出现 `SERVICE_RUNNING` 表示运行；登录任务显示 Running／正在运行表示运行。任务的实际目录用下面命令查：

```powershell
(Get-ScheduledTask -TaskName RecycleNaviScanner -ErrorAction SilentlyContinue).Actions |
  Format-List Execute,Arguments,WorkingDirectory
```

如果默认名都没有，查有没有其他名称的代理任务、服务或手工进程：

```powershell
Get-ScheduledTask | Where-Object {
  ($_.Actions.Arguments -join ' ') -match 'scanner-agent|dist[\\/]main\.js'
} | Select-Object TaskName,TaskPath,State
Get-CimInstance Win32_Service | Where-Object {
  $_.PathName -match 'scanner|nssm'
} | Select-Object Name,State,StartMode
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
  $_.CommandLine -match 'dist[\\/]main\.js'
} | Select-Object ProcessId,ExecutablePath
```

**查到以后先记录，不能结束所有 node.exe 或删除所有 NSSM 服务。** 若服务和任务都存在，先核对两者的目录与归属，选定唯一方式，再处理旧的另一种注册。
`C:\Users\alex\AppData\Local\RecycleNaviAcceptance\scanner-agent-fd32e4ee` 是此前的**独立打印机诊断目录**，并不意味着已安装正式常驻代理。

## 3. 准备新版文件；保留旧版

由统一发布负责人（1.0）提供**经审查批准的完整提交号**。不要把 main、分支名或“最新下载”当成批准版本。源码仓库自 2026-12 起为公开仓库 `xiongchenghou/recycle-navi-app`（旧私有仓库 `scrap-metal-system` 已不再使用），读取无需令牌；不要把访问令牌写在命令里。

若没有已有源码目录，可以在新的目录下载（不能在现有有修改的目录上直接 pull）：

```powershell
git clone --branch main https://github.com/xiongchenghou/recycle-navi-app.git C:\recycle-navi\scanner-source
Set-Location C:\recycle-navi\scanner-source
$ReleaseSha = '<1.0 提供的完整提交号（40 位）>'
git checkout --detach $ReleaseSha
git rev-parse HEAD
```

确认显示的提交号与批准版本一致。（旧版说明里的 PR #433 提交号 `df848726…` 只存在于旧私有仓库，新仓库里检出不到，不要再用。）源代码位于该目录下的 `excel\scrap-metal-system\scanner-agent`。
在一个**尚不存在**的新目录准备安装内容；以下用固定目录示例，新目录已经存在时先查归属，不覆盖：

```powershell
$SourceDir = 'C:\recycle-navi\scanner-source\excel\scrap-metal-system\scanner-agent'
$PreparedDir = 'C:\recycle-navi\scanner-agent-prepared'
if (Test-Path $PreparedDir) { throw '准备目录已经存在，请先确认其中内容，不能覆盖。' }
Copy-Item -LiteralPath $SourceDir -Destination $PreparedDir -Recurse
Set-Location $PreparedDir
npm.cmd ci
if ($LASTEXITCODE -ne 0) { throw '依赖安装失败，停止。' }
npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw '构建失败，停止。' }
```

**必须在 Windows 安装依赖**。单据 PDF 绘制使用 Windows 原生 canvas，不能拿 Mac 的 `node_modules` 直接复制过来。
`dist\configCheck.js`、`dist\slipPrintTest.js` 和 `dist\main.js` 都应存在。

## 4. 填 `.env`；共享密钥由您亲手粘贴

在准备目录运行：

```powershell
Copy-Item .env.example .env
notepad .env
```

**您亲手在记事本中填 `SCANNER_AGENT_KEY=` 后面的值。** 从受控本机现有配置读取／复制即可，不发送到聊天、邮件、PR，不截图，不在命令行输入，不运行 `Get-Content .env` 展示全文。共享密钥不是网页登录密码，也不是配对测试码。

正式配置只写在办公室 Windows：

```dotenv
AGENT_ENVIRONMENT=production
API_BASE_URL=https://api.recycle-navi.co.jp/api
ALLOW_INSECURE_API=false
OFFICE_WINDOWS_HOSTNAME=填第1步hostname看到的实际计算机名
SCANNER_AGENT_KEY=
```

上面空白的共享密钥行由您自行填。每个设置只留一条有效行；示例注释以 `#` 开头。不要把备注写在值后面。
**升级必做：旧办公室代理的 `.env` 通常没有 `AGENT_ENVIRONMENT`。不能只复制旧 `.env` 就重启新版。**
请在准备目录的受控 `.env` 中补上 `AGENT_ENVIRONMENT=production`，再补 `OFFICE_WINDOWS_HOSTNAME=实际计算机名`；共享密钥沿用并由您亲手粘贴。
缺少环境键时默认是 `local`，新版会拒绝生产地址、立即退出；若直接换上 NSSM 自动重启服务，会反复失败，连原证件扫描也会停。
**在第4步 `npm.cmd run config-check` 通过之前，不停旧代理、不替换实际安装目录、不重启 NSSM。** 安装器也先做本地配置检查，失败不改旧注册；不会帮您猜环境或自动填写密钥。
代码在联网前检查操作系统、实际计算机名和正式 API 地址，`AGENT_ID` 及 `ALLOW_INSECURE_API` 无法绕过这些检查。
计算机名含汉字或假名时，必须在 `.env` 写 `AGENT_ID=OFFICE-PC`（半角英数字）。它会放进通信请求头，不能有全角字；没写的话，代理启动时会直接报错停下。
以登录任务运行时，代理的黑窗口只显示一行「動いています」，日志全部写在 `logs\`。点到窗口里面也不会让代理卡住；需要在窗口里看日志时，用 `LOG_CONSOLE=1` 手动启动。
计算机名配置用于防误部署，**不是硬件证明或服务器全局排他锁**；不要在第二台电脑填写另一份生产授权配置。旧版代理也必须按第2步人工停用，新代码不能隔空阻止未升级的旧代理。

扫描相关设置沿用已验证的旧值。不要为升级打印顺便更改扫描区域、DPI 或证件复印纸路。
`SCAN_BACKEND=wia` 用第6步登录任务；`SCAN_BACKEND=escl` 且探测成功才用 NSSM 服务。无法确定时先运行第5步探测。

单据打印的设置独立于证件复印：

```dotenv
SLIP_PRINTER_IPP_URL=ipps://EPSON8299EE.local.:631/ipp/print
SLIP_PRINT_MEDIA_SOURCE=main
```

`main` 是此次实测 Epson 的**盒1**。三色六孔 A4 大小纸放盒1，单面、实际大小 100%。
保留现有 `PRINTER_IPP_URL`／`WINDOWS_PRINTER_NAME` 等证件复印设置，不能把两种纸路混为一项。
若 `.local.` 名称解析失败，先确认机器打印机地址，再在 IPP URL 中替换主机部分，保留 **631 端口和 `/ipp/print`**。

**推荐（2026-10-13 起）：单据走 Windows 官方驱动打印。** 在 `.env` 再加一行（名字照「设置 → 打印机和扫描仪」里显示的原样写）：

```dotenv
SLIP_PRINTER_NAME=EPSON8299EE (PX-M791FT Series)
```

写了这一行，单据就不走上面的 IPP，而是走官方驱动，速度和 Chrome 打印一样（IPP 直发图片时打印机要自己解码，实测慢 1.5 倍以上）。
尺寸也和 Chrome 一样：整张缩进打印机能打到的范围（四边约 2.8mm 打不到）。纸盒、质量用驱动的默认设置。
不会跟着 Windows「默认打印机」走——名字写错就不打，网页自动改用 Chrome 打印。


保存后运行：

```powershell
npm.cmd run config-check
```

应显示“設定確認 OK”。这一步**不连接后端，不产生心跳、扫描或打印**，也不显示密钥。
显示 NG 时先核对模式、计算机名、API、必填项及重复行，不能靠改成其他电脑名或关闭验证解决。

Mac 只用本机测试设置，密钥也只能用本地后端的测试密钥：

```dotenv
AGENT_ENVIRONMENT=local
API_BASE_URL=http://127.0.0.1:8109/api
ALLOW_INSECURE_API=true
SCANNER_AGENT_KEY=
```

## 5. 检测打印机，打印合成测试页

先确认 Windows“设置 → 蓝牙和设备 → 打印机和扫描仪”里正确 Epson 队列存在。
此前正常队列是 **EPSON8299EE (PX-M791FT Series)**，旧的 PendingDeletion 队列不能当成新队列，不自行删除归属不明的队列。

```powershell
Get-Printer | Where-Object Name -match 'EPSON|PX-M791FT' |
  Format-Table Name,DriverName,PortName,PrinterStatus
Get-PrintConfiguration -PrinterName 'EPSON8299EE (PX-M791FT Series)' |
  Format-List PaperSize,DuplexingMode
npm.cmd run probe -- --printer ipps://EPSON8299EE.local.:631/ipp/print
```

`probe` 不连接订单后端、不写生产数据。应读到 Epson 型号、接受任务状态、`image/jpeg`、`print-scaling: none`。没有 PDF 格式并非失败：新版代理先把同一份 PDF 绘成 300dpi JPEG。
此处尚未出纸；Windows 普通“打印测试页”也只能证明驱动队列，不能替代代理单据测试。
需要查扫描路径时使用 `npm.cmd run probe -- --wia-list`；eSCL 探测用确认后的打印机 IP：`npm.cmd run probe -- --scanner http://打印机IP`。不为打印测试扫描真实证件。

先只生成带 **TEST ONLY / NO PAYMENT / NOT A REAL SLIP** 的两页样张：

```powershell
npm.cmd run slip-test -- --out C:\recycle-navi\print-test
```

命令只运行 `dist\slipPrintTest.js`，在指定测试目录生成 PDF 和两张 300dpi JPEG，**默认不送纸**；不读取 `.env`、不连接订单后端、不启动 `dist\main.js`，也不注册或启动常驻代理。可以先打开 `TEST-ONLY-slip.pdf` 查看。
确认无人正在打印、盒1有可用测试纸后，以下 `--print` 命令仅向指定打印机直接送出同一组合成样张：盒1、单面、300dpi、实际大小 100%，尺量框为 100×50mm。它仍不访问订单后端、不启动常驻代理、不读取或改写正式订单的保存／重印 PDF 快照。

```powershell
npm.cmd run slip-test -- --out C:\recycle-navi\print-test --printer ipps://EPSON8299EE.local.:631/ipp/print --print
```

检查清单：

| 检查 | ✓ / ✗ |
|---|---|
| 盒1取纸、单面；先 PAGE 1 / 2，再 PAGE 2 / 2 | |
| 两页齐全、文字清楚、没有裁切 | |
| 尺量方框宽100mm、高50mm（确认实际大小100%） | |
| 三色六孔纸孔位和页边没有压住内容 | |
| Windows原生PDF绘制成功，没有canvas／架构错误 | |

“プリンターが受理”只表示打印机受理了数据，不等于实物检查全部通过。
超时、部分出纸或结果不明时，**先看队列和实际纸张，不能立刻重跑**；工具不会自动补打。测试页不生成订单、库存、收付款或法定台账记录。

## 6. 升级／注册常驻：暂停解除后、现场空闲时才执行

### 已装过：先停唯一旧代理，再替换程序

1. 用第2步核准的**实际安装目录、任务／服务名**，不是诊断目录。记录 Node 路径、模式、运行用户、原先启动设置及旧版本提交号。
2. 您在旧 `.env` 中核对 **LOG_DIR**，不要展示文件全文。未配置时是旧代理工作目录的 `logs`；配置了自定义目录时，确认该实际目录（相对目录以旧工作目录为准）。在受控办公室本机保留旧程序、`.env` 和**实际日志目录／slip-print-claims**备份；备份不能上传 GitHub、共享聊天或云盘。打印防重记录不能删，否则可能丢掉结果不明任务的重复打印防护。
3. 先确认准备目录已补齐第4步两个新键，并且第4步 `npm.cmd run config-check` 显示 OK；缺键或检查失败就保留旧代理运行，先修配置。通过后、确认现场空闲，再只停对应的一种启动方式：

```powershell
# 服务方式
nssm stop RecycleNaviScanner
nssm status RecycleNaviScanner
Set-Service -Name RecycleNaviScanner -StartupType Manual
# 或登录任务方式（不要两种一起启用）
Stop-ScheduledTask -TaskName RecycleNaviScanner
Disable-ScheduledTask -TaskName RecycleNaviScanner
```

4. 看到旧代理停止后，使用资源管理器把实际安装目录改名为 `原目录名-backup-日期时间`，将准备目录移动到**原安装路径**。旧目录无法改名说明可能仍有进程占用，停止替换并查归属，不强制结束所有 Node。
5. 沿用原 **LOG_DIR**。默认 `logs` 时，从受控旧备份复制回新版同一位置（尤其 `slip-print-claims`）；自定义外部目录时保留原目录与配置，不搬到默认logs，也不删除。新 `.env` 使用第4步已由您亲手配置的文件；旧 `.env` 留在受控备份，不能用示例覆盖。不要把旧 `node_modules` 复制回来。
6. 在新版实际目录再运行 `npm.cmd run config-check`。保持原扫描路径、原任务名与原运行用户，只更新这一个注册。

回退也要先停新版，保留**最新** `logs\slip-print-claims`，核实待完成／结果不明打印，再恢复旧程序和原注册。不能用旧备份覆盖最新 claim 记录，不能仅回退程序就假定数据库迁移和已发生的出纸一起回退。新后端的兼容、迁移和上线顺序由统一发布负责人核准。

### 首次安装或升级注册：只选择一种

打开管理员 PowerShell，进入实际安装目录。WIA 必须指定正常使用扫描器的 Windows 用户，不能随意改成 SYSTEM；管理员若不是该用户，用 `-User '电脑名\用户'` 明确指定。

```powershell
Set-Location '实际scanner-agent安装目录'
# WIA（通常需该用户登录后才能扫描）
.\scripts\install-windows.ps1 -Mode logon -User '电脑名\使用扫描器的用户'
# 或已验证可用的 eSCL（需要从 https://nssm.cc/ 正常安装 nssm.exe 并加入 PATH）
.\scripts\install-windows.ps1 -Mode service
```

**不加 `-Start` 时只登记：登录任务禁用、服务手动启动，不自动开始生产心跳。**
新版登录任务明确指定工作目录，避免重启后从 System32 找不到 `.env`，并设置不并行启动、无三天运行时限。
安装脚本会检查旧代理是否仍运行、同名另一方式是否存在及旧注册的Node／实际目录是否属于这一套 scanner-agent。出现归属不明时不覆盖，先核实。已停旧服务先改手动，新服务从建立时就是手动，避免设置中途失败后下一次重启自动连生产。
受控密钥文件会限制给 SYSTEM、Administrators 和实际运行用户读取；不要放宽给 Everyone。

统一发布负责人确认可以正式启用后，**同一个安装目录、同一个模式、同一个用户**追加 `-Start`：

```powershell
# 以下两行只执行适合自己路径的一行；当前暂停期间不能执行。
.\scripts\install-windows.ps1 -Mode logon -User '电脑名\使用扫描器的用户' -Start
.\scripts\install-windows.ps1 -Mode service -Start
```

Windows新版代理会在首次心跳前占用本机唯一 IPC 名称，重复手工起一份新版也会停止；退出／崩溃后由操作系统释放，不需要删锁文件。**此防护的 Windows 行为仍需实机验收，不能把 Mac 测试当成已验。**

登录任务状态与服务状态使用第2步命令再查，确认只剩一个运行实例。WIA 重启后要正常登录原用户；服务 eSCL 不依赖用户登录。

## 7. 启用后验收与排错

检查正常网页的「スキャナー オンライン」，对应代理日志也有 `agent_started`，确认不是其他电脑留下的绿色心跳。
代理日志使用 `.env` 中核准的实际 `LOG_DIR`，未配置时为工作目录下 `logs`；本安装器的服务标准输出另在安装目录 `logs` 下生成 `service-out.log`、`service-err.log`。不把 `.env`、客户证件图片或整份含业务资料的日志贴进 PR。

| 现象 | 怎么查 |
|---|---|
| config-check NG／Mac误连生产 | 检查第4步；Mac只用本机测试，不绕过限制 |
| 单一起动失败 | 查服务、任务、手工进程；只保留一个。不要另改锁名规避 |
| 任务在跑但网页离线 | 核目录、用户、日志、网络；绿色标志不是安装版本证明 |
| `agent_channel_forbidden` | 您亲自检查共享密钥是否与正式后端一致，不发出来 |
| `.local` 不解析／631不通 | 查同一WiFi、打印机地址和睡眠状态，使用已确认IP替换URL的主机部分 |
| `printed:false`／部分页／超时 | 看实际纸和队列；先确定哪些已印，不能自动重复补印 |
| canvas加载失败 | 核Node版本／Windows架构，在Windows重新运行 `npm.cmd ci`；不要复制Mac依赖 |

正式订单验收由统一负责人在获准后做：PC发明细→客人确认→当前版单据自动／手动送出→操作员亲眼确认纸张→原收付款流程。
自动打印设置默认关闭。代理受理不能代替「印刷できた」操作员确认，不绕开出纳和放行。
本说明和合成测试不证明真 iPad／Safari、真实 OCR、全链路单据出纸或收付已经验收。

任务工作目录和启动配置参照 [Microsoft New-ScheduledTaskAction](https://learn.microsoft.com/en-us/powershell/module/scheduledtasks/new-scheduledtaskaction?view=windowsserver2025-ps)、[New-ScheduledTaskSettingsSet](https://learn.microsoft.com/en-us/powershell/module/scheduledtasks/new-scheduledtasksettingsset?view=windowsserver2025-ps)；本说明中的实际注册以随版本提供的 `scripts/install-windows.ps1` 为准。

## 附：代理离线时的两个双击脚本（`scripts\`）

- `start-agent.cmd`：现在就拉起代理。已在运行则什么也不做；已登记服务版则拒绝（只允许一个在线）；否则隐藏窗口启动，8 秒后核对进程数。不需要敲命令，也不要点黑窗口内部。可把它的快捷方式放到桌面。
- `enable-autostart.cmd`：把登录任务 `RecycleNaviScanner` 从「禁用」改为启用（不带 `-Start` 安装后任务是禁用的，开机不会自启）。会先核对任务的 node.exe／入口／目录与本安装一致才动。自动登录 Windows（保存密码）不在此范围，需大王自己决定。

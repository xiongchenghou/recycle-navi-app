# 给大王：办公室 Windows 读大秤（代理安装）

只读秤、不向秤发任何字节。**第 4 步之前不连任何服务器。**
⚠️ 这份说明还没有在 Windows 上走过（2026-11-06 写，只在 Mac 上用假的 Windows 接口测过），第一次走时可能要改。

## 1. 认口

1. 线插好，**关掉 Serister** 和任何串口工具（同一个口只能一个程序开）。
2. 设备管理器 →「端口 (COM 和 LPT)」，看到 ELECOM 那一行就行（号码不用记：env 里写 `SCALE_TRUCK_PORT=auto`，程序自己找；换了 USB 口、号码变了也会自己追上。11-09 起）。

## 2. 装 Python

PowerShell 里运行 `py -3 --version`。显示 3.10 以上就跳过；没有的话从 python.org 下载 Windows 安装包安装（免费，不需要别的库）。

## 3. 放文件

建文件夹 `C:\RecycleNavi\scale-agent\`，放进去：

- `scale_agent` 文件夹（整个）
- `deploy\windows\run-scale-agent.ps1`
- `deploy\windows\check-scale-agent.bat`（自检，双击用）
- `deploy\windows\scale-agent.env.example`，复制一份改名 `scale-agent.env`，把 COM 号改对；鍵那一行先不动

## 4. 试读（不连服务器）

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File C:\RecycleNavi\scale-agent\run-scale-agent.ps1 -DryRun
```

屏幕上应该一直出重量。上一辆车时**和仪表上的数字对一下**，按 Ctrl+C 退出。

| 看到 | 意思 |
|---|---|
| `別のプログラムが使っています` | Serister 等没关，或 COM 号写错 |
| 开了口但没有重量 | 线或秤的问题；看 `帧を捨てました` 那行的内容发给窗口 |

## 5. 接系统（要大王说了才做）

1. 把 `scale-agent.env` 里的鍵换成真的（大王自己贴，不发给任何人）。
2. **先自检**：双击 `check-scale-agent.bat`（秤要通电）。它按顺序逐项报告，哪一环不行就写哪一环：

| 项 | OK 的意思 | NG 时先看 |
|---|---|---|
| 设置文件 | 鍵填了、COM 号读到了 | 鍵还是示例里那句日文 |
| 网络 | 这台电脑能连到 api.recycle-navi.co.jp | 网线／Wi-Fi／路由器 |
| 服务器 | 系统在运行（UP） | 网络通但不答＝服务器问题，告诉窗口 |
| 鍵 | 服务器认这把鍵 | 鍵贴错（不是 VBA 那把） |
| 秤 | 6 秒内读到了重量 | 秤没通电／线没插好／COM 号不对／别的程序占口 |

   最后一行 `全部正常です` 才算过。自检**不会**往秤发任何东西，也**不会**往系统送重量。
3. 开机自动读秤（登录 Windows 后自动起）：

```powershell
$u = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$a = New-ScheduledTaskAction -Execute conhost.exe -Argument '--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\RecycleNavi\scale-agent\run-scale-agent.ps1'
$t = New-ScheduledTaskTrigger -AtLogOn -User $u
$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit 0
$p = New-ScheduledTaskPrincipal -UserId $u -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName RecycleNaviScale -Action $a -Trigger $t -Settings $s -Principal $p
Start-ScheduledTask -TaskName RecycleNaviScale
```

   （`schtasks /Create /SC ONLOGON` 在办公室这台电脑上报「拒绝访问」，要管理员；上面这种只给当前用户登记，不用管理员。2026-11-07 实测。）
   （`conhost --headless` 是为了不留窗口：默认终端是 Windows Terminal 时，`-WindowStyle Hidden` 会留一个空白窗口，同事可能顺手关掉，读秤就停了。2026-11-07 实测。）

   ⚠️ 这是「登录后」才起。营业电脑如果开机停在登录画面，读秤不会起——要把这台电脑设成自动登录（或告诉窗口改成开机即起）。
4. 确认 `C:\RecycleNavi\scale-agent\scale-agent.log` 有 `シリアルを開きました`。这个日志可以随时删。
5. 每天早上 8 点开机后，如果大秤数字没出来，先双击 `check-scale-agent.bat` 看哪一环是 NG。（自检会先停读秤任务和它留下的 python，再重新启动它。）
6. 系统里的大秤开关是另一回事：对照通过后才打开。自检看不到这个开关。

停掉：

```powershell
schtasks /End /TN RecycleNaviScale
powershell -NoProfile -ExecutionPolicy Bypass -File C:\RecycleNavi\scale-agent\run-scale-agent.ps1 -StopRunning
schtasks /Delete /TN RecycleNaviScale /F
```

（只 `schtasks /End` 停不掉它留下的 python，COM 口还占着，所以要第二行。2026-11-07 实测。）

## 6. 秤的记录控え（后端发布之后才开）

- 🔴 **顺序不能反**：先发后端，再在这台机器的 `scale-agent.env` 加 `SCALE_HISTORY_DB=C:\RecycleNavi\scale-agent\scale-history.db`，然后重启代理。后端没发就开，记录送不上去（不丢，留在这台机器上等）。
- 不开这一行时代理照旧，由服务器自己记。
- 开了以后：读数先写进这个文件，再补传；断网、后端重启都不丢。这个文件别删、别挪；挪了会被当成一台新机器。
- 检查：`/scale-history` 页面顶部的「最后确认」在走；拔网线几分钟再插，那段记录补上。

## 还没验证（第一次走时看）

- 拔线再插能不能自己接回。Mac 上会，Windows 的驱动可能不报错；接不回就重启任务并告诉窗口。
- 办公室这台机器有没有别的程序占 COM 口。
- `conhost --headless` 这种登记方式重启电脑后能不能自己起：手动停再启已实测，重启还没走过（下次重启后看 `scale-agent.log`）。
- 营业电脑是不是自动登录。

# 给大王：办公室 Windows 装监控代理（camera-agent）

经现有的远程连接到 jinwashoji 上装。**不装远程控制类的第三方软件**：只用 Python（大秤代理已经在用同一个 Python）和本仓库的程序；只有第 7 步「来车照片」要多装 ffmpeg（大王 11-11 卡答已确认）。
路由器不开口：这台电脑自己**往外**连我们的服务器取命令（和大秤一样的方式）。
⚠️ 这份说明还没有在 Windows 上走过（2026-11-11 写，只在 Mac 上用假的录像机和假的服务器测过），第一次走时可能要改。

它能做的只有 4 件事（服务器和这台电脑**各自**都只认这 4 个，别的命令两边都拒绝）：

| 命令 | 做什么 | 会不会改录像机 |
|---|---|---|
| PING | 看录像机和代理活着没有 | 不改 |
| SNAPSHOT | 从某一路拍一张静止画 | 不改 |
| READ_CONFIG | 读「抓图」「编码」两张设置表（看能不能出 4K） | 不改，只读 |
| GOTO_PRESET | 让云台转到预置点 1〜16 | 不改设置，只转向（要单独的云台账号，不填就不能转） |
| PTZ_MOVE | 向上下左右或拉近拉远转一下（100〜3000 毫秒，到时一定停） | 只转向，用来对准角度（同样要云台账号） |
| SET_PRESET | 把现在的角度存成预置点 1〜16 | 只改这台摄像头的预置点，不碰 NVR 其他设置（大王 11-28 同意，用于 2・6 号） |

拍到的画面**经过服务器但不存**：只在服务器内存里放 5 分钟，只有管理员能看，不写硬盘、不上云、不多花钱。
正式的伝票照片照旧只存在店里这台电脑上（30 天）。

## 1. 确认 Python

PowerShell 里运行 `py -3 --version`。大秤代理已经装过，应该显示 3.10 以上；没有的话照大秤那份说明第 2 步装。

## 2. 放文件

建文件夹 `C:\RecycleNavi\camera-agent\`，放进去：

- `camera_agent` 文件夹（整个）
- `deploy\windows\run-camera-agent.ps1`
- `deploy\windows\check-camera-agent.bat`（自检，双击用）
- `deploy\windows\camera-agent.env.example`，复制一份改名 `camera-agent.env`

## 3. 填 camera-agent.env（大王自己填，不发给任何人）

用记事本打开 `camera-agent.env`，只改写着「（大王が自分で貼る）」的几行：

| 行 | 填什么 |
|---|---|
| `CAMERA_NVR_PASSWORD` | 录像机上**只看不改**的账号 `navi_view` 的密码（不要用管理员账号） |
| `CAMERA_VIEW_KEY` | 店内看照片用的钥匙，和服务器上的同一把（32 字以上） |
| `CAMERA_AGENT_KEY` | 店外中继用的钥匙，和服务器上的同一把（32 字以上，**和上一把不能一样**） |
| `CAMERA_NVR_PTZ_USER` / `_PASSWORD` | 只在要转云台时填；不填就不能转，其余照常 |
| `CAMERA_HOME` | 例 `2:1;6:1`（通道:预置点）。没车 5 分钟就把这几台转回预置点（员工手动转过也回）。要先填 PTZ 账号，且通道写在 GATE/WORK 里。**预置点调好并保存之前留空** |

钥匙可以在这台电脑上自己生成（PowerShell 里跑，出来一串 48 位的字母数字）：

```powershell
$b = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $_.ToString('x2') })
```

服务器那边要放同一把：由发布窗口另出问答卡安排，**钥匙不经过任何聊天窗口**。

## 4. 自检

双击 `check-camera-agent.bat`。逐项报告，哪一环不行就写哪一环：

| 项 | OK 的意思 | NG 时先看 |
|---|---|---|
| 設定 | env 读到了，各行的形式对 | 还留着「（大王が自分で貼る）」；两把钥匙一样；钥匙不够 32 字 |
| NVR | 录像机答了，账号密码对 | 网线；`navi_view` 的密码 |
| 4 号機の静止画 | 拍到一张（**不保存**） | 录像机上 4 号摄像头是否在线 |
| 店外からの中継 | 服务器认这把 `CAMERA_AGENT_KEY` | 403＝钥匙和服务器不一样；404＝服务器还没发这一版 |
| 置き場の盤の空き | 硬盘空间够 | 清理硬盘 |

最后一行 `RESULT: ALL OK` 才算过。自检**不改**录像机，**不存**照片，也**不会**抢走服务器正在等的命令。

## 5. 开机自动起（登录 Windows 后自动起）

```powershell
$u = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$a = New-ScheduledTaskAction -Execute conhost.exe -Argument '--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\RecycleNavi\camera-agent\run-camera-agent.ps1'
$t = New-ScheduledTaskTrigger -AtLogOn -User $u
$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit 0
$p = New-ScheduledTaskPrincipal -UserId $u -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName RecycleNaviCamera -Action $a -Trigger $t -Settings $s -Principal $p
Start-ScheduledTask -TaskName RecycleNaviCamera
```

（和大秤一样的登记方式：不用管理员，不留窗口。2026-11-07 在这台电脑上对大秤实测过。）

确认 `C:\RecycleNavi\camera-agent\camera-agent.log` 里有 `起動` 和 `店外からの中継: … へ外向きに繋ぎます`。这个日志可以随时删。

⚠️ Windows 第一次起时可能弹「防火墙是否允许 Python」：选**专用网络**允许（店内电脑要从 8790 口看照片）。

停掉：

```powershell
schtasks /End /TN RecycleNaviCamera
powershell -NoProfile -ExecutionPolicy Bypass -File C:\RecycleNavi\camera-agent\run-camera-agent.ps1 -StopRunning
schtasks /Delete /TN RecycleNaviCamera /F
```

## 6. 装好之后窗口做的第一件事

经服务器发 `READ_CONFIG`（Snap / Encode，4 号）**只读**录像机的抓图设置，看能不能出 4K。
能的话再出问答卡问大王要不要改（改就推翻了「不改录像机抓图设置」的旧裁定，所以必须先问）。

## 7. 来车照片（裁定 262：照片传服务器，在服务器上读车牌）

这一步可以和上面一起装，也可以以后再装。**装了也不会读车牌**：读车牌的开关在服务器上（`app.yard.read.enabled`，现在是关的），开之前车牌窗会先出月费卡给大王。

它做的事：
- 入口（4 号机）：框里有车开进来，就从 4K 画面里**原尺寸**切出框里的部分，拍 2 张。
- 大秤（2 号机）：框里的车停稳 3 秒以上，并且和车开进来之前的画面不一样，就拍 2 张。车停着拍，照片不糊。
- 每张 ≤1MB，另附一张 ≤24KB 的小图，送到服务器的 `/yard-agent/events`。这台电脑上留 30 天（`photos\yard\日期\`），盘不够就不留，照片照样送。
- 连拍（`CAMERA_YARD_BURST`，例 `2:10;6:4;7:4`）：写了的大秤摄像头，车一上秤就按秒数连拍，不等车停，每次 1 张，车走了就停。没写的照旧。
- 每台每小时最多拍 40 次（`CAMERA_YARD_MAX_PER_HOUR`；连拍的摄像头是「张数 × 20 台车」），超过的就不拍了，用来封顶费用。
- 不经过开发用的 Mac。

装法：

1. 装 ffmpeg（大王 11-11 卡答「确认，装 ffmpeg」）。PowerShell 里运行 `winget install --id Gyan.FFmpeg -e`；装完**重开** PowerShell，运行 `ffmpeg -version`，有版本号就算装好了。
   没有 winget 的话，从 ffmpeg.org 的 Windows 下载页取 gyan.dev 的 release 版，解压到 `C:\RecycleNavi\ffmpeg\`，然后在 env 里写 `CAMERA_FFMPEG=C:\RecycleNavi\ffmpeg\bin\ffmpeg.exe`。
2. 在 `camera-agent.env` 里填 `CAMERA_YARD_URL`（`https://api.recycle-navi.co.jp/api`）和 `CAMERA_YARD_KEY`（服务器 `YARD_AGENT_KEY` 的同一把，**大王自己贴**，和另外两把钥匙都不能一样）。
3. `CAMERA_YARD_GATE` / `CAMERA_YARD_WORK`（拍哪一块）由窗口通过店外中继拍一张 SNAPSHOT，看着画面定下来再告诉大王怎么填，**大王不用自己量**。框按画面的比例写，所以用低清的 SNAPSHOT 也能定。
4. 双击 `check-camera-agent.bat`，多出两种行：
   - 「来車写真 GATE 4 号機 … KB」：ffmpeg 从 4K 切到了框里的部分（**不存也不送**）。NG 时先看 ffmpeg 有没有装好、`navi_view` 能不能取 RTSP。
   - 「来車写真の送り先」：服务器认这把 `CAMERA_YARD_KEY`。试的时候发的是一个空的事件，服务器会以「缺照片」拒收，**什么都不会存**。
5. `schtasks /End /TN RecycleNaviCamera` 然后 `schtasks /Run /TN RecycleNaviCamera` 重启代理，日志里要有 `来車写真: … へ送ります`。

⚠️ 4 号机是云台机。转到预置点 1 以外的位置，入口的框就对不上了，转回预置点 1 就好。

⚠️ ffmpeg 取录像机画面时，网址里带着 `navi_view` 的密码，所以**这台电脑上**打开任务管理器的「详细信息」并显示「命令行」列，就能看到这个密码（日志和服务器上看不到，代理写日志前会先抹掉）。`navi_view` 只能看画面、不能改设置，所以影响有限；但别给外人用这台电脑的管理员账号。哪天怀疑密码泄露了，在录像机上改掉 `navi_view` 的密码，再把 env 里的 `CAMERA_NVR_PASSWORD` 改成新的就行。

副码流如果 20 秒没出画面（断网、录像机重启、画面卡住），代理会自己断开，10 秒后重连，不用人管。

## 还没验证（第一次走时看）

- **来车照片**：录像机的 RTSP（554 口）认不认 `navi_view`；乐橙机 4K 主码流用 ffmpeg 拉的实际速度；事务所电脑同时解码 2 路副码流的 CPU 负担；入口、大秤两个触发条件用真车跑出来的次数（上一辆车离开时也可能在大秤拍一次空秤，次数要看真车数据）。

- 只看不改的账号 `navi_view` 能不能读设置表（录像机可能只给管理员读）。读不了就只能看画面，4K 的事另想。
- 服务器前面的 nginx 收不收得下 3MB 左右的 4K 图（DEPLOY.md 写的是 10M，实机没核；收不下会报 413）。
- 服务器端、这台电脑、录像机三段一起的实地联通。
- 重启电脑后能不能自己起（大秤也还没在重启后看过）。

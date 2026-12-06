; 店舗アプリの安装包（Inno Setup 6・第 2 期・裁定 269〔仮番〕）。
; 🔴 管理者は要らない（利用者ごとに入れる）。サインインした時に「スタートアップ」から窓なしで起きる（大王 2026-11-13「1」）。
; 鍵と記録は %LOCALAPPDATA%\RecycleNavi\StoreApp に置く（プログラムとは別＝入れ直しても消えない）。
; 署名の証書（裁定③・第 2 期で買う）が届いたら [Setup] の SignTool を有効にする。
#ifndef AppVersion
  #define AppVersion "0.2.0"
#endif
#ifndef StageDir
  #define StageDir "..\build\stage"
#endif

[Setup]
AppId={{6B7C3F7E-4E5B-4C8E-9C4A-1F2E3D4C5B6A}
AppName=リサイクルナビ 店舗アプリ
AppVersion={#AppVersion}
AppPublisher=リサイクルナビ
DefaultDirName={localappdata}\Programs\RecycleNavi\StoreApp
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\build
OutputBaseFilename=RecycleNavi-StoreApp-{#AppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=no
; SignTool=recyclenavi $f

[Languages]
Name: "japanese"; MessagesFile: "compiler:Languages\Japanese.isl"

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[INI]
Filename: "{userdesktop}\店舗アプリ（状態を見る）.url"; Section: "InternetShortcut"; Key: "URL"; String: "http://127.0.0.1:47820/"

[Icons]
Name: "{userstartup}\RecycleNavi StoreApp"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\start-store-app.vbs"""; WorkingDir: "{app}"

[Run]
Filename: "{sys}\wscript.exe"; Parameters: """{app}\start-store-app.vbs"""; WorkingDir: "{app}"; Flags: nowait postinstall skipifsilent; Description: "店舗アプリを起動する（登録の画面が開きます）"

[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\stop-store-app.ps1"" -AppDir ""{app}"""; Flags: runhidden; RunOnceId: "StopStoreApp"

[UninstallDelete]
Type: files; Name: "{userdesktop}\店舗アプリ（状態を見る）.url"

#requires -Version 5.1
<#
.SYNOPSIS
  install-windows.ps1 の取り消し。

.DESCRIPTION
  サービス登録／タスク登録の**両方**を試して、在るほうを消す。
  ⚠️ `.env` は**消さない**。共有鍵が入っているので、消したつもりで残るより、
     残っていることを知らせて人が確実に始末するほうが安全。
#>
[CmdletBinding()]
param(
  [string]$ServiceName = 'RecycleNaviScanner',
  [string]$InstallDir = ''
)

$ErrorActionPreference = 'Continue'

# ⚠️ PowerShell 5.1 では param の既定値の中で $PSScriptRoot が空になる（2026-10-13 事務所 PC 実測:
#    「Split-Path : Cannot bind argument to parameter 'Path' because it is an empty string」で install-windows.ps1 の登録が止まった）。
#    設置先の既定は本体で求める（scripts\ の 1 つ上）。
if ([string]::IsNullOrWhiteSpace($InstallDir)) { $InstallDir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path) }

$nssm = Get-Command nssm.exe -ErrorAction SilentlyContinue
if ($null -ne $nssm) {
  Write-Host "サービス $ServiceName を停止・削除します…"
  & nssm stop $ServiceName
  & nssm remove $ServiceName confirm
}

Write-Host "タスク $ServiceName を削除します（無ければ無視されます）…"
schtasks /Delete /TN $ServiceName /F 2>$null

Write-Host ''
Write-Host '削除しました。'
Write-Host ''
Write-Host '🔴 やり残しが1つあります:'
Write-Host "   $InstallDir\.env に共有鍵（SCANNER_AGENT_KEY）が残っています。"
Write-Host '   この PC を手放す・別の人に渡す場合は、ファイルを完全に削除し、'
Write-Host '   サーバー側の SCANNER_AGENT_KEY も新しい値へ入れ替えてください。'
Write-Host '   （鍵を知っていれば、LAN の外からでも代理になりすませます）'

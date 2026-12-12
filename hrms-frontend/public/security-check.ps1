<#
  HRMS security check (version 1)

  Run on the Windows PC being audited, during the remote session:
    right-click this file > Run with PowerShell
  If Windows blocks it, open PowerShell and run:
    powershell -ExecutionPolicy Bypass -File "$HOME\Downloads\security-check.ps1"
  Run it "as administrator" too if you can - BitLocker is only readable that way.

  It only READS settings and changes nothing. It writes one report file to the Desktop:
    HRMS-security-check-<computer name>.json
  Attach that file to the machine's audit in HRMS (Security Audits > Audit > Check script report).
#>

$ErrorActionPreference = 'SilentlyContinue'
$report = [ordered]@{ tool = 'hrms-security-check'; version = 1; at = (Get-Date).ToUniversalTime().ToString('o') }
$report.computerName = $env:COMPUTERNAME
$report.user = "$env:USERDOMAIN\$env:USERNAME"
$report.isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$os = Get-CimInstance Win32_OperatingSystem
$report.os = [ordered]@{ caption = "$($os.Caption)"; build = "$($os.BuildNumber)" }
$report.serial = "$((Get-CimInstance Win32_BIOS).SerialNumber)".Trim()
Write-Host "HRMS security check on $($report.computerName) - reading settings, this can take a minute..."

# 1. Windows updates: the last one installed (not antivirus definitions) and how many are waiting
$last = $null; $pending = $null
try {
  $session = New-Object -ComObject Microsoft.Update.Session
  $searcher = $session.CreateUpdateSearcher()
  $total = $searcher.GetTotalHistoryCount()
  if ($total -gt 0) {
    $hist = $searcher.QueryHistory(0, [Math]::Min(200, $total)) | Where-Object { $_.ResultCode -eq 2 -and $_.Title -notmatch 'Definition|Security Intelligence' }
    $last = ($hist | Sort-Object Date -Descending | Select-Object -First 1).Date
  }
  Write-Host "  looking for waiting updates..."
  $pending = $searcher.Search("IsInstalled=0 and IsHidden=0 and Type='Software'").Updates.Count
} catch { }
if (-not $last) {
  $hf = Get-HotFix | Where-Object { $_.InstalledOn } | Sort-Object InstalledOn -Descending | Select-Object -First 1
  if ($hf) { $last = $hf.InstalledOn }
}
$days = $null
if ($last) { $days = [int]((Get-Date) - [datetime]$last).TotalDays }
$report.updates = [ordered]@{ lastInstalled = $(if ($last) { ([datetime]$last).ToString('yyyy-MM-dd') } else { $null }); daysSince = $days; pending = $pending }

# 2. Antivirus: what Windows Security Center knows, plus Microsoft Defender itself
$products = @()
foreach ($p in (Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct)) {
  $hex = '{0:X6}' -f [int]$p.productState
  $products += [ordered]@{ name = "$($p.displayName)"; enabled = @('10', '11') -contains $hex.Substring(2, 2); upToDate = $hex.Substring(4, 2) -eq '00' }
}
$mp = Get-MpComputerStatus
$defender = [ordered]@{ enabled = $null; realTime = $null; signatureAgeDays = $null }
if ($mp) { $defender = [ordered]@{ enabled = [bool]$mp.AntivirusEnabled; realTime = [bool]$mp.RealTimeProtectionEnabled; signatureAgeDays = [int]$mp.AntivirusSignatureAge } }
$report.antivirus = [ordered]@{ products = $products; defender = $defender }

# 3. Firewall, per network type
$report.firewall = [ordered]@{ profiles = @(Get-NetFirewallProfile | ForEach-Object { [ordered]@{ name = "$($_.Name)"; enabled = ("$($_.Enabled)" -eq 'True') } }) }

# 4. Screen lock: the machine's inactivity limit, or a password-protected screen saver (user or policy)
$policySeconds = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System').InactivityTimeoutSecs
$desk = Get-ItemProperty 'HKCU:\Control Panel\Desktop'
$pol = Get-ItemProperty 'HKCU:\Software\Policies\Microsoft\Windows\Control Panel\Desktop'
$active = if ($pol.ScreenSaveActive) { $pol.ScreenSaveActive } else { $desk.ScreenSaveActive }
$secure = if ($pol.ScreenSaverIsSecure) { $pol.ScreenSaverIsSecure } else { $desk.ScreenSaverIsSecure }
$timeout = if ($pol.ScreenSaveTimeOut) { $pol.ScreenSaveTimeOut } else { $desk.ScreenSaveTimeOut }
$report.screenLock = [ordered]@{
  timeoutSeconds = $(if ("$active" -eq '1' -and $timeout) { [int]$timeout } else { $null })
  secure = ("$active" -eq '1' -and "$secure" -eq '1')
  policySeconds = $(if ($policySeconds) { [int]$policySeconds } else { $null })
}

# 5. Who is an administrator on this PC
$admins = @()
try { $admins = @(Get-LocalGroupMember -SID 'S-1-5-32-544' -ErrorAction Stop | ForEach-Object { "$($_.Name)" }) } catch {
  try {
    $group = (New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-544').Translate([Security.Principal.NTAccount]).Value.Split('\')[1]
    $admins = @(([ADSI]"WinNT://./$group,group").Invoke('Members') | ForEach-Object { $_.GetType().InvokeMember('Name', 'GetProperty', $null, $_, $null) })
  } catch { }
}
$report.admins = $admins

# 6. Installed programs
$keys = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
$report.software = @(Get-ItemProperty $keys | Where-Object { $_.DisplayName -and $_.SystemComponent -ne 1 } | ForEach-Object { "$($_.DisplayName)".Trim() } | Sort-Object -Unique)

# 7. BitLocker on C: (exact as administrator; otherwise what Explorer shows)
$bl = 'Unknown'
if ($report.isAdmin) {
  $v = Get-BitLockerVolume -MountPoint 'C:'
  if ($v) { $bl = "$($v.ProtectionStatus)" }
}
if ($bl -ne 'On' -and $bl -ne 'Off') {
  $x = (New-Object -ComObject Shell.Application).NameSpace('C:').Self.ExtendedProperty('System.Volume.BitLockerProtection')
  if (@(1, 3, 6) -contains $x) { $bl = 'On' } elseif (@(2, 5) -contains $x) { $bl = 'Off' }
}
$report.bitlocker = [ordered]@{ status = $bl; needsAdmin = (-not $report.isAdmin -and $bl -eq 'Unknown') }

# 8. USB storage blocked?
$usbStart = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\USBSTOR').Start
$denyAll = (Get-ItemProperty 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\RemovableStorageDevices').Deny_All
$report.usbStorage = [ordered]@{ blocked = $(if ($usbStart -eq 4 -or $denyAll -eq 1) { $true } elseif ($null -ne $usbStart) { $false } else { $null }) }

# Write the report
$desktop = [Environment]::GetFolderPath('Desktop')
$file = Join-Path $desktop ("HRMS-security-check-" + $env:COMPUTERNAME + ".json")
$report | ConvertTo-Json -Depth 6 | Set-Content -Path $file -Encoding UTF8
Write-Host ""
Write-Host "Serial number : $($report.serial)"
Write-Host "Last update   : $($report.updates.lastInstalled)  (waiting: $($report.updates.pending))"
Write-Host "Firewall      : $(($report.firewall.profiles | ForEach-Object { $_.name + '=' + $_.enabled }) -join ', ')"
Write-Host "BitLocker C:  : $bl"
Write-Host "Admins        : $($admins -join ', ')"
Write-Host ""
Write-Host "Report saved: $file"
Write-Host "Attach it to this machine's audit in HRMS."
Read-Host "Press Enter to close"

param(
  [string]$BaseUrl = 'http://127.0.0.1:3000',
  [string]$EventCode = 'EVT-DEMO-001',
  [string]$StudentId = 'SV001',
  [double]$Latitude = 10.7769,
  [double]$Longitude = 106.7009
)

$ErrorActionPreference = 'Stop'

function Invoke-Json {
  param(
    [string]$Method,
    [string]$Url,
    [object]$Body,
    [Microsoft.PowerShell.Commands.WebRequestSession]$Session
  )

  if ($null -ne $Body) {
    $json = $Body | ConvertTo-Json -Depth 10
    return Invoke-RestMethod -Method $Method -Uri $Url -ContentType 'application/json' -Body $json -WebSession $Session
  }

  return Invoke-RestMethod -Method $Method -Uri $Url -WebSession $Session
}

Write-Host '== Step 1: Health check =='
$health = Invoke-Json -Method GET -Url "$BaseUrl/api/health"
$health | ConvertTo-Json -Depth 10

if (-not $health.ok) {
  throw 'Health check failed. Please verify .env and Supabase connection.'
}

Write-Host '== Step 2: Admin login + fetch events =='
$adminSession = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$adminLogin = Invoke-Json -Method POST -Url "$BaseUrl/api/auth/login" -Body @{ username = 'admin'; password = 'check123' } -Session $adminSession
$events = Invoke-Json -Method GET -Url "$BaseUrl/api/admin/events" -Session $adminSession

if (-not $events.events -or $events.events.Count -eq 0) {
  throw 'No events returned from /api/admin/events'
}

$event = $events.events | Where-Object { $_.code -eq $EventCode } | Select-Object -First 1
if (-not $event) {
  $event = $events.events[0]
}

Write-Host "Selected event: $($event.code) ($($event.id))"

Write-Host '== Step 3: Student resolve event + issue token =='
$resolved = Invoke-Json -Method POST -Url "$BaseUrl/api/student/resolve-event" -Body @{ code = $event.code; latitude = $Latitude; longitude = $Longitude }

Write-Host '== Step 4: Organizer login + check-in =='
$orgSession = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$orgLogin = Invoke-Json -Method POST -Url "$BaseUrl/api/auth/login" -Body @{ username = 'tochuc'; password = 'check123' } -Session $orgSession
$tokenPayload = Invoke-Json -Method POST -Url "$BaseUrl/api/student/tokens" -Body @{ eventCode = $event.code; studentId = $StudentId }

if (-not $tokenPayload.token) {
  throw 'Token generation failed: missing token in response.'
}

$checkIn = Invoke-Json -Method POST -Url "$BaseUrl/api/organizer/check-in" -Body @{ eventId = $event.id; token = $tokenPayload.token } -Session $orgSession

Write-Host '== Step 5: Attendance list check =='
$attendance = Invoke-Json -Method GET -Url "$BaseUrl/api/organizer/events/$($event.id)/attendance" -Session $orgSession

$result = [pscustomobject]@{
  health = $health
  adminLogin = $adminLogin
  organizerLogin = $orgLogin
  selectedEvent = $event
  resolvedEvent = $resolved.event
  issuedTokenExpiresAt = $tokenPayload.expiresAt
  checkIn = $checkIn
  attendanceCount = @($attendance.attendance).Count
}

Write-Host '== Smoke test completed =='
$result | ConvertTo-Json -Depth 10

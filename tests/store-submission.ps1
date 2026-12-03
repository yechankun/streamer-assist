$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../scripts/store-draft-backup.ps1')
. (Join-Path $PSScriptRoot '../scripts/store-upload-assets.ps1')
$fixtureBase = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../.dev'))
$fixtureRoot = Join-Path $fixtureBase ('store-submission-test-' + [Guid]::NewGuid().ToString('N'))
$originalEnvironment = @{}
$gallery = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '../docs/store-portal-fields.json') -Raw | ConvertFrom-Json).screenshots
foreach ($name in @('GITHUB_ACTIONS','RUNNER_ENVIRONMENT','MSSTORE_PRODUCT_ID','MSIX_IDENTITY_NAME','MSIX_PUBLISHER',
    'MSSTORE_TENANT_ID','MSSTORE_CLIENT_ID','MSSTORE_CLIENT_SECRET')) {
  $originalEnvironment[$name] = [Environment]::GetEnvironmentVariable($name)
}
function New-TestSubmission {
  $submission = [pscustomobject]@{
    id = if (($global:StoreSubmissionTestState.retry -or $global:StoreSubmissionTestState.recover) -and $global:StoreSubmissionTestState.deleted) { '456' } else { '123' }; status = 'PendingCommit'; applicationCategory = 'NotSet'
    pricing = [pscustomobject]@{ priceId = 'Free'; isAdvancedPricingModel = $true }
    visibility = 'Public'; targetPublishMode = 'Immediate'; targetPublishDate = '1601-01-01T00:00:00Z'
    allowTargetFutureDeviceFamilies = [pscustomobject]@{ Desktop = if ($global:StoreSubmissionTestState.resume) { $false } else { $null }; Mobile = $false }
    listings = [pscustomobject]@{}; applicationPackages = @(); notesForCertification = ''; trailers = @()
  }
  $state = $global:StoreSubmissionTestState
  if ($state.savedManual) { $submission.targetPublishMode = 'Manual' }
  if ($state.longUserNotes) { $submission.notesForCertification = 'x' * 4000 }
  if ($state.published) { $submission.applicationCategory = 'UtilitiesAndTools'; $submission.notesForCertification = "Streamer-Assist v0.3.0 old walkthrough`nSupport: https://github.com/yechankun/streamer-assist/issues`nPublisher custom note" }
  if ($state.published -and $state.longManagedNotes) {
    $publisherNote = if ($state.withoutPublisherNote) { '' } else { "`nPublisher custom note" }
    $submission.notesForCertification = "`r`n `r`nStreamer-Assist v0.4.1 old walkthrough " + ('x' * 3800) + "`nSupport: https://github.com/yechankun/streamer-assist/issues" + $publisherNote
  }
  if ($state.published) {
    foreach ($language in @('ko-kr','en-us')) {
      $images = @(
        [pscustomobject]@{id='old-screen'; fileName='old/portal-screen.png'; imageType='Screenshot'; fileStatus='Uploaded'}
        [pscustomobject]@{id='old-icon'; fileName='old/portal-logo.png'; imageType='Icon'; fileStatus='Uploaded'}
      )
      $submission.listings | Add-Member -NotePropertyName $language -NotePropertyValue ([pscustomobject]@{baseListing=[pscustomobject]@{images=$images}})
    }
  }
  if ($state.publisherPrefix) { $submission.notesForCertification = "Publisher original note`n`n" + $submission.notesForCertification.Trim() }
  if ($state.pendingTarget -or $state.publishedTarget) { $submission.applicationPackages=@([pscustomobject]@{fileName='test.msix';version='1.1.0.0';fileStatus='Uploaded'}) }
  if ($state.pendingOld) {
    $submission.applicationPackages = @(
      [pscustomobject]@{ fileName='Streamer-Assist-0.4.11-x64.msix'; fileStatus='PendingUpload' },
      [pscustomobject]@{ fileName='unrelated-arm64.msix'; fileStatus='Uploaded' })
  }
  if ($state.unknownPending) { $submission.applicationPackages = @([pscustomobject]@{ fileName='unknown-arm64.msix'; fileStatus='PendingUpload' }) }
  if ($state.previousImages) {
    foreach ($language in @('ko-kr','en-us')) {
      $fileName = if ($state.sameImage) { $expectedScreens[$gallery[0].name] } else { 'Images/1.1.0.0-' + $gallery[0].name + '.png' }
      $submission.listings.$language.baseListing.images += [pscustomobject]@{ id='same-version-old'; fileName=$fileName; fileStatus='Uploaded'; imageType='Screenshot'; description='Old caption' }
    }
  }
  if ($state.retry -and !$state.deleted) {
    $submission.status = 'CommitFailed'
    $submission.notesForCertification = 'Synthetic review notes'
    $submission.applicationCategory = 'UtilitiesAndTools'
    $submission.applicationPackages = @([pscustomobject]@{ fileName = 'test.msix'; fileStatus = 'PendingUpload' })
    foreach ($locale in $state.listingData.PSObject.Properties) {
      $images = @(@('home-dark','home-light','timeline','viewer-raffle','live-poll','donation-vote','roulette','settings') |
        ForEach-Object { [pscustomobject]@{ fileName = 'Images/' + $_ + '.png'; imageType = 'Screenshot' } }) +
        @([pscustomobject]@{ fileName = 'Images/icon-300.png'; imageType = 'Icon' })
      $description = if ($state.unknownContent) { 'Unrecognized modified content' } else { $locale.Value.description }
      $submission.listings | Add-Member -NotePropertyName $locale.Name -NotePropertyValue ([pscustomobject]@{
        baseListing = [pscustomobject]@{ title = 'Test App'; description = $description; images = $images }
      })
    }
    $submission | Add-Member -NotePropertyName fileUploadUrl -NotePropertyValue ('https://test.blob.core.windows.net/?sig=' + [Guid]::NewGuid().ToString('N'))
  }
  return $submission
}
function Throw-StoreFixtureError([int]$Code, [string]$Message) {
  $exception = [Exception]::new('Synthetic Store error')
  $exception | Add-Member -NotePropertyName Response -NotePropertyValue ([pscustomobject]@{StatusCode=$Code})
  $record = [Management.Automation.ErrorRecord]::new($exception, 'SyntheticStoreError', [Management.Automation.ErrorCategory]::InvalidOperation, $null)
  $record.ErrorDetails = [Management.Automation.ErrorDetails]::new(([pscustomobject]@{message=$Message} | ConvertTo-Json))
  throw $record
}
function Invoke-RestMethod {
  param([string]$Method, [uri]$Uri, $Headers, [string]$ContentType, $Body, [int]$TimeoutSec)
  $state = $global:StoreSubmissionTestState
  $appUrl = 'https://manage.devcenter.microsoft.com/v1.0/my/applications/9PKRWHZ2CWBG'
  if ($Uri.AbsoluteUri -eq 'https://login.microsoftonline.com/test-tenant/oauth2/token' -and $Method -eq 'Post') {
    return [pscustomobject]@{ access_token = 'synthetic-test-token' }
  }
  if ($Headers.Authorization -ne 'Bearer synthetic-test-token') { throw 'Unexpected mock credentials.' }
  if ($Uri.AbsoluteUri -eq $appUrl -and $Method -eq 'Get') {
    # The API omits pendingApplicationSubmission entirely when there is no draft.
    $app = [pscustomobject]@{ id = '9PKRWHZ2CWBG'; packageIdentityName = 'Test.Identity'; publisherName = 'CN=Test'; primaryName = 'Test App' }
    if ($state.published) { $app | Add-Member -NotePropertyName lastPublishedApplicationSubmission -NotePropertyValue ([pscustomobject]@{ id = '99' }) }
    if ($state.created) { $app | Add-Member -NotePropertyName pendingApplicationSubmission -NotePropertyValue ([pscustomobject]@{ id = if ($state.recover -and $state.deleted) { '456' } else { '123' } }) }
    elseif ($state.resume -and !$state.deleted) { $app | Add-Member -NotePropertyName pendingApplicationSubmission -NotePropertyValue ([pscustomobject]@{ id = '123' }) }
    return $app
  }
  if ($Uri.AbsoluteUri -eq ($appUrl + '/submissions') -and $Method -eq 'Post') {
    if (($state.resume -and !$state.deleted) -or $state.created -or $null -ne $Body -or $ContentType -ne 'application/json') { throw 'Unexpected draft creation.' }
    $state.created = $true
    return New-TestSubmission
  }
  if ($state.published -and $Uri.AbsoluteUri -eq ($appUrl + '/submissions/99') -and $Method -eq 'Get') {
    $published = New-TestSubmission; $published.id = '99'; $published.status = 'Published'
    if ($state.pendingTarget -and !$state.publishedTarget) { $published.applicationPackages=@() }
    if ($state.differentBaseline) { $published.notesForCertification = 'Different published notes' }
    return $published
  }
  if ($state.published -and $Uri.AbsoluteUri -eq ($appUrl + '/submissions/99/status') -and $Method -eq 'Get') {
    return [pscustomobject]@{ status = 'Published'; statusDetails = [pscustomobject]@{ errors = @(); warnings = @() } }
  }
  $currentId = if (($state.retry -or $state.recover) -and $state.deleted) { '456' } else { '123' }
  if ($Uri.AbsoluteUri -eq ($appUrl + ('/submissions/' + $currentId)) -and $Method -eq 'Get') {
    $state.draftReads++
    $draft = New-TestSubmission
    if ($state.concurrent -and $state.draftReads -gt 1) {
      $draft.targetPublishMode = 'Manual'; $draft.notesForCertification = 'Concurrent publisher note'
    }
    return $draft
  }
  if ($Uri.AbsoluteUri -eq ($appUrl + '/submissions/' + $currentId + '/status') -and $Method -eq 'Get') {
    return [pscustomobject]@{
      status = if ($state.inReview) { 'Certification' } elseif ($state.retry -and !$state.deleted) { 'CommitFailed' } elseif ($state.failCommit -and $state.committed) { 'CommitFailed' } elseif ($state.committed) { 'PreProcessing' } else { 'PendingCommit' }
      statusDetails = [pscustomobject]@{ errors = if ($state.retry -and !$state.deleted) {
        @([pscustomobject]@{ code = 'InvalidParameterValue'; details = 'This package uses a display name that you have not reserved: Old name' })
      } elseif ($state.failCommit -and $state.committed) {
        @([pscustomobject]@{ code = 'InvalidParameterValue'; details = 'Synthetic validation error synthetic-secret synthetic-test-token person@example.invalid https://example.invalid/?sig=secret 12345678901234' })
      } else { @() } }
    }
  }
  if ($Uri.AbsoluteUri -eq ($appUrl + '/submissions/' + $currentId) -and $Method -eq 'Put') {
    if ($state.recover -and !$state.deleted) {
      $code = if ($state.errorCode) { $state.errorCode } else { 409 }
      $message = if ($state.genericConflict) { 'Other conflict' } else { "Cannot update the submission because it is in the state 'None'." }
      Throw-StoreFixtureError $code $message
    }
    $payload = [Text.Encoding]::UTF8.GetString($Body) | ConvertFrom-Json
    if ($state.published -and (($payload.notesForCertification -notlike '*Publisher custom note*' -and !$state.withoutPublisherNote) -or $payload.notesForCertification -like '*old walkthrough*')) { throw 'Published update did not replace managed review notes while retaining publisher notes.' }
    if ($state.withoutPublisherNote -and $payload.notesForCertification -cne 'Synthetic review notes') { throw 'Replacing a managed walkthrough added empty leading lines.' }
    if ($state.publisherPrefix -and $payload.notesForCertification -notlike '*Publisher original note*') { throw 'Publisher notes before the managed walkthrough were removed.' }
    if ($payload.applicationCategory -ne 'UtilitiesAndTools' -or $payload.pricing.priceId -ne 'Free' -or $payload.visibility -ne 'Public') { throw 'Original public settings were not restored.' }
    if ($payload.PSObject.Properties['id'] -or $payload.PSObject.Properties['status'] -or $payload.pricing.PSObject.Properties['isAdvancedPricingModel']) { throw 'Read-only data was sent to Store.' }
    $expectedPackageCount = if ($state.pendingOld) { 2 } else { 1 }
    if (@($payload.listings.PSObject.Properties).Count -ne 2 -or @($payload.applicationPackages).Count -ne $expectedPackageCount) { throw 'Incomplete listing/package payload.' }
    if ($state.pendingOld -and (@($payload.applicationPackages | Where-Object { $_.fileStatus -eq 'PendingUpload' }).Count -ne 1 -or @($payload.applicationPackages | Where-Object { $_.fileName -eq 'unrelated-arm64.msix' -and $_.fileStatus -eq 'Uploaded' }).Count -ne 1)) { throw 'Superseded pending package or unrelated architecture was not handled correctly.' }
    if ($state.savedManual -and $payload.targetPublishMode -ne 'Manual') { throw 'Saved Manual publication changed.' }
    foreach ($language in @('ko-kr','en-us')) {
      $images = $payload.listings.$language.baseListing.images
      $activeScreens = @($images | Where-Object { $_.imageType -eq 'Screenshot' -and $_.fileStatus -ne 'PendingDelete' })
      if ($activeScreens.Count -ne $gallery.Count) { throw 'Incorrect gallery size.' }
      for ($i=0; $i -lt $gallery.Count; $i++) {
        $screen = $gallery[$i]
        $expectedStatus = if ($state.sameImage -and $i -eq 0) { 'Uploaded' } else { 'PendingUpload' }
        if ($activeScreens[$i].fileName -ne $expectedScreens[$screen.name] -or $activeScreens[$i].fileStatus -ne $expectedStatus -or $activeScreens[$i].description -cne $screen.$language) { throw 'Incorrect screenshot asset or localized caption.' }
      }
      if ($state.published -and (!@($images | Where-Object { $_.id -eq 'old-icon' -and $_.fileStatus -eq 'Uploaded' }).Count -or !@($images | Where-Object { $_.id -eq 'old-screen' -and $_.fileStatus -eq 'PendingDelete' }).Count)) { throw 'Store screenshot replacement must retire the old screenshot and preserve the logo.' }
      if ($state.previousImages -and !$state.sameImage -and @($images | Where-Object { $_.id -eq 'same-version-old' -and $_.fileStatus -eq 'PendingDelete' }).Count -ne 1) { throw 'Same-version old screenshot was not retired.' }
    }
    foreach ($obsolete in @('privacyPolicy','supportContact','websiteUrl')) {
      if ($payload.listings.'en-us'.baseListing.PSObject.Properties[$obsolete]) { throw 'Obsolete listing fields cannot establish Properties completion.' }
    }
    foreach ($family in @('Desktop', 'Mobile', 'Xbox', 'Holographic')) {
      if ($payload.allowTargetFutureDeviceFamilies.$family -isnot [bool]) { throw 'A required device family flag is uninitialized.' }
    }
    if ($payload.allowTargetFutureDeviceFamilies.Desktop -eq $state.resume -or $payload.allowTargetFutureDeviceFamilies.Mobile) { throw 'Desktop default or existing device flags were not preserved.' }
    $state.updated = $true
    $state.payload = $payload
    return [pscustomobject]@{ status = 'PendingCommit'; fileUploadUrl = 'https://test.blob.core.windows.net/mock-upload?sig=synthetic' }
  }
  if ($Uri.AbsoluteUri -eq ($appUrl + '/submissions/' + $currentId + '/commit') -and $Method -eq 'Post') {
    if (!$state.uploaded -or $null -ne $Body -or $ContentType -ne 'application/json') { throw 'Commit occurred before upload or used an invalid body.' }
    $state.committed = $true
    return [pscustomobject]@{ status = 'CommitStarted' }
  }
  if ($Uri.AbsoluteUri -eq ($appUrl + '/submissions/123') -and $Method -eq 'Delete') {
    if ((!$state.retry -and !$state.recover) -or $state.created -or $state.committed -or $state.unknownContent) { throw 'Unexpected draft deletion.' }
    if ($state.deleteDenied) { Throw-StoreFixtureError 400 'Submissions created in Partner Center cannot be deleted by the API.' }
    $state.deleted = $true
    return
  }
  throw 'Unexpected Store request; network calls are prohibited in this test.'
}
function Invoke-WebRequest {
  param([string]$Method, [uri]$Uri, [string]$InFile, [string]$ContentType, $Headers, [int]$TimeoutSec)
  if ($Method -ne 'Put' -or $Uri.Host -ne 'test.blob.core.windows.net' -or $Headers.'x-ms-blob-type' -ne 'BlockBlob' -or !$global:StoreSubmissionTestState.updated) {
    throw 'Unexpected upload; network calls are prohibited in this test.'
  }
  $zip = [IO.Compression.ZipFile]::OpenRead($InFile)
  try {
    if (!$zip.GetEntry('test.msix') -or !$zip.GetEntry('Images/icon-300.png') -or @($gallery | Where-Object { !$zip.GetEntry($expectedScreens[$_.name]) }).Count) {
      throw 'Upload archive does not contain the expected package and images.'
    }
    foreach ($image in $gallery) {
      $entry = $zip.GetEntry($expectedScreens[$image.name]); $stream = $entry.Open()
      try { $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)).ToLowerInvariant() } finally { $stream.Dispose() }
      if (!$entry.FullName.EndsWith('-' + $hash + '.png') -or $hash -ne (Get-FileHash -LiteralPath (Join-Path $fixtureRoot ('docs/store-assets/screenshots/' + $image.name + '.png')) -Algorithm SHA256).Hash.ToLowerInvariant()) { throw 'Submitted screenshot bytes or content-addressed name differ.' }
    }
    foreach ($resource in $global:StoreSubmissionTestState.payload.applicationPackages) {
      if ($resource.fileStatus -eq 'PendingUpload' -and !$zip.GetEntry($resource.fileName)) { throw 'Pending package missing from uploaded ZIP.' }
    }
  } finally { $zip.Dispose() }
  $global:StoreSubmissionTestState.uploaded = $true
}
function Start-Sleep { param([int]$Seconds) }
try {
  foreach ($directory in @('scripts','docs/store-assets/screenshots','release')) { [void][IO.Directory]::CreateDirectory((Join-Path $fixtureRoot $directory)) }
  foreach ($name in @('prepare-store-submission.ps1','store-draft-backup.ps1','store-response-report.ps1','store-update-state.ps1','store-upload-assets.ps1','verify-msix.ps1','verify-asar.cjs','store-config.cjs')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot ('../scripts/' + $name)) -Destination (Join-Path $fixtureRoot ('scripts/' + $name))
  }
  [ordered]@{ storeReady = $true; developmentIdentity = $false; googleConfigured = $true; productId = '9PKRWHZ2CWBG'; identityName = 'Test.Identity'; displayName = 'Test App'; publisher = 'CN=Test'; file = 'test.msix'; packageVersion = '1.1.0.0' } |
    ConvertTo-Json | Set-Content -LiteralPath (Join-Path $fixtureRoot 'release/store-package.json') -Encoding utf8
  & node (Join-Path $PSScriptRoot 'fixtures/store-package.cjs') $fixtureRoot '0.1.0' 'test.msix'
  if ($LASTEXITCODE -ne 0) { throw 'Synthetic MSIX/ASAR fixture failed.' }
  Set-Content -LiteralPath (Join-Path $fixtureRoot 'docs/certification.en.md') -Value 'Synthetic review notes'
  Set-Content -LiteralPath (Join-Path $fixtureRoot 'docs/store-review-notes.txt') -Value 'Synthetic review notes'
  Set-Content -LiteralPath (Join-Path $fixtureRoot 'docs/store-assets/icon-300.png') -Value 'synthetic image only'
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot '../docs/store-portal-fields.json') -Destination (Join-Path $fixtureRoot 'docs/store-portal-fields.json')
  foreach ($screen in $gallery.name) {
    Set-Content -LiteralPath (Join-Path $fixtureRoot ('docs/store-assets/screenshots/' + $screen + '.png')) -Value 'synthetic image only'
  }
  $expectedScreens = @{}
  foreach ($screen in $gallery.name) {
    $expectedScreens[$screen] = Get-StoreScreenshotFile -Version '1.1.0.0' -Name $screen -Path (Join-Path $fixtureRoot ('docs/store-assets/screenshots/' + $screen + '.png'))
  }
  $locales = [ordered]@{}
  foreach ($language in @('ko-kr','en-us')) {
    $locales[$language] = [ordered]@{ description = 'Synthetic description'; features = @('Test feature'); keywords = @('test'); releaseNotes = 'Test' }
  }
  $locales | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $fixtureRoot 'docs/store-listing.json') -Encoding utf8
  $draft = New-TestSubmission
  $draft.applicationCategory = 'UtilitiesAndTools'
  Save-SafeStoreDraftBackup -App ([pscustomobject]@{ id = '9PKRWHZ2CWBG' }) -Submission $draft -Path (Join-Path $fixtureRoot 'release/store-draft-backup.json')
  $env:GITHUB_ACTIONS = 'true'; $env:RUNNER_ENVIRONMENT = 'github-hosted'
  $env:MSSTORE_PRODUCT_ID = '9PKRWHZ2CWBG'; $env:MSIX_IDENTITY_NAME = 'Test.Identity'; $env:MSIX_PUBLISHER = 'CN=Test'
  $env:MSSTORE_TENANT_ID = 'test-tenant'; $env:MSSTORE_CLIENT_ID = 'synthetic-client'; $env:MSSTORE_CLIENT_SECRET = 'synthetic-secret'
  foreach ($resume in @($false, $true)) {
    $global:StoreSubmissionTestState = @{ resume = $resume; created = $false; updated = $false; uploaded = $false; committed = $false }
    if ($resume) { & (Join-Path $fixtureRoot 'scripts/prepare-store-submission.ps1') -RestorePublicSettings -Commit }
    else { & (Join-Path $fixtureRoot 'scripts/prepare-store-submission.ps1') -CreateNewDraft -Commit }
    $report = Get-Content -LiteralPath (Join-Path $fixtureRoot 'release/store-submission-action.json') -Raw | ConvertFrom-Json
    if (!$report.metadataUpdated -or !$report.filesUploaded -or !$report.commitRequested -or $report.status -ne 'PreProcessing' -or $report.newDraftCreated -eq $resume) {
      throw 'Create/resume submission did not finish correctly.'
    }
  }
  $fixtureListing = Get-Content -LiteralPath (Join-Path $fixtureRoot 'docs/store-listing.json') -Raw | ConvertFrom-Json
  $global:StoreSubmissionTestState = @{ resume = $true; retry = $true; deleted = $false; created = $false; updated = $false; uploaded = $false; committed = $false; listingData = $fixtureListing }
  & (Join-Path $fixtureRoot 'scripts/prepare-store-submission.ps1') -RestorePublicSettings -ReplaceNameFailureDraft -Commit
  $retryReport = Get-Content -LiteralPath (Join-Path $fixtureRoot 'release/store-submission-action.json') -Raw | ConvertFrom-Json
  if (!$retryReport.oldDraftDeleted -or !$retryReport.newDraftCreated -or !$retryReport.commitRequested) { throw 'Owned name-failure draft was not replaced and committed.' }
  $global:StoreSubmissionTestState = @{ resume = $true; retry = $true; unknownContent = $true; deleted = $false; created = $false; updated = $false; uploaded = $false; committed = $false; listingData = $fixtureListing }
  $foreignContentRejected = $false
  try { & (Join-Path $fixtureRoot 'scripts/prepare-store-submission.ps1') -RestorePublicSettings -ReplaceNameFailureDraft -Commit } catch { $foreignContentRejected = $true }
  if (!$foreignContentRejected -or $global:StoreSubmissionTestState.deleted -or $global:StoreSubmissionTestState.created) { throw 'Unrecognized draft content was not protected.' }
  $fixtureMetadataPath = Join-Path $fixtureRoot 'release/store-package.json'
  $badMetadata = Get-Content -LiteralPath $fixtureMetadataPath -Raw | ConvertFrom-Json
  $badMetadata.displayName = 'Unreserved name'
  $badMetadata | ConvertTo-Json | Set-Content -LiteralPath $fixtureMetadataPath -Encoding utf8
  $global:StoreSubmissionTestState = @{ resume = $false; created = $false; updated = $false; uploaded = $false; committed = $false }
  $nameRejected = $false
  try { & (Join-Path $fixtureRoot 'scripts/prepare-store-submission.ps1') -CreateNewDraft -Commit } catch { $nameRejected = $true }
  if (!$nameRejected -or $global:StoreSubmissionTestState.created -or $global:StoreSubmissionTestState.updated) { throw 'An unreserved name reached draft creation or update.' }
  $badMetadata.displayName = 'Test App'
  $badMetadata | ConvertTo-Json | Set-Content -LiteralPath $fixtureMetadataPath -Encoding utf8
  $global:StoreSubmissionTestState = @{ resume = $true; created = $false; updated = $false; uploaded = $false; committed = $false; failCommit = $true }
  $validationFailed = $false
  try { & (Join-Path $fixtureRoot 'scripts/prepare-store-submission.ps1') -RestorePublicSettings -Commit } catch { $validationFailed = $true }
  $failureReport = Get-Content -LiteralPath (Join-Path $fixtureRoot 'release/store-submission-action.json') -Raw | ConvertFrom-Json
  $safeErrors = $failureReport.errorMessages -join ' '
  if (!$validationFailed -or $failureReport.status -ne 'CommitFailed' -or $safeErrors -notlike '*Synthetic validation error*') { throw 'Commit validation details were not reported.' }
  foreach ($marker in @('synthetic-secret','synthetic-test-token','person@example.invalid','https://example.invalid','12345678901234')) {
    if ($safeErrors.Contains($marker)) { throw 'The validation report leaked a private value.' }
  }
  $global:StoreSubmissionTestState = @{ resume = $true; created = $false; updated = $false; uploaded = $false; committed = $false; longUserNotes = $true }
  $longNotesRejected = $false
  try { & (Join-Path $fixtureRoot 'scripts/prepare-store-submission.ps1') -RestorePublicSettings } catch { $longNotesRejected = $_.Exception.Message -like '*4000 characters*' }
  if (!$longNotesRejected -or $global:StoreSubmissionTestState.updated -or $global:StoreSubmissionTestState.uploaded) { throw 'Oversized existing user notes were modified or sent to Store.' }
  foreach ($resume in @($true, $false)) {
    $global:StoreSubmissionTestState = @{ published = $true; resume = $resume; created = $false; updated = $false; uploaded = $false; committed = $false }
    & (Join-Path $fixtureRoot 'scripts/prepare-store-submission.ps1') -UpdatePublished -Commit
    $state = $global:StoreSubmissionTestState
    if (!$state.updated -or !$state.uploaded -or !$state.committed -or $state.deleted -or $state.created -eq $resume) { throw 'Published app update did not preserve or create the appropriate draft.' }
  }
  foreach ($withoutPublisherNote in @($false, $true)) {
    $global:StoreSubmissionTestState = @{ published=$true; resume=$true; created=$false; updated=$false; uploaded=$false; committed=$false; longManagedNotes=$true; withoutPublisherNote=$withoutPublisherNote }
    & (Join-Path $fixtureRoot 'scripts/prepare-store-submission.ps1') -UpdatePublished -Commit
    $report = Get-Content -LiteralPath (Join-Path $fixtureRoot 'release/store-submission-action.json') -Raw | ConvertFrom-Json
    if (!$report.managedCertificationNotesReplaced -or !$report.commitRequested -or $report.preparedCertificationNoteCharacters -gt 4000 -or ($withoutPublisherNote -and $report.retainedCertificationNoteCharacters -ne 0)) { throw 'Leading whitespace or empty publisher notes prevented the owned walkthrough replacement.' }
  }
  $global:StoreSubmissionTestState = @{ published=$true; resume=$true; created=$false; updated=$false; uploaded=$false; committed=$false; longManagedNotes=$true; publisherPrefix=$true }
  & (Join-Path $fixtureRoot 'scripts/prepare-store-submission.ps1') -UpdatePublished -Commit
  $report = Get-Content -LiteralPath (Join-Path $fixtureRoot 'release/store-submission-action.json') -Raw | ConvertFrom-Json
  if (!$report.managedCertificationNotesReplaced -or !$report.commitRequested) { throw 'Publisher-prefixed managed notes could not be replaced.' }
  foreach ($case in @('publishedTarget','pendingTarget')) {
    $global:StoreSubmissionTestState = @{ published=$true; resume=$true; created=$false; deleted=$false; committed=$false; inReview=$true }
    $global:StoreSubmissionTestState[$case]=$true
    & (Join-Path $fixtureRoot 'scripts/prepare-store-submission.ps1') -UpdatePublished -RecoverUnchangedDraft -Commit
    $report = Get-Content -LiteralPath (Join-Path $fixtureRoot 'release/store-submission-action.json') -Raw | ConvertFrom-Json
    if ($report.metadataUpdated -or $report.oldDraftDeleted -or $report.commitRequested -or $global:StoreSubmissionTestState.created) { throw 'Retry created or modified an already submitted/published version.' }
    if ($case -eq 'publishedTarget' -and !$report.alreadyPublished) { throw 'Already published version was not recognized.' }
    if ($case -eq 'pendingTarget' -and !$report.alreadySubmitted) { throw 'Already submitted version was not recognized.' }
  }
  $global:StoreSubmissionTestState = @{ published=$true; resume=$true; recover=$true; created=$false; deleted=$false; committed=$false }
  & (Join-Path $fixtureRoot 'scripts/prepare-store-submission.ps1') -UpdatePublished -RecoverUnchangedDraft -Commit
  $report = Get-Content -LiteralPath (Join-Path $fixtureRoot 'release/store-submission-action.json') -Raw | ConvertFrom-Json
  if (!$report.oldDraftDeleted -or !$report.newDraftCreated -or !$report.settingsBackedUp -or !$report.commitRequested -or $report.httpStatus) { throw 'Identical blocked draft recovery failed.' }
  foreach ($case in @('deleteDenied','differentBaseline','genericConflict','serverError')) {
    $global:StoreSubmissionTestState = @{ published=$true; resume=$true; recover=$true; created=$false; deleted=$false; committed=$false }
    if ($case -eq 'serverError') { $global:StoreSubmissionTestState.errorCode=503 } else { $global:StoreSubmissionTestState[$case]=$true }
    $caught=$false
    try { & (Join-Path $fixtureRoot 'scripts/prepare-store-submission.ps1') -UpdatePublished -RecoverUnchangedDraft -Commit } catch { $caught=$true }
    $report = Get-Content -LiteralPath (Join-Path $fixtureRoot 'release/store-submission-action.json') -Raw | ConvertFrom-Json
    if (!$caught -or $report.oldDraftDeleted -or $report.commitRequested -or $global:StoreSubmissionTestState.created) { throw "Recovery did not protect the existing draft: $case" }
    if ($case -in @('deleteDenied','differentBaseline') -and $report.status -ne 'PortalActionRequired') { throw 'Portal-only draft did not expose a concrete next action.' }
  }
  foreach ($case in @('concurrent','pendingOld','previousImages','sameImage','savedManual','unknownPending')) {
    $global:StoreSubmissionTestState = @{ published=$true; resume=$true; created=$false; deleted=$false; updated=$false; uploaded=$false; committed=$false; draftReads=0 }
    $global:StoreSubmissionTestState[$case] = $true
    if ($case -eq 'sameImage') { $global:StoreSubmissionTestState.previousImages = $true }
    $blocked = $false
    try { & (Join-Path $fixtureRoot 'scripts/prepare-store-submission.ps1') -UpdatePublished -Commit } catch {
      if ($case -eq 'concurrent') { $blocked = $_.Exception.Message -like '*draft changed during preparation*' }
      elseif ($case -eq 'unknownPending') { $blocked = $_.Exception.Message -like '*pending upload without a local file*' }
      else { throw }
    }
    $state = $global:StoreSubmissionTestState
    if ($case -in @('concurrent','unknownPending')) {
      if (!$blocked -or $state.updated -or $state.uploaded -or $state.committed -or $state.deleted) { throw ('Unsafe draft mutation: ' + $case) }
    } elseif (!$state.updated -or !$state.uploaded -or !$state.committed) { throw ('Submission regression did not reach ZIP upload: ' + $case) }
    Write-Output ('PASS Store asset/draft regression: ' + $case)
  }
} finally {
  foreach ($name in $originalEnvironment.Keys) { [Environment]::SetEnvironmentVariable($name, $originalEnvironment[$name]) }
  Remove-Variable -Name StoreSubmissionTestState -Scope Global -ErrorAction SilentlyContinue
  $resolvedFixture = [IO.Path]::GetFullPath($fixtureRoot)
  if (!$resolvedFixture.StartsWith($fixtureBase + [IO.Path]::DirectorySeparatorChar + 'store-submission-test-', [StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe test cleanup path.' }
  if (Test-Path -LiteralPath $resolvedFixture) { Remove-Item -LiteralPath $resolvedFixture -Recurse -Force }
}
Write-Output 'Store create/resume flow passed with mocked requests and omitted optional API fields.'

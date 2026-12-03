# Resource names identify image bytes, so a retry cannot silently reuse an older image.
function Get-StoreScreenshotFile {
  param([string]$Version, [string]$Name, [string]$Path)
  $hash = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
  return 'Images/' + $Version + '-' + $Name + '-' + $hash + '.png'
}

function Get-StoreReplacementPackages {
  param($Packages, [string]$PackageName)
  foreach ($package in @($Packages)) {
    if (!$package -or $package.fileName -ceq $PackageName) { continue }
    $owned = $package.fileName -cmatch '^Streamer-Assist-[0-9]+\.[0-9]+\.[0-9]+-x64\.msix$'
    # An upload that has never reached Store has no server resource to delete.
    if ($owned -and $package.fileStatus -eq 'PendingUpload') { continue }
    $copy = $package | ConvertTo-Json -Depth 100 | ConvertFrom-Json
    if ($owned) { $copy.fileStatus = 'PendingDelete' }
    $copy
  }
  [pscustomobject]@{ fileName = $PackageName; fileStatus = 'PendingUpload'; minimumDirectXVersion = 'None'; minimumSystemRam = 'None' }
}

function Assert-StoreUploadFiles {
  param($Submission, [string]$Directory)
  $resources = @($Submission.applicationPackages)
  foreach ($listing in $Submission.listings.PSObject.Properties) {
    $resources += @($listing.Value.baseListing.images)
    foreach ($platform in $listing.Value.platformOverrides.PSObject.Properties) {
      $resources += @($platform.Value.images)
    }
  }
  $root = [IO.Path]::GetFullPath($Directory) + [IO.Path]::DirectorySeparatorChar
  foreach ($resource in $resources) {
    if (!$resource -or $resource.fileStatus -ne 'PendingUpload') { continue }
    $name = [string]$resource.fileName
    if ([string]::IsNullOrWhiteSpace($name) -or [IO.Path]::IsPathRooted($name)) { throw 'An upload resource has an invalid filename. No update was sent.' }
    $file = [IO.Path]::GetFullPath((Join-Path $Directory $name))
    if (!$file.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -or !(Test-Path -LiteralPath $file -PathType Leaf)) {
      throw 'The submission contains a pending upload without a local file. No update was sent.'
    }
  }
}

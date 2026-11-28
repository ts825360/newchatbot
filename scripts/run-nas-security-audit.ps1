param(
  [string]$Ref = 'HEAD',
  [ValidateSet('All', 'Source', 'Runtime')][string]$Scope = 'All'
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$sha = (git -C $root rev-parse --verify "${Ref}^{commit}").Trim()
if ($LASTEXITCODE -ne 0 -or $sha -notmatch '^[a-f0-9]{40}$') { throw 'A valid Git commit is required.' }
$id = [guid]::NewGuid().ToString('N').Substring(0, 8)
$out = (New-Item -ItemType Directory -Path (Join-Path $root ".local/security-nas/$($sha.Substring(0,12))-$id") -Force).FullName
$source = (New-Item -ItemType Directory -Path (Join-Path $out 'tracked')).FullName
$archive = Join-Path $out 'tracked.tar'
$scopeMap = @{}
$versions = @()

function Remove-AuditTree([string]$Path) {
  $actual = (Resolve-Path -LiteralPath $Path).Path
  $base = [IO.Path]::GetFullPath($out).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
  if (!$actual.StartsWith($base, [StringComparison]::OrdinalIgnoreCase)) { throw 'Unexpected cleanup path.' }
  Remove-Item -LiteralPath $actual -Recurse -Force
}

function Invoke-Scan([string]$Name, [string[]]$Arguments) {
  $old = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    & docker @Arguments *> (Join-Path $out "$Name.log")
    $scopeMap[$Name] = $LASTEXITCODE
  } finally { $ErrorActionPreference = $old }
  Write-Host "$Name exit $($scopeMap[$Name])"
}

function Image-For([string]$Tag) {
  $digest = docker image inspect --format '{{index .RepoDigests 0}}' $Tag 2>$null
  if ($LASTEXITCODE -ne 0) {
    & docker pull $Tag | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "Cannot pull $Tag" }
    $digest = docker image inspect --format '{{index .RepoDigests 0}}' $Tag
  }
  if (!$digest -or $LASTEXITCODE -ne 0) { throw "Cannot resolve $Tag" }
  $script:versions += @{ tag = $Tag; digest = [string]$digest }
  return [string]$digest
}

$mountSource = "type=bind,source=$source,target=/src,readonly"
$mountOutput = "type=bind,source=$out,target=/out"
git -C $root archive --format=tar -o $archive $sha
if ($LASTEXITCODE -ne 0) { throw 'Cannot export tracked source.' }
tar -xf $archive -C $source
if ($LASTEXITCODE -ne 0) { throw 'Cannot unpack tracked source.' }

try {
  if ($Scope -ne 'Runtime') {
    $semgrep = Image-For 'semgrep/semgrep:1.187.0'
    $gitleaks = Image-For 'ghcr.io/gitleaks/gitleaks:v8.30.1'
    $osv = Image-For 'ghcr.io/google/osv-scanner:v2.7.1'
    $trivy = Image-For 'aquasec/trivy:0.76.2'
    $run = @('run','--rm','--mount',$mountSource,'--mount',$mountOutput)
    Invoke-Scan 'semgrep' ($run + @($semgrep,'semgrep','scan','--oss-only','--metrics=off','--disable-version-check','--config','p/owasp-top-ten','--config','p/javascript','--exclude','tests','--json','--output','/out/semgrep.json','/src'))
    Invoke-Scan 'gitleaks-source' (@('run','--rm','--network','none','--mount',$mountSource,'--mount',$mountOutput,$gitleaks,'dir','--redact=100','--report-format','json','--report-path','/out/gitleaks-source.json','/src'))
    $bundle = Join-Path $out 'history.bundle'
    git -C $root bundle create $bundle --all
    if ($LASTEXITCODE -ne 0) { throw 'Git history export failed.' }
    $mirror = Join-Path $out 'history.git'
    git clone --mirror $bundle $mirror
    if ($LASTEXITCODE -ne 0) { throw 'Git history mirror failed.' }
    try {
      Invoke-Scan 'gitleaks-history' @('run','--rm','--network','none','--mount',"type=bind,source=$mirror,target=/history,readonly",'--mount',$mountOutput,$gitleaks,'git','--log-opts=--all','--redact=100','--report-format','json','--report-path','/out/gitleaks-history.json','/history')
    } finally {
      Remove-AuditTree $mirror
      Remove-Item -LiteralPath $bundle -Force
    }
    Invoke-Scan 'osv' ($run + @($osv,'scan','source','--format=json','--output-file=/out/osv.json','--lockfile=/src/pnpm-lock.yaml','--lockfile=requirements.txt:/src/requirements-transport.txt'))
    Invoke-Scan 'trivy-config' ($run + @('--mount','type=volume,source=nowchatbot_sec_audit_trivy_cache,target=/root/.cache/trivy',$trivy,'config','--format','json','--output','/out/trivy-config.json','/src'))
    Invoke-Scan 'compose-config' @('compose','--project-directory',$source,'-f',(Join-Path $source 'compose.yaml'),'config','--quiet')
  }

  if ($Scope -ne 'Source') {
    if (!$trivy) { $trivy = Image-For 'aquasec/trivy:0.76.2' }
    $zap = Image-For 'ghcr.io/zaproxy/zaproxy:2.17.0'
    $image = "nowchatbot-nas-audit:$sha"
    $label = docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' $image 2>$null
    if ($LASTEXITCODE -ne 0 -or $label -ne $sha) {
      docker build --target runtime --label "org.opencontainers.image.revision=$sha" --tag $image $source | Out-Host
      if ($LASTEXITCODE -ne 0) { throw 'Audit image build failed.' }
    }
    $imageId = docker image inspect --format '{{.Id}}' $image
    $versions += @{ tag = $image; digest = [string]$imageId }
    $imageTar = Join-Path $out 'app-image.tar'
    docker save -o $imageTar $image
    if ($LASTEXITCODE -ne 0) { throw 'Audit image export failed.' }
    try {
      Invoke-Scan 'trivy-image' @('run','--rm','--mount',$mountOutput,'--mount','type=volume,source=nowchatbot_sec_audit_trivy_cache,target=/root/.cache/trivy',$trivy,'image','--input','/out/app-image.tar','--scanners','vuln,secret','--format','json','--output','/out/trivy-image.json')
    } finally { Remove-Item -LiteralPath $imageTar -Force }

    $net = "nowchatbot-sec-audit-net-$id"
    $app = "nowchatbot-sec-audit-app-$id"
    docker network create --internal $net | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Cannot create an internal test network.' }
    try {
      docker run --detach --rm --name $app --network $net --network-alias audit-app --cap-drop ALL --security-opt no-new-privileges --tmpfs '/data:rw,uid=1000,gid=1000,mode=0700' $image | Out-Null
      if ($LASTEXITCODE -ne 0) { throw 'Cannot start isolated audit target.' }
      $ready = $false
      for ($i = 0; $i -lt 20 -and !$ready; $i++) {
        docker exec $app node -e "fetch('http://127.0.0.1:3000/api/auth/session').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
        $ready = $LASTEXITCODE -eq 0
        if (!$ready) { Start-Sleep -Seconds 1 }
      }
      if (!$ready) { throw 'Isolated audit target never became ready.' }
      Invoke-Scan 'http-headers' @('exec',$app,'node','-e',@'
(async () => {
  const checks = ["x-frame-options", "x-content-type-options", "referrer-policy", "content-security-policy", "x-powered-by"];
  for (const path of ["/login", "/workspace", "/api/auth/session", "/_next/image"]) {
    const r = await fetch("http://127.0.0.1:3000" + path, { redirect: "manual" });
    console.log(JSON.stringify({ path, status: r.status, headers: Object.fromEntries(checks.map(k => [k, r.headers.get(k)])) }));
  }
  console.log(JSON.stringify({ node: process.version, sqlite: process.versions.sqlite }));
})().catch(() => { process.exitCode = 1; });
'@)
      Invoke-Scan 'zap-baseline' @('run','--rm','--network',$net,'--mount',"type=bind,source=$out,target=/zap/wrk",$zap,'zap-baseline.py','-t','http://audit-app:3000','-m','1','-T','3','-J','zap.json','-r','zap.html')
    } finally {
      docker rm -f $app 2>$null | Out-Null
      docker network rm $net 2>$null | Out-Null
    }
  }
} finally {
  @{ commit = $sha; scope = $Scope; images = $versions; exitCodes = $scopeMap } |
    ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $out 'run.json') -Encoding utf8
  Remove-AuditTree $source
  Remove-Item -LiteralPath $archive -Force
  Write-Host "Reports: $out"
}

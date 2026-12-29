# Updates Docker Revy on the host: code, image, backup and startup verification.
# Run from any directory; the script changes to the engine folder. Guide: docs/en/docker.md.
$ErrorActionPreference = 'Stop'
$engine = Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')
Set-Location -LiteralPath $engine.Path
$env:BUILDX_NO_DEFAULT_ATTESTATIONS = '1'

# Each sentence is available in both languages; .env takes precedence, otherwise use English.
$language = 'en'
if (Test-Path -LiteralPath '.env') {
    $environmentFile = Get-Content -LiteralPath '.env' -Raw
    if ($environmentFile -cmatch '(?m)^REVY_IDIOMA=["'']?pt') { $language = 'pt' }
}

function Write-UpdateMessage([string]$Portuguese, [string]$English) {
    $message = if ($language -eq 'pt') { $Portuguese } else { $English }
    [Console]::Out.WriteLine(('{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $message))
}

function Stop-Update([string]$Portuguese, [string]$English) {
    $message = if ($language -eq 'pt') { $Portuguese } else { $English }
    [Console]::Error.WriteLine(('{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $message))
    exit 1
}

$containerOutput = docker compose ps -q revy
if ($LASTEXITCODE -ne 0) { Stop-Update 'o Docker não respondeu; nada mudou' 'Docker did not answer; nothing changed' }
$container = ($containerOutput -join [Environment]::NewLine).Trim()
if (-not $container) {
    Write-UpdateMessage 'o Revy Agents está parado; não mexi em nada' 'Revy Agents is stopped; nothing was changed'
    exit 0
}

$beforeOutput = docker inspect -f '{{.Image}}' $container
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$before = ($beforeOutput -join [Environment]::NewLine).Trim()

# The public gets the `estavel` tag, which only the owner's Release button moves (.github/workflows/release.yml). Never backwards:
# an install made from a newer main stays until the tag catches up, because the database has its migrations.
function Stop-NoCode {
    Stop-Update 'não consegui trazer o código novo; nada mudou. Se você editou arquivos do motor, veja com git status' "couldn't bring the new code; nothing changed. If you edited files in the engine, check with git status"
}
$released = git ls-remote -q origin refs/tags/estavel
if ($LASTEXITCODE -ne 0) { Stop-NoCode }
if (-not (($released -join '').Trim())) {
    Write-UpdateMessage 'ainda não há uma versão pública liberada; não mexi em nada' 'there is no public version released yet; nothing was changed'
    exit 0
}
git fetch -q --force origin tag estavel
if ($LASTEXITCODE -ne 0) { Stop-NoCode }
$head = (git rev-parse HEAD | Out-String).Trim()
$tag = (git rev-parse 'estavel^{commit}' | Out-String).Trim()
if ($head -ne $tag) {
    git merge-base --is-ancestor HEAD estavel
    if ($LASTEXITCODE -eq 0) {
        git checkout -q --detach estavel
        if ($LASTEXITCODE -ne 0) { Stop-NoCode }
    } else {
        git merge-base --is-ancestor estavel HEAD
        if ($LASTEXITCODE -ne 0) { Stop-NoCode }
        Write-UpdateMessage 'esta instalação está à frente da versão pública; ela passa a segui-la quando a versão pública chegar até aqui' 'this installation is ahead of the public version; it will follow it once the public version catches up'
    }
}

$commitOutput = git log -1 --format='%H %cI'
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$env:REVY_COMMIT = (@($commitOutput) -join ' ').Trim()

$imageOutput = docker compose config --images preparar
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$image = ($imageOutput -join [Environment]::NewLine).Trim()
if ($image -eq 'revy:local') {
    docker compose build -q
    if ($LASTEXITCODE -ne 0) { Stop-Update 'a imagem nova não montou; o Revy Agents segue na versão de antes' 'the new image did not build; Revy Agents stays on the previous version' }
} else {
    docker compose pull -q
    if ($LASTEXITCODE -ne 0) { Stop-Update 'não baixei a imagem nova; o Revy Agents segue na versão de antes' "couldn't download the new image; Revy Agents stays on the previous version" }
}
$afterOutput = docker image inspect -f '{{.Id}}' $image
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$after = ($afterOutput -join [Environment]::NewLine).Trim()

# Migrations only go forward; the existing backup is the way back.
# A broken running version cannot make a useful backup or replace the last good one.
if ($before -ne $after) {
    $healthOutput = docker inspect -f '{{.State.Health.Status}}' $container
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    $health = ($healthOutput -join [Environment]::NewLine).Trim()
    if ($health -ne 'healthy') {
        Write-UpdateMessage 'a versão de agora não está respondendo: sigo sem backup novo, e o último continua guardado' 'the current version is not answering: continuing without a new backup; the last one is still kept'
    } else {
        docker compose exec -T revy revy backup
        if ($LASTEXITCODE -ne 0) { Stop-Update 'o backup falhou, então não atualizei; o Revy Agents segue na versão de antes' 'the backup failed, so nothing was updated; Revy Agents stays on the previous version' }
    }
}

docker compose up -d --wait --wait-timeout 600
if ($LASTEXITCODE -ne 0) { Stop-Update 'o Revy Agents não ficou de pé depois da atualização; veja: docker compose logs revy' 'Revy Agents did not come up after the update; see: docker compose logs revy' }
if ($before -eq $after) {
    Write-UpdateMessage 'já estava na última versão' 'already on the latest version'
    exit 0
}

docker image rm $before *> $null
if ($LASTEXITCODE -ne 0) {
    # Another installation may still be using the old image; cleanup is best effort.
}
Write-UpdateMessage 'Revy Agents atualizado' 'Revy Agents updated'
exit 0

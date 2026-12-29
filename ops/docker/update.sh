#!/bin/sh
# Updates the Docker Revy, on the machine (not inside the container): code, image, backup and start. Works by hand or in cron:
#   30 4 * * * /engine/folder/ops/docker/update.sh >> "$HOME/revy-atualizar.log" 2>&1
# It stays outside the container on purpose: updating from inside would ask for the Docker socket. Guide: docs/docker.md.
set -eu
PATH="$PATH:/usr/local/bin" # Mac's Docker, which cron does not find
cd "$(dirname "$0")/../.."
# Without this each build comes out with another identity even with nothing new (the attestation carries the time), and Revy would restart every night.
export BUILDX_NO_DEFAULT_ATTESTATIONS=1

# Each sentence comes in both languages; the .env REVY_IDIOMA counts, as at install; without it, English.
language=en
if grep -Eq '^REVY_IDIOMA=["'"'"']?pt' .env 2> /dev/null; then language=pt; fi
speak() { if [ "$language" = pt ]; then echo "$(date '+%F %T') $1"; else echo "$(date '+%F %T') $2"; fi; }
fail() { speak "$1" "$2" >&2; exit 1; }
tell() { speak "$1" "$2"; }
# In a function: git swaps this file midway, and this way sh has already read all of it.
update() {
  container=$(docker compose ps -q revy) || fail "o Docker não respondeu; nada mudou" \
      "Docker did not answer; nothing changed"
  if [ -z "$container" ]; then tell "o Revy Agents está parado; não mexi em nada" \
      "Revy Agents is stopped; nothing was changed"; exit 0; fi
  before=$(docker inspect -f '{{.Image}}' "$container")

  # The public gets the `estavel` tag, which only the owner's Release button moves (.github/workflows/release.yml). Never backwards:
  # an install made from a newer main stays until the tag catches up, because the database has its migrations.
  nocode() { fail "não consegui trazer o código novo; nada mudou. Se você editou arquivos do motor, veja com git status" \
      "couldn't bring the new code; nothing changed. If you edited files in the engine, check with git status"; }
  released=$(git ls-remote -q origin refs/tags/estavel) || nocode
  if [ -z "$released" ]; then tell "ainda não há uma versão pública liberada; não mexi em nada" \
      "there is no public version released yet; nothing was changed"; exit 0; fi
  git fetch -q --force origin tag estavel || nocode
  if [ "$(git rev-parse HEAD)" = "$(git rev-parse 'estavel^{commit}')" ]; then :
  elif git merge-base --is-ancestor HEAD estavel; then git checkout -q --detach estavel || nocode
  elif git merge-base --is-ancestor estavel HEAD; then tell "esta instalação está à frente da versão pública; ela passa a segui-la quando a versão pública chegar até aqui" \
      "this installation is ahead of the public version; it will follow it once the public version catches up"
  else nocode; fi

  # The image keeps which version it is, for "Check now" in the dashboard.
  REVY_COMMIT=$(git log -1 --format='%H %cI'); export REVY_COMMIT

  image=$(docker compose config --images preparar)
  if [ "$image" = revy:local ]; then docker compose build -q || fail "a imagem nova não montou; o Revy Agents segue na versão de antes" \
      "the new image did not build; Revy Agents stays on the previous version"
  else docker compose pull -q || fail "não baixei a imagem nova; o Revy Agents segue na versão de antes" \
      "couldn't download the new image; Revy Agents stays on the previous version"; fi
  after=$(docker image inspect -f '{{.Id}}' "$image")

  # Database migrations only go forward: the way back is this backup.
  # With Revy broken there is nothing to keep: it would fail, or cover today's good backup.
  if [ "$before" != "$after" ] && [ "$(docker inspect -f '{{.State.Health.Status}}' "$container")" != healthy ]; then
    tell "a versão de agora não está respondendo: sigo sem backup novo, e o último continua guardado" \
      "the current version is not answering: continuing without a new backup; the last one is still kept"
  elif [ "$before" != "$after" ]; then
    docker compose exec -T revy revy backup || fail "o backup falhou, então não atualizei; o Revy Agents segue na versão de antes" \
      "the backup failed, so nothing was updated; Revy Agents stays on the previous version"
  fi
  docker compose up -d --wait --wait-timeout 600 || fail "o Revy Agents não ficou de pé depois da atualização; veja: docker compose logs revy" \
      "Revy Agents did not come up after the update; see: docker compose logs revy"
  if [ "$before" = "$after" ]; then tell "já estava na última versão" \
      "already on the latest version"; exit 0; fi
  docker image rm "$before" > /dev/null 2>&1 || true # another installation on this machine may be using it
  tell "Revy Agents atualizado" \
      "Revy Agents updated"
  exit 0
}
update

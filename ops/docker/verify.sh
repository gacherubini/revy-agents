#!/bin/sh
# Proves a freshly built image before publishing it (.github/workflows/image.yml): starts Revy from zero, in a project of its
# own, checks dashboard, agents and browser, and restores its backup into empty volumes. Deletes that project's volumes at the end.
# Uses REVY_IMAGEM, or revy:local.
set -eu
cd "$(dirname "$0")/../.."
export COMPOSE_PROJECT_NAME=revy-conferencia
export COMPOSE_FILE=compose.yml REVY_PORTA="${CONFERIR_PORTA:-8898}" REVY_PORTA_APPS="${CONFERIR_PORTA_APPS:-8899}" REVY_DONO=teste REVY_SENHA='' REVY_DEMO='' REVY_NAVEGADOR=1 REVY_DOMINIO='' TUNNEL_TOKEN=''
folder=''

finish() {
  status=$?
  # The address that opens the dashboard is this installation's, which vanishes here, but does not need to stay in the public log.
  if [ "$status" != 0 ]; then docker compose logs --no-color --tail 200 | grep -vE 'senha:|password:|/entrar/' || true; fi
  docker compose down -v --timeout 45 > /dev/null 2>&1 || true
  if [ -n "$folder" ]; then rm -rf "$folder"; fi
  exit "$status"
}
trap finish EXIT

start() {
  docker compose up -d --wait --wait-timeout 300
  curl -fsS -o /dev/null "http://127.0.0.1:$REVY_PORTA/saude"
  echo "painel: ok"

  n=0
  until docker compose logs --no-color revy | grep -qE 'agentes: prontos|agents: ready'; do
    n=$((n + 1))
    if [ "$n" -gt 60 ]; then echo "os agentes não ficaram prontos em 5 minutos" >&2; exit 1; fi
    sleep 5
  done
  echo "agentes: ok"
}

start

docker compose exec -T revy chromium-revy --headless --user-data-dir=/tmp/conferir --dump-dom 'data:text/html,<p>pagina-aberta</p>' 2> /dev/null | grep -q pagina-aberta
echo "navegador: ok"

# What the backup has to bring back: a message in the database and a file in the workspace.
database() { docker compose exec -T banco psql -U brain -d brain -v ON_ERROR_STOP=1 -qAtc "$1"; }
database "with chat as (insert into conversas (id, pessoa) values (gen_random_uuid(), 'teste') returning id)
  insert into mensagens (conversa, ordem, papel, texto) select id, 0, 'user', 'message-to-restore' from chat"
docker compose exec -T revy sh -c 'echo file-to-restore > ~/brain/to-restore.txt'

saved="$(docker compose exec -T revy revy backup)"
echo "backup: ok"

# As on another computer (docs/en/docker.md): only the file and the key are left, and the volumes start empty.
folder="$(mktemp -d)"
BACKUP_CHAVE="$(docker compose exec -T revy revy key)"
export BACKUP_CHAVE
docker compose cp "revy:${saved##* }" "$folder/backup.tgz.gbb"
docker compose down -v --timeout 45
chmod -R a+rX "$folder"
docker compose run --rm -T -e BACKUP_CHAVE -v "$folder:/entrada:ro" revy restore /entrada/backup.tgz.gbb
start
if [ "$(database "select texto from mensagens where texto = 'message-to-restore'")" != message-to-restore ]; then
  echo "the message is not in the restored database" >&2; exit 1
fi
if [ "$(docker compose exec -T revy sh -c 'cat ~/brain/to-restore.txt')" != file-to-restore ]; then
  echo "the file is not in the restored workspace" >&2; exit 1
fi
echo "restore: ok"

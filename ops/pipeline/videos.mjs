// The videos a card delivers: an .mp4 directly in videos/, inside the card's folder. The rule lives only here, so the list,
// the route and the cleanup never disagree. Read only: never creates a folder.
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pastaEsteira } from "../common/paths.mjs";

export const PASTA_DOS_VIDEOS = "videos";
const NOME_DO_VIDEO = /^[A-Za-z0-9_][\w.-]{0,79}\.mp4$/i;
const NUMERO = /^[1-9]\d{0,8}$/;

export const nomeDeVideo = (nome) => typeof nome === "string" && NOME_DO_VIDEO.test(nome) && !nome.includes("..");

// Only absence becomes empty: any other failure throws, so the cleanup never takes an unreadable folder for one without videos.
const seExistir = (ler, vazio) => {
  try { return ler(); } catch (e) { if (e.code === "ENOENT" || e.code === "ENOTDIR") return vazio; throw e; }
};

// videos/ of the card, or null. A symbolic link does not count anywhere on the path (the agents write in the card's folder).
function pastaDosVideos(raiz, numero) {
  if (!NUMERO.test(String(numero))) return null;
  const card = join(pastaEsteira(raiz), String(numero)), pasta = join(card, PASTA_DOS_VIDEOS);
  return seExistir(() => [card, pasta].every((p) => lstatSync(p).isDirectory()), false) ? pasta : null;
}

export function videoDaTarefa(raiz, numero, nome) {
  const pasta = nomeDeVideo(nome) ? pastaDosVideos(raiz, numero) : null;
  if (!pasta) return null;
  const caminho = join(pasta, nome), st = seExistir(() => lstatSync(caminho), null);
  return st?.isFile() ? { caminho, nome, bytes: st.size } : null;
}

export function videosDaTarefa(raiz, numero) {
  const pasta = pastaDosVideos(raiz, numero);
  if (!pasta) return [];
  return seExistir(() => readdirSync(pasta), []).sort().map((n) => videoDaTarefa(raiz, numero, n)).filter(Boolean).map(({ nome, bytes }) => ({ nome, bytes }));
}

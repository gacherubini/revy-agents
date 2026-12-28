#!/usr/bin/env node
// Sends a notice to the "Alertas" topic of the Telegram group. The caller is another service (the prospecting
// server), which runs this file without shell and without --env-file, from another folder:
//   node <brain root>/ops/channel/notify.mjs "<title>" "<text>"
// So, as a command, it loads the brain .env on its own (without overwriting what is already in the environment).
// Exits 0 if it sent, 1 if not; on failure, a short line on stderr.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { sendTelegram, telegramConfig } from "./telegram.mjs";
import { lerPessoas } from "../people/person.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";

// Returns { ok: true } or { ok: false, erro }: "entrada-invalida" (empty text), "sem-telegram"
// (no token, owner or alertas topic) or "falhou" (Telegram refused or the network went down; `detalhe` carries the
// cause, without the token). Never throws.
export async function notify({ titulo = "", texto } = {}, { env = process.env, buscar = fetch, pessoas = {} } = {}) {
  if (typeof texto !== "string" || !texto.trim()) return { ok: false, erro: "entrada-invalida" };
  const cfg = telegramConfig(env, pessoas);
  if (!cfg || cfg.grupo == null || cfg.topicos?.alertas == null) return { ok: false, erro: "sem-telegram" };
  const body = titulo ? `${titulo}\n\n${texto}` : texto;
  try {
    await sendTelegram(cfg, { para: "alertas", texto: body }, { buscar });
    return { ok: true };
  } catch (err) {
    // the sendTelegram message does not carry the token
    return { ok: false, erro: "falhou", detalhe: err.message };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = raizDoWorkspace();
  const envFile = resolve(root, ".env");
  if (existsSync(envFile)) {
    // loadEnvFile does not overwrite a variable already set in the environment
    try {
      process.loadEnvFile(envFile);
    } catch {
      // unreadable .env: go on with the environment that came
    }
  }
  let pessoas = {};
  try {
    pessoas = lerPessoas(root);
  } catch {
    // unreadable pessoas.json: falls into sem-telegram
  }
  const [titulo, texto] = process.argv.slice(2);
  const r = await notify({ titulo, texto }, { pessoas });
  if (!r.ok) console.error(`avisar: ${r.erro}${r.detalhe ? ` (${r.detalhe.replace(/\s+/g, " ")})` : ""}`);
  process.exit(r.ok ? 0 : 1);
}

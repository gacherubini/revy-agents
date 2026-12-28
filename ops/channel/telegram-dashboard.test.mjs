// Telegram to dashboard bridge: who goes (only owner, only agent working on dashboard with module on), channel
// file and delivery, which never throws and returns null so gateway goes on as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TELEGRAM_CHANNEL_ROUTE, openInternalChannel, dashboardContext, dashboardEntry, deliverToDashboard, readInternalChannel } from "./telegram-dashboard.mjs";

function makeRoot(t, { modulos = { desenvolvedor: true, prospeccao: true } } = {}) {
  const r = mkdtempSync(join(tmpdir(), "tg-painel-"));
  t.after(() => rmSync(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  mkdirSync(join(r, "config"), { recursive: true });
  writeFileSync(join(r, "config", "pessoas.json"), JSON.stringify({ dona: { dono: true, telegram: { id: 111 } }, bia: { telegram: { id: 222 } } }));
  writeFileSync(join(r, "config", "cliente.json"), JSON.stringify({ modulos }));
  const base = { personagem: "trabalho", faz: "x", instrucoes: "x", contas: [] };
  writeFileSync(join(r, "config", "agentes.json"), JSON.stringify({ agentes: {
    oficina: { ...base, nome: "Oficina", esteira: {} },
    vitrine: { ...base, nome: "Vitrine", prospeccao: {} },
    vendas: { ...base, nome: "Vendas" },
  } }));
  return r;
}

test("dashboardEntry: owner talking to pipeline or Prospecting agent; collaborator, common agent, Revy and module off stay in gateway", (t) => {
  const r = makeRoot(t);
  assert.deepEqual(dashboardEntry(r, "dona--oficina"), { pessoa: "dona", agente: "oficina", tipo: "desenvolvedor" });
  assert.deepEqual(dashboardEntry(r, "dona--vitrine"), { pessoa: "dona", agente: "vitrine", tipo: "prospeccao" });
  for (const e of ["bia--oficina", "bia--vitrine", "dona--vendas", "dona", "dona--revy", "dona--sumido", "", null, 42]) assert.equal(dashboardEntry(r, e), null, String(e));
  const off = makeRoot(t, { modulos: {} });
  assert.equal(dashboardEntry(off, "dona--oficina"), null);
  assert.equal(dashboardEntry(off, "dona--vitrine"), null);
  const broken = makeRoot(t);
  writeFileSync(join(broken, "config", "agentes.json"), "{");
  assert.equal(dashboardEntry(broken, "dona--oficina"), null, "registro ilegível: o gateway segue");
});

test("internal channel: writes new port and token each startup, in estado/ and only for file owner; invalid read counts null", (t) => {
  const r = makeRoot(t);
  assert.equal(readInternalChannel(r), null);
  const token = openInternalChannel(r, 8787);
  assert.ok(token.length >= 32);
  assert.deepEqual(readInternalChannel(r), { porta: 8787, token });
  assert.notEqual(openInternalChannel(r, 8787), token, "outro token na próxima subida");
  if (process.platform !== "win32") assert.equal(statSync(join(r, "estado", "canal-interno.json")).mode & 0o777, 0o600);
  writeFileSync(join(r, "estado", "canal-interno.json"), JSON.stringify({ porta: 99999, token }));
  assert.equal(readInternalChannel(r), null);
  writeFileSync(join(r, "estado", "canal-interno.json"), JSON.stringify({ porta: 1, token: "curto" }));
  assert.equal(readInternalChannel(r), null);
});

test("deliverToDashboard: loopback POST with token; handled returns with answer; dashboard down, error or unhandled return null", async (t) => {
  const r = makeRoot(t);
  assert.equal(await deliverToDashboard({ raiz: r, entrada: "dona--oficina", texto: "oi", buscar: async () => { throw new Error("não devia chamar"); } }), null, "sem o arquivo do canal");
  const token = openInternalChannel(r, 4321);
  const requests = [];
  const respondWith = (status, body) => async (url, opcoes) => { requests.push({ url, opcoes }); return new Response(JSON.stringify(body), { status }); };
  assert.deepEqual(await deliverToDashboard({ raiz: r, entrada: "dona--oficina", texto: "arruma o login", buscar: respondWith(200, { tratada: true, resposta: "Abri o card #3." }) }), { tratada: true, resposta: "Abri o card #3." });
  assert.equal(requests[0].url, `http://127.0.0.1:4321${TELEGRAM_CHANNEL_ROUTE}`);
  assert.equal(requests[0].opcoes.headers.authorization, `Bearer ${token}`);
  assert.deepEqual(JSON.parse(requests[0].opcoes.body), { entrada: "dona--oficina", texto: "arruma o login" });
  assert.deepEqual(await deliverToDashboard({ raiz: r, entrada: "dona--vitrine", texto: "x", buscar: respondWith(200, { tratada: true }) }), { tratada: true }, "sem resposta: silêncio, a fala vem depois pelo bot");
  assert.equal(await deliverToDashboard({ raiz: r, entrada: "dona--oficina", texto: "x", buscar: respondWith(200, { tratada: false }) }), null);
  assert.equal(await deliverToDashboard({ raiz: r, entrada: "dona--oficina", texto: "x", buscar: respondWith(403, { erro: "Não permitido." }) }), null);
  assert.equal(await deliverToDashboard({ raiz: r, entrada: "dona--oficina", texto: "x", buscar: async () => { throw new TypeError("fetch failed"); } }), null);
  assert.equal(await deliverToDashboard({ raiz: r, entrada: "dona--oficina", texto: "   ", buscar: respondWith(200, { tratada: true }) }), null, "texto vazio nem sai");
  openInternalChannel(r, 4321, token, "::1");
  await deliverToDashboard({ raiz: r, entrada: "dona--oficina", texto: "x", buscar: respondWith(200, { tratada: true }) });
  assert.equal(requests.at(-1).url, `http://[::1]:4321${TELEGRAM_CHANNEL_ROUTE}`, "painel que escuta só no ::1");
});

test("deliverToDashboard carries card proposal along; dashboardContext returns note or empty, without throwing", async (t) => {
  const r = makeRoot(t);
  assert.equal(await dashboardContext({ raiz: r, entrada: "dona--oficina", buscar: async () => { throw new Error("não devia chamar"); } }), "");
  openInternalChannel(r, 4321);
  const bodies = [];
  const buscar = async (url, o) => { bodies.push(JSON.parse(o.body)); return new Response(JSON.stringify({ tratada: true, nota: "#4 Login" }), { status: 200 }); };
  await deliverToDashboard({ raiz: r, entrada: "dona--oficina", texto: "sim", proposta: { pedido: "Arrumar o login" }, buscar });
  assert.deepEqual(bodies[0], { entrada: "dona--oficina", texto: "sim", proposta: { pedido: "Arrumar o login" } });
  assert.equal(await dashboardContext({ raiz: r, entrada: "dona--oficina", buscar }), "#4 Login");
  assert.deepEqual(bodies[1], { entrada: "dona--oficina", contexto: true });
  assert.equal(await dashboardContext({ raiz: r, entrada: "dona--oficina", buscar: async () => { throw new Error("caiu"); } }), "");
  assert.equal(await dashboardContext({ raiz: r, entrada: "dona--oficina", buscar: async () => new Response("x", { status: 500 }) }), "");
});

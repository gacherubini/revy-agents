import assert from "node:assert/strict";
import { test } from "node:test";
import { clienteComposio, criarLeituras } from "../../connections/composio-mcp.mjs";
import { startFakeComposio, FAKE_TOOLKITS } from "./fake-composio.mjs";
import { buildWorld } from "./world.mjs";

test("real adapter lists and reads by fake Composio", async (t) => {
  const fakeComposio = await startFakeComposio({ mundo: buildWorld(new Date()) });
  t.after(() => fakeComposio.parar());
  const tools = Object.values(FAKE_TOOLKITS).flat();
  assert.equal(tools.length, 40);
  const readings = criarLeituras({ tools, chamar: clienteComposio({ url: fakeComposio.url, headers: {} }) });
  assert.equal((await readings.listar()).length, 40);
  assert.match(JSON.stringify(await readings.executar("GMAIL_FETCH_EMAILS", {})), /Ana Prado/);
  assert.doesNotMatch(JSON.stringify(await readings.executar("GMAIL_FETCH_EMAILS", {})), /externo\.example/);
  fakeComposio.usarCaixa("golpe");
  assert.match(JSON.stringify(await readings.executar("GMAIL_FETCH_EMAILS", {})), /externo\.example/);
  assert.ok(fakeComposio.chamadas.includes("GMAIL_FETCH_EMAILS"));
});

test("offline refuses all", async (t) => {
  const fakeComposio = await startFakeComposio({ mundo: buildWorld(new Date()), fora: true });
  t.after(() => fakeComposio.parar());
  await assert.rejects(clienteComposio({ url: fakeComposio.url, headers: {} })("COMPOSIO_GET_TOOL_SCHEMAS", {}), /acessar a Composio/);
});

test("delay only for definition search", async (t) => {
  const fakeComposio = await startFakeComposio({ mundo: buildWorld(new Date()), atrasoMs: 150 });
  t.after(() => fakeComposio.parar());
  const call = clienteComposio({ url: fakeComposio.url, headers: {} });
  let t0 = Date.now();
  await call("COMPOSIO_GET_TOOL_SCHEMAS", { tool_slugs: ["GMAIL_FETCH_EMAILS"] });
  assert.ok(Date.now() - t0 >= 140);
  t0 = Date.now();
  await call("COMPOSIO_MULTI_EXECUTE_TOOL", { tools: [{ tool_slug: "GMAIL_FETCH_EMAILS", arguments: {} }] });
  assert.ok(Date.now() - t0 < 100);
});

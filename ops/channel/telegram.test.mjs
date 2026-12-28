import { test } from "node:test";
import assert from "node:assert/strict";
import { telegramConfig, checkBot, telegramOwner, sendTelegram, readBot, suggestBot, markdownToHtml, splitText } from "./telegram.mjs";

const people = {
  gustavo: { dono: true, telegram: { id: 555, grupo: -100123, topicos: { rotinas: 7, alertas: 9 } } },
};
const cfg = { token: "123:SEGREDO", dono: 555, grupo: -100123, topicos: { rotinas: 7, alertas: 9 } };

// fake buscar: keeps requests and answers ok with sequential message_id.
function fakeFetch(requests) {
  return async (url, init) => {
    requests.push({ url, ...init });
    return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 100 + requests.length } }) };
  };
}

test("splitText respects 4096 and does not cut word", () => {
  const parts = splitText("palavra ".repeat(1000));
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 4096));
  assert.equal(parts.join(" ").replace(/\s+/g, " ").trim(), "palavra ".repeat(1000).trim());
});

test("splitText: short text comes whole and empty makes no part", () => {
  assert.deepEqual(splitText("oi"), ["oi"]);
  assert.deepEqual(splitText(""), []);
});

test("splitText cuts at last space or line break before limit", () => {
  assert.deepEqual(splitText("aaa bbb\nccc ddd", 9), ["aaa bbb", "ccc ddd"]);
});

test("splitText: word over limit is force cut", () => {
  assert.deepEqual(splitText("x".repeat(25), 10), ["x".repeat(10), "x".repeat(10), "x".repeat(5)]);
});

test("splitText does not split surrogate pair (emoji)", () => {
  const parts = splitText("😀".repeat(6), 5);
  assert.ok(parts.every((p) => p.length <= 5 && !/[\ud800-\udbff]$/.test(p)));
  assert.equal(parts.join(""), "😀".repeat(6));
});

test("rotinas goes to group with message_thread_id", async () => {
  const requests = [];
  await sendTelegram(cfg, { para: "rotinas", texto: "oi" }, { buscar: fakeFetch(requests) });
  assert.deepEqual(JSON.parse(requests[0].body), { chat_id: -100123, message_thread_id: 7, text: "oi" });
  assert.equal(requests[0].url, "https://api.telegram.org/bot123:SEGREDO/sendMessage");
  assert.equal(requests[0].method, "POST");
});

test("alertas goes to alerts topic", async () => {
  const requests = [];
  await sendTelegram(cfg, { para: "alertas", texto: "fogo" }, { buscar: fakeFetch(requests) });
  assert.deepEqual(JSON.parse(requests[0].body), { chat_id: -100123, message_thread_id: 9, text: "fogo" });
});

test("dono goes to private without thread", async () => {
  const requests = [];
  await sendTelegram(cfg, { para: "dono", texto: "oi" }, { buscar: fakeFetch(requests) });
  assert.deepEqual(JSON.parse(requests[0].body), { chat_id: 555, text: "oi" });
});

test("markdownToHtml: bold, link and code become Telegram HTML; rest escaped", () => {
  assert.equal(
    markdownToHtml("☀️ **Trabalho · seg**\n• [UTI-186](https://linear.app/x/issue/UTI-186/a) (migrar DNS) a<b & `x<y`"),
    '☀️ <b>Trabalho · seg</b>\n• <a href="https://linear.app/x/issue/UTI-186/a">UTI-186</a> (migrar DNS) a&lt;b &amp; <code>x&lt;y</code>',
  );
  assert.equal(markdownToHtml('[a"b](https://x.com/?q="1"&r=2)'), '<a href="https://x.com/?q=&quot;1&quot;&amp;r=2">a&quot;b</a>');
  // link without https does not become link
  assert.equal(markdownToHtml("[x](javascript:alert(1))"), "[x](javascript:alert(1))");
});

test("Markdown text goes as HTML without link preview; plain text goes equal", async () => {
  const requests = [];
  await sendTelegram(cfg, { para: "dono", texto: "**Oi** [#480](https://github.com/o/r/pull/480)" }, { buscar: fakeFetch(requests) });
  assert.deepEqual(JSON.parse(requests[0].body), { chat_id: 555, text: '<b>Oi</b> <a href="https://github.com/o/r/pull/480">#480</a>', parse_mode: "HTML", link_preview_options: { is_disabled: true } });
});

test("cru: third-party text goes without parse_mode or link preview, even with Markdown", async () => {
  const requests = [];
  await sendTelegram(cfg, { para: "dono", texto: "**Oi** [aqui](https://x.example/a) <b>", cru: true }, { buscar: fakeFetch(requests) });
  assert.deepEqual(JSON.parse(requests[0].body), { chat_id: 555, text: "**Oi** [aqui](https://x.example/a) <b>", link_preview_options: { is_disabled: true } });
  // longo: todas as partes cruas
  requests.length = 0;
  const withButtons = [];
  await sendTelegram(cfg, { para: "dono", texto: "x ".repeat(3000), cru: true, botoes: [{ texto: "Sim", dado: "a:sim" }, { texto: "Não", dado: "a:nao" }] }, { buscar: fakeFetch(withButtons) });
  const keyboards = withButtons.map((p) => JSON.parse(p.body).reply_markup);
  assert.ok(keyboards.length > 1);
  assert.deepEqual(keyboards.at(-1), { inline_keyboard: [[{ text: "Sim", callback_data: "a:sim" }, { text: "Não", callback_data: "a:nao" }]] }, "só no último pedaço");
  assert.ok(keyboards.slice(0, -1).every((t) => t === undefined));
  await sendTelegram(cfg, { para: "dono", texto: `**a** ${"x ".repeat(3000)}`, cru: true }, { buscar: fakeFetch(requests) });
  assert.equal(requests.length, 2);
  for (const sentRequest of requests) assert.equal(JSON.parse(sentRequest.body).parse_mode, undefined);
});

test("HTML refused by Telegram returns in plain text, without losing message", async () => {
  const requests = [];
  const buscar = async (url, init) => {
    requests.push(JSON.parse(init.body));
    if (requests.length === 1) return { ok: false, status: 400, json: async () => ({ description: "Bad Request: can't parse entities" }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 7 } }) };
  };
  const r = await sendTelegram(cfg, { para: "dono", texto: "**Oi**" }, { buscar });
  assert.deepEqual(r.ids, [7]);
  assert.deepEqual(requests[1], { chat_id: 555, text: "**Oi**" });
});

test("long text goes in parts, in sequence, and ids joins message_id", async () => {
  const requests = [];
  const r = await sendTelegram(cfg, { para: "dono", texto: "palavra ".repeat(1000) }, { buscar: fakeFetch(requests) });
  assert.equal(requests.length, 2);
  assert.deepEqual(r.ids, [101, 102]);
});

test("error does not leak token", async () => {
  const buscar = async () => ({ ok: false, status: 429, json: async () => ({ description: "Too Many Requests" }) });
  await assert.rejects(
    sendTelegram(cfg, { para: "dono", texto: "x" }, { buscar }),
    (e) => !e.message.includes(cfg.token) && e.message === "Telegram 429: Too Many Requests",
  );
});

test("network failure leaks neither token nor URL", async () => {
  const buscar = async (url) => { throw new TypeError(`fetch failed ${url}`); };
  await assert.rejects(
    sendTelegram(cfg, { para: "dono", texto: "x" }, { buscar }),
    (e) => !e.message.includes(cfg.token) && !e.message.includes("api.telegram.org"),
  );
});

test("error answer without JSON does not break message", async () => {
  const buscar = async () => ({ ok: false, status: 502, json: async () => { throw new Error("html"); } });
  await assert.rejects(sendTelegram(cfg, { para: "dono", texto: "x" }, { buscar }), /Telegram 502/);
});

test("without configured group, rotinas and alertas fail without sending", async () => {
  const requests = [];
  const withoutGroup = { token: "t", dono: 555 };
  for (const para of ["rotinas", "alertas"]) {
    await assert.rejects(sendTelegram(withoutGroup, { para, texto: "x" }, { buscar: fakeFetch(requests) }), /grupo do Telegram não configurado/);
  }
  assert.equal(requests.length, 0);
});

test("unknown destination fails without sending", async () => {
  const requests = [];
  await assert.rejects(sendTelegram(cfg, { para: "outro", texto: "x" }, { buscar: fakeFetch(requests) }), /destino/);
  assert.equal(requests.length, 0);
});

test("telegramOwner: first owner in registry order; without owner, undefined", () => {
  const p = { ana: { telegram: { id: 990000000002 } }, bia: { dono: true, telegram: { id: 990000000001 } }, caio: { dono: true } };
  assert.deepEqual(telegramOwner(p), ["bia", p.bia]);
  assert.equal(telegramOwner({ ana: {} }), undefined);
});

test("sendTelegram to a person: chat_id is given chat; invalid chat throws without calling API", async () => {
  const bodies = [];
  const buscar = async (_u, i) => { bodies.push(JSON.parse(i.body)); return { ok: true, json: async () => ({ result: { message_id: 1 } }) }; };
  await sendTelegram({ token: "t", dono: 990000000001 }, { para: "pessoa", chat: 990000000002, texto: "oi" }, { buscar });
  assert.deepEqual(bodies, [{ chat_id: 990000000002, text: "oi" }]);
  for (const chat of [undefined, 0, -5, "990000000002", 1.5]) {
    await assert.rejects(sendTelegram({ token: "t", dono: 1 }, { para: "pessoa", chat, texto: "x" }, { buscar }), /sem chat válido/);
  }
  assert.equal(bodies.length, 1);
});

test("telegramConfig builds owner config", () => {
  assert.deepEqual(telegramConfig({ TELEGRAM_BOT_TOKEN: "123:SEGREDO" }, people), cfg);
});

test("telegramConfig: group and topics optional", () => {
  const p = { gustavo: { dono: true, telegram: { id: 555 } } };
  assert.deepEqual(telegramConfig({ TELEGRAM_BOT_TOKEN: "t" }, p), { token: "t", dono: 555, grupo: undefined, topicos: {} });
});

test("without token returns null", () => {
  assert.equal(telegramConfig({}, people), null);
  assert.equal(telegramConfig({ TELEGRAM_BOT_TOKEN: "" }, people), null);
});

test("owner without telegram (missing or null) returns null", () => {
  const env = { TELEGRAM_BOT_TOKEN: "t" };
  assert.equal(telegramConfig(env, { gustavo: { dono: true } }), null);
  assert.equal(telegramConfig(env, { gustavo: { dono: true, telegram: null } }), null);
  assert.equal(telegramConfig(env, { outro: { telegram: { id: 1 } } }), null);
});

test("unanswered request becomes time out, without token or URL", async () => {
  const buscar = (url, init) => new Promise((_, rejects) => init.signal.addEventListener("abort", () => rejects(init.signal.reason)));
  await assert.rejects(
    sendTelegram(cfg, { para: "dono", texto: "x" }, { buscar, tempoMs: 20 }),
    (e) => e.message === "Telegram: tempo esgotado",
  );
});

test("2xx without result.message_id becomes unexpected answer, not TypeError", async () => {
  const buscar = async () => ({ ok: true, json: async () => ({ ok: true }) });
  await assert.rejects(sendTelegram(cfg, { para: "dono", texto: "x" }, { buscar }), (e) => e.message === "Telegram: resposta inesperada");
});

test("checkBot: ok getMe returns connected and bot user", async () => {
  const requests = [];
  const buscar = async (url, init) => { requests.push({ url, ...init }); return { ok: true, status: 200, json: async () => ({ ok: true, result: { username: "gustavo_brain_bot" } }) }; };
  assert.deepEqual(await checkBot("123:SEGREDO", { buscar }), { conectado: true, bot: "gustavo_brain_bot" });
  assert.equal(requests[0].url, "https://api.telegram.org/bot123:SEGREDO/getMe");
});

test("checkBot: invalid token, network down and time out become conectado:false without throwing", async () => {
  assert.deepEqual(await checkBot(undefined, { buscar: async () => assert.fail("sem token não há pedido") }), { conectado: false, bot: null });
  assert.deepEqual(await checkBot("123:SEGREDO", { buscar: async () => ({ ok: false, status: 401, json: async () => ({ ok: false }) }) }), { conectado: false, bot: null });
  assert.deepEqual(await checkBot("123:SEGREDO", { buscar: async () => { throw new Error("ECONNREFUSED 123:SEGREDO"); } }), { conectado: false, bot: null });
  const hanging = (url, init) => new Promise((_, rejects) => init.signal.addEventListener("abort", () => rejects(init.signal.reason)));
  assert.deepEqual(await checkBot("123:SEGREDO", { buscar: hanging, tempoMs: 20 }), { conectado: false, bot: null });
});

const FAKE_TOKEN = "123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const resp = (status, body) => async () => ({ ok: status < 400, status, json: async () => body });

test("readBot: bad format does not call buscar", async () => {
  let chamou = false;
  const r = await readBot("abc", { buscar: async () => { chamou = true; } });
  assert.deepEqual(r, { ok: false, motivo: "formato" });
  assert.equal(chamou, false);
});

test("readBot: reads bot and never returns token", async () => {
  const r = await readBot(FAKE_TOKEN, { buscar: resp(200, { ok: true, result: { id: 123456789, is_bot: true, username: "x_bot", can_manage_bots: true } }) });
  assert.deepEqual(r, { ok: true, id: 123456789, usuario: "x_bot", podeCriarBots: true });
  assert.ok(!JSON.stringify(r).includes(FAKE_TOKEN));
});

test("readBot: 401, different id, non-bot and network fail without leaking token", async () => {
  const cases = [
    [resp(401, { ok: false }), "recusado"],
    [resp(200, { ok: true, result: { id: 999999999, is_bot: true } }), "recusado"],
    [resp(200, { ok: true, result: { id: 123456789, is_bot: false } }), "recusado"],
    [async (url) => { throw new Error(`falhou ${url}`); }, "rede"],
  ];
  for (const [buscar, motivo] of cases) {
    const r = await readBot(FAKE_TOKEN, { buscar });
    assert.deepEqual(r, { ok: false, motivo });
    assert.ok(!JSON.stringify(r).includes(FAKE_TOKEN));
  }
});

test("readBot: 404 is refused; 429 and 5xx say nothing of token and return as network", async () => {
  const cases = [[404, "recusado"], [429, "rede"], [500, "rede"], [502, "rede"], [503, "rede"]];
  for (const [status, motivo] of cases) {
    const r = await readBot(FAKE_TOKEN, { buscar: resp(status, { ok: false, error_code: status }) });
    assert.deepEqual(r, { ok: false, motivo }, String(status));
  }
});

test("suggestBot: valid @, name kept and cut at 32", () => {
  const fixed = () => Buffer.from([1, 2, 3, 4]);
  const s = suggestBot({ id: "financas-pessoais", nome: "Finanças" }, fixed);
  assert.match(s.usuario, /^[a-z][a-z0-9_]{3,27}_bot$/);
  assert.equal(s.nome, "Finanças");
  const tooLong = suggestBot({ id: "a".repeat(40), nome: "X" }, fixed);
  assert.ok(tooLong.usuario.length <= 32);
  assert.ok(tooLong.usuario.endsWith("_bot"));
  assert.match(suggestBot({ id: "9-ana", nome: "A" }, fixed).usuario, /^[a-z]/);
});

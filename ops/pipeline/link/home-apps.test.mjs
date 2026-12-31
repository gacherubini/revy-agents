// The app of a card that ran on the person's computer, opened there: real small apps and real git; only the cards and the browser are fake.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pastaApps, pastaEsteira } from "../../common/paths.mjs";
import { pedidoDoRepo } from "../app-recipe.mjs";
import { SEM_RECEITA } from "../open-app.mjs";
import { GB } from "../resources.mjs";
import { homeApps, openBrowser } from "./home-apps.mjs";

const git = (cwd, ...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const APP = (says) => `require("node:http").createServer((q, r) => r.end(${JSON.stringify(says)})).listen(process.argv[2], "127.0.0.1");`;
const until = async (fn, ms = 30_000) => { const end = Date.now() + ms; for (;;) { const r = await fn(); if (r) return r; if (Date.now() > end) throw new Error("it did not happen in time"); await new Promise((ok) => setTimeout(ok, 40)); } };

function setup(t, { recipe = { comando: "node app.js {porta}" } } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), "home-apps-")), origin = join(raiz, "origin"); mkdirSync(origin); mkdirSync(join(raiz, "config")); writeFileSync(join(raiz, "config", "cliente.json"), "{}");
  git(origin, "init", "-q", "-b", "main"); writeFileSync(join(origin, "app.js"), APP("main")); git(origin, "add", "-A"); git(origin, "commit", "-qm", "a");
  git(origin, "checkout", "-q", "-b", "task"); writeFileSync(join(origin, "app.js"), APP("the task")); git(origin, "commit", "-qam", "b"); git(origin, "update-ref", "refs/pull/4/head", "task"); git(origin, "checkout", "-q", "main");
  if (recipe) { mkdirSync(join(pastaEsteira(raiz), "7"), { recursive: true }); writeFileSync(join(pastaEsteira(raiz), "7", "app.json"), JSON.stringify(recipe)); }
  const card = { numero: 7, repo: "acme/shop", estado: "pr-pronta", pr: "https://github.com/acme/shop/pull/4" }, shown = [];
  const apps = homeApps({ raiz, port: 0, banco: { call: async (name, [n]) => { assert.equal(name, "lerCard"); return n === 7 ? card : null; } }, show: async (url) => { shown.push(url); return true; },
    opener: { recursos: async () => ({ livre: 8 * GB, total: 16 * GB }), clonar: async ({ base }) => { if (!existsSync(join(base, "codigo"))) git(raiz, "clone", "-q", origin, join(base, "codigo")); } } });
  t.after(async () => { await apps.close(); rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
  return { raiz, apps, card, shown };
}

test("the PR's version opens in this computer's browser, by an address made here that works once", { timeout: 60_000 }, async (t) => {
  const { apps, shown } = setup(t); assert.equal(apps.state(), null);
  const first = await apps.act("open", [7, { tarefa: true, commit: "abc1234" }]); assert.deepEqual([first.numero, first.tarefa, first.estado], [7, true, "abrindo"]);
  await assert.rejects(apps.act("enter", [7, { tarefa: true }]), { status: 409 }, "not open yet");
  await until(() => apps.state()?.estado !== "abrindo"); assert.deepEqual(apps.state(), { numero: 7, tarefa: true, estado: "aberto", acesso: [], prCommit: "abc1234" });
  await assert.rejects(apps.act("enter", [7, { tarefa: false }]), { status: 409 }, "main's version is not the one open");
  const answer = await apps.act("enter", [7, { tarefa: true }]), url = new URL(shown[0]);
  assert.deepEqual([shown.length, url.hostname, url.pathname], [1, "127.0.0.1", "/__revy/entrar"]);
  assert.equal(JSON.stringify(answer).includes(url.hash.slice(1)), false, "the server does not get the address");
  assert.equal((await fetch(url.origin)).status, 401, "nobody gets in without it");
  const enter = () => fetch(`${url.origin}${url.pathname}`, { method: "POST", headers: { origin: url.origin, "content-type": "application/json" }, body: JSON.stringify({ bilhete: url.hash.slice(1) }) });
  const r = await enter(); assert.equal(r.status, 200); const cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  assert.equal(await (await fetch(url.origin, { headers: { cookie } })).text(), "the task"); assert.equal((await enter()).status, 403);
  assert.equal(await apps.act("stop", [7]), null); await assert.rejects(fetch(url.origin, { headers: { cookie } }).then((x) => { if (x.status !== 200) throw new Error("closed"); }));
});

test("refuses a PR that is no longer ready, and says when nobody taught how to open it", { timeout: 60_000 }, async (t) => {
  const { apps, card, raiz } = setup(t, { recipe: null });
  await assert.rejects(apps.act("open", [7, { tarefa: true }]), { status: 409, code: SEM_RECEITA });
  await assert.rejects(apps.act("open", [8, { tarefa: false }]), { status: 409 }); await assert.rejects(apps.act("run", [7]), { status: 400 }); await assert.rejects(apps.act("constructor", [7]), { status: 400 });
  card.estado = "fazendo"; await assert.rejects(apps.act("open", [7, { tarefa: true }]), { status: 409 }); assert.equal(apps.state(), null);
  await apps.act("ask", [7, { tipo: "descobrir" }]); assert.deepEqual(pedidoDoRepo(raiz, "acme/shop"), { tipo: "descobrir", numero: 7 });
  await apps.act("ask", [7, { tipo: "apagar" }]); assert.equal(pedidoDoRepo(raiz, "acme/shop").tipo, "descobrir");
});

test("what failed goes up with its output, and closing leaves nothing open", { timeout: 60_000 }, async (t) => {
  const { apps, raiz } = setup(t, { recipe: { comando: "echo broken here; exit 3" } });
  await apps.act("open", [7, { tarefa: true }]); const s = await until(() => apps.state()?.estado === "erro" && apps.state());
  assert.deepEqual([s.motivo, s.arrumar, s.tarefa], ["parou", true, true]); assert.match(s.saida, /broken here/);
  await until(() => !existsSync(join(pastaApps(raiz), "aberto.json")));
});

test("the browser of each system gets the address as one argument, without a shell", async () => {
  const ran = [], run = (bin, args, o, done) => { ran.push([bin, ...args]); done(ran.length === 3 ? new Error("missing") : null); }, url = "http://127.0.0.1:1/x#a";
  assert.deepEqual([await openBrowser(url, "darwin", run), await openBrowser(url, "win32", run), await openBrowser(url, "linux", run)], [true, true, false]);
  assert.deepEqual(ran, [["/usr/bin/open", url], ["rundll32.exe", "url.dll,FileProtocolHandler", url], ["xdg-open", url]]);
});

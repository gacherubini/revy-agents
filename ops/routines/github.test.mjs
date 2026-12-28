import test from "node:test";
import assert from "node:assert/strict";
import { createGitHub, lineFromHunk, serverToken, GH_TOKEN_SHAPE, queryTerms } from "./github.mjs";
import { MAX_DIFF_BYTES, MAX_FILE_BYTES } from "./constants.mjs";

const ok = (stdout) => async () => ({ status: 0, stdout });

test("prs search builds arguments without shell and with -- before query", async () => {
  let seen;
  const gh = createGitHub({ executar: async (cmd, args, o) => { seen = [cmd, args, o]; return { status: 0, stdout: "[]" }; } });
  await gh.buscar("prs", "repo:a/b is:open");
  assert.deepEqual(seen.slice(0, 2), ["gh", ["search", "prs", "--json", "number,title,url,repository,author,isDraft", "--limit", "50", "--", "repo:a/b", "is:open"]]);
  assert.equal(seen[2].tempo, 30_000);
  assert.equal(seen[2].ambiente.GIT_TERMINAL_PROMPT, "0");
});

test("issues search does not ask isDraft (gh lacks that field)", async () => {
  let seen;
  const gh = createGitHub({ executar: async (cmd, args) => { seen = args; return { status: 0, stdout: "[]" }; } });
  await gh.buscar("issues", "repo:a/b");
  assert.equal(seen[3], "number,title,url,repository,author");
});

test("unknown target throws without calling gh", async () => {
  let called = false;
  const gh = createGitHub({ executar: async () => { called = true; return { status: 0, stdout: "[]" }; } });
  await assert.rejects(gh.buscar("repos", "x"), /alvo/);
  assert.equal(called, false);
});

test("buscar throws with short cause when gh fails, times out or returns garbage", async () => {
  const failure = createGitHub({ executar: async () => ({ status: 1, stdout: "x".repeat(5000), stderr: "boom\nresto" }) });
  await assert.rejects(failure.buscar("prs", "q"), (e) => /GitHub/.test(e.message) && e.message.length < 200 && !/xxxx/.test(e.message));
  const timedOut = createGitHub({ executar: async () => ({ status: null, timeout: true, stdout: "" }) });
  await assert.rejects(timedOut.buscar("prs", "q"), /GitHub/);
  const garbage = createGitHub({ executar: ok("não é json") });
  await assert.rejects(garbage.buscar("prs", "q"), /GitHub/);
  const object = createGitHub({ executar: ok("{}") });
  await assert.rejects(object.buscar("prs", "q"), /GitHub/);
  const spawnFails = createGitHub({ executar: async () => { throw new Error("spawn gh ENOENT"); } });
  await assert.rejects(spawnFails.buscar("prs", "q"), /GitHub/);
});

test("eu() reads login and keeps 1 hour", async () => {
  let n = 0, now = 1000;
  const gh = createGitHub({ agora: () => now, executar: async (cmd, args) => { n++; assert.deepEqual(args, ["api", "user", "--jq", ".login"]); return { status: 0, stdout: "ana\n" }; } });
  assert.equal(await gh.eu(), "ana");
  now += 59 * 60_000;
  assert.equal(await gh.eu(), "ana");
  assert.equal(n, 1);
  now += 2 * 60_000;
  await gh.eu();
  assert.equal(n, 2);
});

test("eu() returns null if gh fails", async () => {
  const gh = createGitHub({ executar: async () => ({ status: 1, stdout: "", stderr: "" }) });
  assert.equal(await gh.eu(), null);
});

test("baseDoRepo reads default branch and validates name", async () => {
  let seen;
  const gh = createGitHub({ executar: async (cmd, args) => { seen = args; return { status: 0, stdout: "main\n" }; } });
  assert.equal(await gh.baseDoRepo("a/b"), "main");
  assert.deepEqual(seen, ["repo", "view", "a/b", "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"]);
  const bad = createGitHub({ executar: ok("--upload-pack=x\n") });
  await assert.rejects(bad.baseDoRepo("a/b"), /GitHub/);
  await assert.rejects(gh.baseDoRepo("-x/y"), /repositório/);
  await assert.rejects(gh.baseDoRepo("a/b c"), /repositório/);
  const failure = createGitHub({ executar: async () => ({ status: 1, stdout: "", stderr: "nope" }) });
  await assert.rejects(failure.baseDoRepo("a/b"), /GitHub/);
});

const TOKEN = "gho_" + "a1B2".repeat(9);

test("serverToken: gh auth token without shell, with git environment, returns token without space", async () => {
  let seen;
  const t = await serverToken({ executar: async (cmd, args, o) => { seen = [cmd, args, o]; return { status: 0, stdout: `${TOKEN}\n` }; } });
  assert.equal(t, TOKEN);
  assert.deepEqual(seen.slice(0, 2), ["gh", ["auth", "token"]]);
  assert.equal(seen[2].ambiente.GIT_TERMINAL_PROMPT, "0");
  assert.equal(seen[2].ambiente.GH_TOKEN, undefined, "o ambiente é a allowlist do git, não o do painel");
  assert.ok(seen[2].tempo > 0);
  assert.ok(GH_TOKEN_SHAPE.test(TOKEN));
});

test("serverToken throws without login: status, time, empty, garbage or missing gh; message never carries gh output", async () => {
  const cases = [
    async () => ({ status: 1, stdout: "", stderr: `no oauth token found ${TOKEN}` }),
    async () => ({ status: null, timeout: true, stdout: TOKEN }),
    async () => ({ status: 0, stdout: "  \n" }),
    async () => ({ status: 0, stdout: `${TOKEN}\noutra linha` }),
    async () => ({ status: 0, stdout: "token com espaço e $(x)" }),
    async () => { throw new Error(`spawn gh ENOENT ${TOKEN}`); },
  ];
  for (const executar of cases) {
    await assert.rejects(serverToken({ executar }), (e) => e.message === "o gh do servidor não está logado" && !e.message.includes(TOKEN) && !String(e.stack).includes(TOKEN) && e.cause === undefined);
  }
});

test("momentoDoPedido reads timeline with --paginate and --jq per page and returns last request to login", async () => {
  let args;
  const output = ["ana\t2026-12-15T10:00:00Z", "bia\t2026-12-16T10:00:00Z", "Ana\t2026-12-17T08:00:00Z", "\t2026-12-18T08:00:00Z", "ana\t2026-12-16T08:00:00Z", ""].join("\n");
  const gh = createGitHub({ executar: async (cmd, a) => { args = [cmd, a]; return { status: 0, stdout: output }; } });
  assert.equal(await gh.momentoDoPedido("a/b", 5, "ana"), "2026-12-17T08:00:00Z");
  assert.deepEqual(args, ["gh", ["api", "repos/a/b/issues/5/timeline", "--paginate", "--jq", '.[] | select(.event == "review_requested") | [.requested_reviewer.login // "", .created_at] | @tsv']]);
  assert.equal(await gh.momentoDoPedido("a/b", 5, "outra"), null);
});

test("momentoDoPedido refuses invalid slug, number and login without calling gh, and throws when gh fails", async () => {
  let called = 0;
  const gh = createGitHub({ executar: async () => { called++; return { status: 0, stdout: "" }; } });
  await assert.rejects(gh.momentoDoPedido("a/b/../c", 5, "ana"), /GitHub/);
  await assert.rejects(gh.momentoDoPedido("a/b", "5", "ana"), /GitHub/);
  await assert.rejects(gh.momentoDoPedido("a/b", 5, "--x"), /GitHub/);
  await assert.rejects(gh.momentoDoPedido("a/b", 5, "a b"), /GitHub/);
  assert.equal(called, 0);
  const failure = createGitHub({ executar: async () => ({ status: 1, stdout: "", stderr: "boom" }) });
  await assert.rejects(failure.momentoDoPedido("a/b", 5, "ana"), /GitHub/);
});

const SHA = "a".repeat(40);
function spy(stdout = "") {
  const chamadas = [];
  const gh = createGitHub({ executar: async (cmd, args) => { chamadas.push([cmd, args]); return { status: 0, stdout }; } });
  return { gh, chamadas };
}

test("lerPR builds arguments and translates json", async () => {
  const json = JSON.stringify({ state: "OPEN", title: "T", author: { login: "ana" }, baseRefName: "main", headRefOid: SHA, url: "https://x/pull/7", files: [{ path: "a.js" }, { path: "b/c.js" }] });
  const { gh, chamadas } = spy(json);
  const pr = await gh.lerPR("o/r", 7);
  assert.deepEqual(chamadas[0], ["gh", ["pr", "view", "7", "--repo", "o/r", "--json", "state,title,author,baseRefName,headRefOid,url,files"]]);
  assert.deepEqual(pr, { estado: "OPEN", titulo: "T", autor: "ana", base: "main", cabeca: SHA, url: "https://x/pull/7", arquivos: ["a.js", "b/c.js"] });
});

test("lerPR throws with garbage and does not call gh with invalid input", async () => {
  await assert.rejects(createGitHub({ executar: ok("nada") }).lerPR("o/r", 1), /GitHub/);
  const { gh, chamadas } = spy("{}");
  for (const [s, n] of [["o/r;x", 1], ["o/r", 0], ["o/r", 1.5], ["o/r", "7"], [null, 1]]) await assert.rejects(gh.lerPR(s, n), /GitHub/);
  assert.equal(chamadas.length, 0);
});

test("diff uses gh pr diff and cuts at MAX_DIFF_BYTES", async () => {
  const { gh, chamadas } = spy("d".repeat(MAX_DIFF_BYTES + 500));
  const d = await gh.diff("o/r", 7);
  assert.deepEqual(chamadas[0][1], ["pr", "diff", "7", "--repo", "o/r"]);
  assert.equal(Buffer.byteLength(d), MAX_DIFF_BYTES);
  assert.equal(await createGitHub({ executar: ok("pequeno") }).diff("o/r", 7), "pequeno");
  await assert.rejects(gh.diff("o/r", -1), /GitHub/);
});

test("arquivoNaCabeca encodes each segment and asks raw content", async () => {
  const { gh, chamadas } = spy("conteudo");
  assert.equal(await gh.arquivoNaCabeca("o/r", "src/a b/c#d.js", SHA), "conteudo");
  assert.deepEqual(chamadas[0][1], ["api", `repos/o/r/contents/src/a%20b/c%23d.js?ref=${SHA}`, "-H", "Accept: application/vnd.github.raw"]);
});

test("arquivoNaCabeca refuses dangerous path and invalid input without calling gh", async () => {
  const { gh, chamadas } = spy("x");
  for (const c of ["../x", "a/../b", "/etc/passwd", "a\u0000b", "a\nb", "a\\b", "a//b", "", "a/", "\u007f"]) assert.equal(await gh.arquivoNaCabeca("o/r", c, SHA), null, JSON.stringify(c));
  assert.equal(await gh.arquivoNaCabeca("o/r", "a.js", "abc"), null);
  assert.equal(await gh.arquivoNaCabeca("o/r", "a.js", "g".repeat(40)), null);
  await assert.rejects(gh.arquivoNaCabeca("o r", "a.js", SHA), /GitHub/);
  assert.equal(chamadas.length, 0);
});

test("arquivoNaCabeca returns null for large or binary file", async () => {
  assert.equal(await createGitHub({ executar: ok("a".repeat(MAX_FILE_BYTES + 1)) }).arquivoNaCabeca("o/r", "a.bin", SHA), null);
  assert.equal(await createGitHub({ executar: ok("ab\u0000cd") }).arquivoNaCabeca("o/r", "a.bin", SHA), null);
  assert.equal((await createGitHub({ executar: ok("a".repeat(MAX_FILE_BYTES)) }).arquivoNaCabeca("o/r", "a.js", SHA)).length, MAX_FILE_BYTES);
});

test("pendenteDe finds login's pending review, ignoring case", async () => {
  const { gh, chamadas } = spy("11\tOutra\tc1\n12\tAna\tc2\n");
  assert.deepEqual(await gh.pendenteDe("o/r", 7, "ana"), { id: 12, commit: "c2" });
  assert.deepEqual(chamadas[0][1], ["api", "repos/o/r/pulls/7/reviews", "--paginate", "--jq", '.[] | select(.state == "PENDING") | [.id, .user.login, .commit_id] | @tsv']);
  assert.equal(await gh.pendenteDe("o/r", 7, "zed"), null);
  assert.equal(await createGitHub({ executar: ok("") }).pendenteDe("o/r", 7, "ana"), null);
});

test("pendenteDe refuses invalid input without calling gh", async () => {
  const { gh, chamadas } = spy("");
  for (const [s, n, l] of [["x", 1, "a"], ["o/r", 0, "a"], ["o/r", 1, "a b"], ["o/r", 1, 5]]) await assert.rejects(gh.pendenteDe(s, n, l), /GitHub/);
  assert.equal(chamadas.length, 0);
});

test("comentariosDoPendente reads body and comments", async () => {
  const calls = [];
  const gh = createGitHub({ executar: async (cmd, args) => {
    calls.push(args);
    return { status: 0, stdout: args.includes("--jq") && args[args.indexOf("--jq") + 1] === ".body" ? "corpo geral\n" : '{"caminho":"a.js","linha":3,"texto":"ruim"}\n{"caminho":"b.js","linha":null,"texto":"ok"}\n' };
  } });
  const r = await gh.comentariosDoPendente("o/r", 7, 12);
  assert.deepEqual(calls[0], ["api", "repos/o/r/pulls/7/reviews/12", "--jq", ".body"]);
  assert.deepEqual(calls[1], ["api", "repos/o/r/pulls/7/reviews/12/comments", "--paginate", "--jq", ".[] | {caminho: .path, linha: .line, original: .original_line, trecho: .diff_hunk, texto: .body} | @json"]);
  assert.deepEqual(r, { corpo: "corpo geral", comentarios: [{ caminho: "a.js", linha: 3, texto: "ruim" }, { caminho: "b.js", linha: null, texto: "ok" }] });
  await assert.rejects(gh.comentariosDoPendente("o/r", 7, "12"), /GitHub/);
  await assert.rejects(createGitHub({ executar: async (c, a) => ({ status: 0, stdout: a.includes(".body") ? "" : "lixo" }) }).comentariosDoPendente("o/r", 7, 12), /GitHub/);
});

// How GitHub returns comment of /reviews/<id>/comments (checked 16 Dec): line, original_line and side null, only
// position and diff_hunk. Before, line came from .line // .original_line and every comment got no line.
test("comentariosDoPendente: without line or original_line, line comes from diff_hunk", async () => {
  const trecho = "@@ -127,6 +127,7 @@ func x()\n \n \t// flags\n \tcmd.Flags()\n+\tnovo()";
  const lines = [
    { caminho: "cmd/a.go", linha: null, original: null, trecho, texto: "Nova." },
    { caminho: "src/b.ts", linha: null, original: null, trecho: "@@ -10,3 +10,2 @@\n ctx\n-removida", texto: "Lado antigo." },
    { caminho: "src/c.ts", linha: 42, original: 40, trecho, texto: "Com line." },
    { caminho: "src/d.ts", linha: null, original: 8, trecho, texto: "Só original." },
    { caminho: "src/e.ts", linha: null, original: null, trecho: null, texto: "Sem trecho." },
  ].map((c) => JSON.stringify(c)).join("\n");
  const gh = createGitHub({ executar: async (cmd, args) => ({ status: 0, stdout: args.at(-1) === ".body" ? "Ship.\n" : `${lines}\n` }) });
  const r = await gh.comentariosDoPendente("o/r", 7, 12);
  assert.deepEqual(r.comentarios.map((c) => [c.caminho, c.linha]), [["cmd/a.go", 130], ["src/b.ts", 11], ["src/c.ts", 42], ["src/d.ts", 8], ["src/e.ts", null]]);
});

test("lineFromHunk: last hunk line, on right side", () => {
  assert.equal(lineFromHunk("@@ -1,2 +1,3 @@\n a\n+b"), 2);
  assert.equal(lineFromHunk("@@ -5 +7 @@\n+x\n+y\n"), 8, "cabeçalho sem contagem e quebra no fim");
  assert.equal(lineFromHunk("@@ -20,4 +30,3 @@\n a\n-b\n-c"), 22, "removida leva o número antigo");
  assert.equal(lineFromHunk("@@ -1,2 +1,2 @@\n-a\n+b\n\\ No newline at end of file"), 1);
  assert.equal(lineFromHunk("@@ -1,9 +1,9 @@\n a\n@@ -50,2 +60,2 @@\n b\n+c"), 61, "o último cabeçalho vale");
  for (const bad of [null, "", "sem cabeçalho\n+x", "@@ -1 +1 @@", 7]) assert.equal(lineFromHunk(bad), null, String(bad));
});

test("checksDaCabeca counts pending and failures of check runs and statuses, read only", async () => {
  const sha = "a".repeat(40);
  const calls = [];
  const reply = (runs, status) => createGitHub({ executar: async (cmd, args) => {
    calls.push(args);
    return { status: 0, stdout: args[1].endsWith("/check-runs") ? runs : status };
  } });
  const gh = reply("completed\tsuccess\nin_progress\t\nqueued\t\ncompleted\tfailure\ncompleted\tskipped\ncompleted\ttimed_out\n", "success\npending\nerror\n");
  assert.deepEqual(await gh.checksDaCabeca("o/r", sha), { pendentes: 3, falharam: 3, total: 9 });
  assert.deepEqual(calls[0], ["api", `repos/o/r/commits/${sha}/check-runs`, "--paginate", "--jq", '.check_runs[] | [.status, (.conclusion // "")] | @tsv']);
  assert.deepEqual(calls[1], ["api", `repos/o/r/commits/${sha}/status`, "--jq", ".statuses[] | .state"]);
  assert.ok(calls.every((a) => !a.includes("-X") && !a.includes("-f") && !a.includes("--input")), "só leitura");
  assert.deepEqual(await reply("", "").checksDaCabeca("o/r", sha), { pendentes: 0, falharam: 0, total: 0 });
  assert.deepEqual(await reply("completed\tsuccess\n", "success\n").checksDaCabeca("o/r", sha), { pendentes: 0, falharam: 0, total: 2 });
  await assert.rejects(gh.checksDaCabeca("o/r", "main"), /GitHub/);
  await assert.rejects(gh.checksDaCabeca("../r", sha), /GitHub/);
});

test("enviarPendente posts COMMENT event and throws without leaking output", async () => {
  const { gh, chamadas } = spy("");
  assert.equal(await gh.enviarPendente("o/r", 7, 12), undefined);
  assert.deepEqual(chamadas[0][1], ["api", "-X", "POST", "repos/o/r/pulls/7/reviews/12/events", "-f", "event=COMMENT"]);
  const failure = createGitHub({ executar: async () => ({ status: 1, stdout: "ghp_SEGREDO".repeat(3), stderr: "HTTP 422\nghp_SEGREDO" }) });
  await assert.rejects(failure.enviarPendente("o/r", 7, 12), (e) => /GitHub/.test(e.message) && !/SEGREDO/.test(e.message));
  await assert.rejects(gh.enviarPendente("o/r", 7, 1.5), /GitHub/);
  await assert.rejects(gh.enviarPendente("../r", 7, 1), /GitHub/);
  assert.equal(chamadas.length, 1);
});

test("enviarPendente posts asked event only from closed list; any other becomes COMMENT", async () => {
  for (const [given, posted] of [["APPROVE", "APPROVE"], ["REQUEST_CHANGES", "REQUEST_CHANGES"], ["COMMENT", "COMMENT"], [undefined, "COMMENT"], ["approve", "COMMENT"], ["DISMISS", "COMMENT"], ["APPROVE -f body=x", "COMMENT"], [null, "COMMENT"]]) {
    const { gh, chamadas } = spy("");
    await gh.enviarPendente("o/r", 7, 12, given);
    assert.deepEqual(chamadas[0][1], ["api", "-X", "POST", "repos/o/r/pulls/7/reviews/12/events", "-f", `event=${posted}`], String(given));
  }
});

test("queryTerms: one term per argument; quoted phrase field stays whole", () => {
  assert.deepEqual(queryTerms("repo:AcmeLabs/caixa-de-ferramentas is:open review-requested:@me"), ["repo:AcmeLabs/caixa-de-ferramentas", "is:open", "review-requested:@me"]);
  assert.deepEqual(queryTerms('repo:a/b  label:"needs review" -author:x'), ["repo:a/b", 'label:"needs review"', "-author:x"]);
  assert.deepEqual(queryTerms("   "), []);
});

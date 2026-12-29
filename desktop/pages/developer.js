// What this computer still needs for the Developer, one step at a time: what is ready is ticked, only the first missing step is open, and at the end it says so.
const $ = (id) => document.getElementById(id), { escrever } = RevyTextos;
const steps = [...document.querySelectorAll("#passos > li")], inStep = (name, what) => document.querySelector(`[data-passo="${name}"] ${what}`);
const say = (name, text, kind = "") => { const m = inStep(name, ".msg"); escrever(m, text); m.className = `msg ${kind}`.trim(); };
// `busy`: the step at work, which stays open until it ends. `changing`: a ready step the person opened to use another account.
let busy = null, changing = null, finished = false, back = false;

async function draw({ focus = false } = {}) {
  const e = await window.revy.devEstado();
  const ready = { access: e.acesso, github: e.github.logado, claude: e.claude, browser: e.navegador };
  // Full access is a step of a local Revy only; there, Claude signs in on the dashboard.
  const shown = steps.filter((li) => { const name = li.dataset.passo; li.hidden = (name === "access" && e.acesso) || (name === "claude" && !e.server); return !li.hidden; });
  const missing = shown.filter((li) => !ready[li.dataset.passo]), open = busy ?? changing ?? missing[0]?.dataset.passo;
  for (const li of shown) {
    const name = li.dataset.passo, now = name === open;
    li.className = now ? "agora" : ready[name] ? "feito" : "falta";
    if (now) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
    li.querySelector(".passo").hidden = !now;
    const change = li.querySelector(".trocar"); if (change) change.hidden = now || !ready[name] || busy !== null;
  }
  inStep("github", ".detalhe").textContent = e.github.logado ? e.github.conta ?? "" : "";
  finished = missing.length === 0 && !open; back = missing.length === 0 && Boolean(open);
  $("tela").dataset.estado = finished ? "pronto" : "";
  escrever($("titulo"), finished ? "Tudo pronto" : "Preparar o Desenvolvedor");
  escrever($("sub"), finished ? (e.server ? "O Desenvolvedor já pode trabalhar neste computador. Deixe o Revy Agents aberto e peça uma tarefa." : "O Desenvolvedor já pode trabalhar. É só pedir uma tarefa.")
    : missing.length > 1 ? `Faltam ${missing.length} passos.` : missing.length ? "Falta 1 passo." : "Entre com a outra conta.");
  escrever($("abrir"), finished ? "Começar a usar" : back ? "Voltar" : "Fazer depois");
  $("abrir").className = finished ? "" : "link";
  // The button that was clicked is gone: the keyboard goes to what comes next.
  if (focus) (finished ? $("abrir") : inStep(open, ".fazer") ?? $("titulo")).focus();
}

async function work(name, wait, run) {
  if (busy) return;
  const button = inStep(name, ".fazer");
  busy = name; button.disabled = true; say(name, wait);
  for (const b of document.querySelectorAll(".trocar")) b.hidden = true;
  const r = await run().catch((e) => ({ ok: false, erro: e.message }));
  busy = null; button.disabled = false; $("caixa-codigo").hidden = true; $("barra").hidden = true; button.hidden = false;
  if (r.ok) changing = null;
  say(name, r.ok ? "" : r.erro, r.ok ? "" : "erro");
  await draw({ focus: true });
}

inStep("github", ".fazer").addEventListener("click", () => work("github", "Preparando…", () => window.revy.devGithub()));
inStep("claude", ".fazer").addEventListener("click", () => work("claude", "Entre pelo navegador que abriu. Na primeira vez o Claude é baixado antes, e isso leva uns minutos.", () => window.revy.devClaude()));
inStep("browser", ".fazer").addEventListener("click", () => { part = 0; work("browser", "Baixando…", () => window.revy.devNavegador()); });
for (const b of document.querySelectorAll(".trocar")) b.addEventListener("click", () => { changing = b.closest("li").dataset.passo; draw({ focus: true }); });

window.revy.aoCodigoDoGithub((code) => {
  $("codigo").textContent = code;
  $("caixa-codigo").hidden = false; inStep("github", ".fazer").hidden = true;
  say("github", "Cole o código na página do GitHub e autorize. Esta tela segue sozinha.");
  $("abrir-github").focus();
});
$("abrir-github").addEventListener("click", () => { navigator.clipboard.writeText($("codigo").textContent).catch(() => {}); window.revy.abrirLink("https://github.com/login/device"); });

// The download comes in parts, and its lines are for a terminal: "Downloading Chrome for Testing…" opens a part, "|■■■   |  80% of 98 MiB" is how far it is.
let part = 0;
window.revy.aoAndamentoDoNavegador((line) => {
  if (/^Downloading /.test(line)) part += 1;
  const m = /(\d+)% of ([\d.]+) MiB/.exec(line);
  if (!m) return;
  $("barra").hidden = false; inStep("browser", ".fazer").hidden = true; $("barra").setAttribute("aria-valuenow", m[1]); $("barra").style.setProperty("--v", m[1] / 100);
  say("browser", `Baixando a parte ${Math.max(part, 1)}: ${m[1]}% de ${Math.round(m[2])} MB`);
});

for (const a of document.querySelectorAll("a[data-externo]")) a.addEventListener("click", (e) => { e.preventDefault(); window.revy.abrirLink(a.href); });
$("abrir").addEventListener("click", () => { if (back && !busy) { changing = null; draw({ focus: true }); } else window.revy.abrirPainel(); });
// They may have turned Full access on, or signed in elsewhere, and come back.
addEventListener("focus", () => { if (!busy && !finished) draw(); });
draw();

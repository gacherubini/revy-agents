// Restoring a backup: the file and its key, what is in it, the yes when something is already here, the wait and the end. The app does the
// work and answers with codes (local/restore.mjs); the sentences are here. Nothing of the person's changes before `confirm`.
const $ = (id) => document.getElementById(id);
const { escrever: write } = RevyTextos;
const screen = $("screen"), sections = [...document.querySelectorAll("section[data-step]")], bridge = window.revy.restore;
const sectionOf = (step) => sections.find((s) => s.dataset.step === step);

// `opened`: the summary of the open backup. `round`: each wait has its number; what ends after the person left it is not for the screen.
// `retry` and `back`: what the two buttons of a stopped restore do.
let opened = null, answer = null, meter = null, round = 0, retry = null, back = null;

// ---- values, in the language of the screen ----
const locale = () => (RevyTextos.atual() === "en" ? "en-US" : "pt-BR");
const day = (ms) => new Date(ms).toLocaleDateString(locale(), { dateStyle: "long" });
const hour = (ms) => new Date(ms).toLocaleTimeString(locale(), { timeStyle: "short" });
// Rounded up: of what is missing, a little less would not do.
const size = (bytes) => (bytes < 1e9 ? `${Math.max(1, Math.ceil(bytes / 1e6))} MB` : `${(Math.ceil(bytes / 1e8) / 10).toLocaleString(locale())} GB`);
const backupOf = (owner) => (owner ? `Backup de ${owner}` : "Backup sem o nome do dono");
const isDatabase = (path) => /[\\/]banco[\\/]pg$/.test(path);
function looseName(paths) {
  const databases = paths.filter(isDatabase).length;
  if (databases === paths.length) return "Banco das conversas";
  return databases ? "Dados dos agentes e banco das conversas" : "Dados dos agentes";
}
const lines = (box, paths) => box.replaceChildren(...paths.map((path) => Object.assign(document.createElement("span"), { className: "path", textContent: path })));

// ---- the steps ----
function paint() {
  if (!opened) return;
  const { madeAt, bytes, owner, hadFullAccess, existing } = opened, install = existing?.kind === "install", paths = existing?.paths ?? [];
  const date = `${day(madeAt)}, ${hour(madeAt)}`;
  write($("made-at"), date);
  write($("owner"), backupOf(owner));
  write($("size"), size(bytes));
  $("folder-field").hidden = install;
  $("had-full-access").hidden = !hadFullAccess;
  write($("summary-go"), existing ? "Continuar" : "Restaurar");

  write($("comes-in"), backupOf(owner));
  write($("comes-in-date"), date);
  for (const id of ["goes-out-row", "copy-first"]) $(id).hidden = !install;
  $("aside-row").hidden = !paths.length;
  write($("aside"), looseName(paths));
  lines($("aside-paths"), paths);
  if (install) {
    write($("replace-title"), "Substituir o Revy Agents que já está aqui?");
    write($("replace-sub"), "O backup entra na mesma pasta e toma o lugar dele. Os dois não se juntam.");
    write($("goes-out"), `Revy Agents de ${existing.owner}`);
    write($("goes-out-folder"), existing.folder);
    write($("yes-text"), `Sim, quero substituir o Revy Agents de ${existing.owner} que está neste computador.`);
    write($("replace-go"), "Substituir e restaurar");
  } else {
    write($("replace-title"), "Há dados de um Revy Agents antigo aqui");
    write($("replace-sub"), "O app não sabe de quem são, então não apaga nada: guarda tudo numa pasta ao lado, com a data no nome.");
    write($("yes-text"), "Sim, pode pôr esses dados de lado.");
    write($("replace-go"), "Pôr de lado e restaurar");
  }

  if (!answer?.ok) return;
  const { keptCopy, setAside, backupFolder } = answer;
  write($("done-sub"), `O seu Revy Agents está como em ${day(madeAt)}, às ${hour(madeAt)}.`);
  $("kept-row").hidden = !keptCopy;
  write($("kept"), keptCopy ?? "");
  $("set-aside-row").hidden = !setAside.length;
  lines($("set-aside"), setAside);
  $("backups-row").hidden = !backupFolder;
  write($("backups-now"), backupFolder?.now ?? "");
  if (backupFolder) write($("backups-before"), `A pasta de antes, ${backupFolder.before}, não existe neste computador. Dá para trocar em Ajustes › Backup.`);
}

function go(step, focus = sectionOf(step).querySelector("h1")) {
  for (const section of sections) section.hidden = section.dataset.step !== step;
  screen.dataset.step = step;
  $("languages").hidden = step === "wait" || step === "done";
  showKey(false);
  paint();
  scrollTo(0, 0);
  focus.focus({ preventScroll: focus.tagName === "H1" });
}

function notice(step, [title, text] = []) {
  const box = sectionOf(step).querySelector(".notice.error");
  box.hidden = !title;
  write(box.querySelector("strong"), title ?? "");
  write(box.querySelector("p"), text ?? "");
}
// A field's error takes the place of its hint, for who sees and for who hears.
function fieldError(name, sentence = "") {
  const hint = $(`${name}-hint`), error = $(`${name}-error`), input = $(name);
  write(error, sentence);
  error.hidden = !sentence;
  if (hint) hint.hidden = Boolean(sentence);
  if (sentence) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
  if (sentence || hint) input.setAttribute("aria-describedby", sentence ? error.id : hint.id);
  else input.removeAttribute("aria-describedby");
}
function showKey(yes) {
  $("key").type = yes ? "text" : "password";
  write($("show-key"), yes ? "Esconder" : "Mostrar");
}

// ponytail: the weights and seconds are guesses for a backup of a few hundred MB; the app's notices correct the bar. Measure if it jumps.
const STEPS = { check: [0.04, 2], keep: [0.28, 20], files: [0.24, 15], chats: [0.36, 20], place: [0.08, 2] };
function wait(title, sub, steps, { cancel = false } = {}) {
  write($("wait-title"), title);
  write($("wait-sub"), sub);
  for (const li of $("steps").children) li.hidden = !steps.some(({ id }) => id === li.dataset.passo);
  $("steps").hidden = steps.length === 1;
  $("cancel-row").hidden = !cancel;
  $("retry-row").hidden = true;
  delete screen.dataset.estado;
  notice("wait");
  meter?.stop();
  meter = RevyMeter($("wait"), { steps });
  go("wait");
  return ++round;
}
window.revy.aoProgresso((p) => meter?.receive(p));

// The wait stopped. `back` null: there is nowhere to go before this is solved.
function stopped(title, sub, why, actions) {
  ({ retry, back } = actions);
  meter.receive({ erro: title });
  screen.dataset.estado = "erro";
  write($("wait-title"), title);
  write($("wait-sub"), sub);
  notice("wait", why);
  $("cancel-row").hidden = true;
  $("retry-row").hidden = false;
  $("back-from-error").hidden = !back;
  $("wait-title").focus();
}

// ---- opening ----
const noSpace = ({ missing, disk }) => ["Falta espaço no disco", `Faltam ${size(missing)} no disco ${disk}. Libere espaço e tente de novo. Nada mudou neste computador.`];
const NOT_OPENED = {
  "wrong-key-or-damaged": () => ["O backup não abriu", "A chave não é a deste arquivo, ou o arquivo está danificado ou veio pela metade. Confira a chave; se ela estiver certa, baixe ou copie o arquivo de novo."],
  "not-a-backup": () => ["Este arquivo não é um backup do Revy Agents", "O nome do backup começa com “openclaw” e termina em “.gbb”. Escolha outro arquivo."],
  incomplete: () => ["Este backup está incompleto", "Falta uma parte dele, e restaurar traria o Revy Agents pela metade. Escolha o backup de outro dia."],
  "server-without-docker": () => ["Este backup é de um servidor sem Docker", "Ele não leva a pasta inteira da Revy, então não dá para restaurar no app. Servem os backups do app e do Docker."],
  "newer-version": () => ["Este backup é de uma versão mais nova", "Atualize o app e tente de novo: no ícone do Revy Agents perto do relógio, escolha “Procurar atualização”."],
  "no-space": noSpace,
  failed: ({ text }) => ["O backup não abriu", text],
};

async function openBackup() {
  const key = $("key").value.trim();
  notice("file");
  fieldError("file", $("file").value ? "" : "Escolha o arquivo do backup.");
  fieldError("key", !key ? "Cole a chave do backup." : key.length === 44 ? "" : `Essa chave tem ${key.length} caracteres, e a do backup tem 44. Copie a chave inteira.`);
  if (!$("file").value) return $("choose-file").focus();
  if (key.length !== 44) return $("key").focus();

  const mine = wait("Abrindo o backup", "Nada muda neste computador ainda.", [{ id: "open", peso: 1, tau: 15 }], { cancel: true });
  const result = await bridge.open(key);
  if (mine !== round) return;
  if (result.ok) {
    opened = result.summary;
    answer = null;
    $("yes").checked = false;
    fieldError("folder");
    fieldError("yes");
    notice("summary");
    return go("summary");
  }
  const why = NOT_OPENED[result.code];
  if (why) notice("file", why(result));
  const wrongKey = result.code === "wrong-key-or-damaged";
  go("file", wrongKey ? $("key") : undefined);
  if (wrongKey) $("key").select();
}

// Leaving before the yes: what was opened goes, and the file and the key stay on the screen for another try.
async function giveUp(why) {
  round++;
  opened = null;
  notice("file", why);
  go("file");
  const failed = await bridge.cancel();
  if (failed?.text) notice("file", ["O backup aberto não foi apagado", failed.text]);
}

// ---- restoring ----
const STUCK = ["Falta uma pasta do Revy Agents", "Outro programa está usando uma pasta do Revy Agents, ou o disco onde ela fica está desligado. Feche o que estiver aberto nela, ligue o disco e tente de novo."];
const COPY_FAILED = {
  folder: ({ folder }) => `O app não conseguiu gravar em ${folder}. Libere a escrita nessa pasta e tente de novo.`,
  database: () => "O banco de dados que está aqui não ligou, ou não deu para copiá-lo. Tente de novo; se repetir, reinicie o computador.",
  files: () => "Um arquivo do Revy Agents que está aqui não pôde ser lido. Feche o que estiver usando a pasta dele e tente de novo.",
};
const NOT_RESTORED = {
  "no-space": ({ missing, disk }) => ["Falta espaço no disco", `Faltam ${size(missing)} no disco ${disk}. Libere espaço e tente de novo.`],
  "copy-failed": (result) => ["A cópia do que está aqui falhou", COPY_FAILED[result.reason](result)],
  "database-failed": () => ["Não deu para preparar as conversas", "O banco de dados não ligou. Tente de novo; se repetir, reinicie o computador."],
  "place-failed": ({ step, folder }) => (step === "place"
    ? ["Não deu para pôr os arquivos no lugar", `Outro programa está usando a pasta ${folder}. Feche o que estiver aberto nela e tente de novo.`]
    : ["Não deu para preparar os arquivos", `O app não conseguiu gravar junto da pasta ${folder}. Confira se ela pode ser usada e tente de novo.`]),
};
const FOLDER_REFUSED = {
  "folder-in-use": "Essa pasta já tem outras coisas. Escolha uma pasta vazia (ou a de um Revy Agents que já existia).",
  "folder-of-another-install": "Nessa pasta já existe um Revy Agents que este app não conhece. Escolha outra pasta: nada dele será apagado.",
};

// `request` null: the page opened again in the middle, and follows the restore that is running.
async function restore(request) {
  const install = opened.existing?.kind === "install", form = opened.existing ? "replace" : "summary";
  for (const step of ["summary", "replace"]) notice(step);
  fieldError("folder");
  wait("Restaurando o backup", "Deixe o computador ligado até terminar. Se ele desligar, o app desfaz o que ficou pela metade quando abrir de novo.",
    Object.entries(STEPS).filter(([id]) => install || id !== "keep").map(([id, [peso, tau]]) => ({ id, peso, tau })));
  const result = await (request ? bridge.confirm(request) : bridge.confirm());
  if (result.ok) {
    answer = result;
    $("key").value = "";
    return go("done");
  }
  const again = () => (request ? restore(request) : go("summary"));
  if (result.stuck) return stopped("A restauração parou", "Falta pôr de volta uma parte do que havia neste computador. Nada foi apagado.", STUCK, { retry: again, back: null });
  if (FOLDER_REFUSED[result.code] && !install) {
    fieldError("folder", FOLDER_REFUSED[result.code]);
    return go("summary", $("choose-folder"));
  }
  if (result.code === "no-space" && result.step === "check") { notice(form, noSpace(result)); return go(form); }
  const why = NOT_RESTORED[result.code];
  if (!why) return giveUp(["Algo mudou neste computador", "Abra o backup de novo para ver o que há aqui agora. Nada foi trocado."]);
  stopped("A restauração parou", install ? "O Revy Agents que estava aqui continua como antes. O seu backup também continua inteiro." : "Nada ficou pela metade neste computador. O seu backup continua inteiro.",
    why(result), { retry: again, back: () => go("summary") });
}
const chosen = () => ({ folder: $("folder").value, fullAccess: document.querySelector('input[name="access"]:checked').value === "full", replace: $("yes").checked });

// The app closed in the middle of a restore: when it is undone, or ended, the app itself goes on to its first screen.
async function undoing(finishing = false) {
  const [title, sub] = finishing
    ? ["Terminando a restauração", "O app fechou quando já estava tudo no lugar. Falta só terminar."]
    : ["Voltando ao que era antes", "O app fechou no meio da restauração. Ele está pondo de volta o que havia neste computador."];
  wait(title, sub, [{ id: "undo", peso: 1, tau: 5 }]);
  if ((await bridge.undo()) === "stuck") stopped("Ainda não deu para voltar ao que era antes", "Falta pôr de volta uma parte do que havia neste computador. Nada foi apagado.", STUCK, { retry: () => undoing(), back: null });
}

// ---- what the person does ----
const on = (id, event, act) => $(id).addEventListener(event, (e) => { if (event === "submit") e.preventDefault(); act(e); });
on("choose-file", "click", async () => {
  const file = await bridge.chooseFile();
  if (!file) return;
  $("file").value = file.name;
  fieldError("file");
  notice("file");
  $("key").focus();
});
on("show-key", "click", () => showKey($("key").type === "password"));
on("file-form", "submit", openBackup);
on("leave", "click", () => window.revy.voltar());
on("cancel", "click", () => giveUp());
on("choose-folder", "click", async () => {
  const folder = await window.revy.escolherPasta();
  if (!folder) return;
  $("folder").value = folder;
  fieldError("folder");
});
on("summary-form", "submit", () => (opened.existing ? go("replace") : restore(chosen())));
on("back-to-file", "click", () => giveUp());
on("yes", "change", () => fieldError("yes"));
on("replace-form", "submit", () => {
  if ($("yes").checked) return restore(chosen());
  fieldError("yes", "Marque o sim para continuar.");
  $("yes").focus();
});
on("back-to-summary", "click", () => go("summary"));
on("retry", "click", () => retry());
on("back-from-error", "click", () => back());
on("open-app", "click", () => { $("open-app").disabled = true; bridge.openApp(); });
// Dates and sizes are written in the language: the rest language.js already changed.
for (const option of document.querySelectorAll('input[name="idioma"]')) option.addEventListener("change", paint);

for (const name of ["file", "key", "folder"]) fieldError(name);
window.revy.pastaPadrao().then((folder) => { $("folder").value ||= folder; });
bridge.resume().then((now) => {
  if (now?.doing === "undoing" || now?.doing === "finishing") return undoing(now.doing === "finishing");
  if (!now) return go("file");
  opened = now.summary;
  restore(null);
});

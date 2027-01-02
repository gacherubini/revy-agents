// Restoring a backup in the app. `open` decrypts the file into a folder only the person reads, inside the app's data, and says what is in
// it: nothing of theirs changes. `restore` puts it in place. Does not depend on Electron.
//
// What `restore` builds stays in private folders (stages) beside each final place, and only then goes there by renaming, which needs no
// room and no time. With a yes it also takes the place of the installation that is here, after a copy of it (keep-copy, in task.mjs): the old
// pieces wait in the same stages until the end. What no installation explains only gets another name.
// <data>/restore.json (the journal) says where the stages are and, from the first renaming on, what goes where: with it a failure, or the
// next start of an app that closed in the middle, undoes everything. Once everything is in its place it says so (`placed`), and from
// there it only goes forward: what is missing is to save the app's configuration and delete the stages.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { lstat, mkdir, readdir, rename, rm, statfs } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, parse, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { bancoEmbutido } from "./database.mjs";
import { garantirNode, killLooseTask, limparSobrasDoLocal, matarArvore, rodarTarefa, tirarQuarentena } from "./local-mode.mjs";
import { pastasDeDados } from "./paths.mjs";

// Electron's `fs` takes a .asar file for a folder: it could neither copy nor delete a project that has one. The app itself isn't packed in one.
process.noAsar = true;

// What the screen shows when the problem is this computer, and not the file or the key. The cause goes to the log.
const NOT_OPENED = "Não deu para abrir o backup. Tente de novo.";
const NOT_ERASED = "Não deu para apagar o backup aberto. Feche e abra o Revy Agents.";

const STAGE = ".revy-restoring-", BEFORE = "antes-de-restaurar-"; // the second is in the guides
// The date and time of this computer's clock, good for a file name.
const timeStamp = (now = new Date()) => new Date(now - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replaceAll(":", "");
const MB = 1024 * 1024;
// ponytail: an estimate. Chats take about 5 times their compressed dump; an empty database and its logs, 200 MB. Measure if it refuses too much.
const databaseSize = (dump) => 200 * MB + 5 * dump;
// A disk that filled up although the numbers said it would fit: free at least this.
const SOME_ROOM = 200 * MB;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
// A database server that a killed process was turning on takes a moment to show up, and only then can be turned off.
const serverShowsUp = () => pause(500);

const firstExisting = (path) => { while (!existsSync(path) && dirname(path) !== path) path = dirname(path); return path; };
const sizeOr0 = (file) => { try { return statSync(file).size; } catch { return 0; } };

// Free space where the folder is, and the disk's name as the person knows it.
async function spaceOf(folder) {
  const { bavail, bsize } = await statfs(folder);
  return { bytes: bavail * bsize, disk: diskName(realpathSync(folder)) };
}
function diskName(folder) {
  if (process.platform !== "darwin") return parse(folder).root.replace(/\\$/, "");
  const [, volumes, name] = folder.split("/");
  if (volumes === "Volumes" && name) return name;
  try { return readdirSync("/Volumes").find((n) => realpathSync(join("/Volumes", n)) === "/") ?? "Macintosh HD"; } catch { return "Macintosh HD"; }
}

// On Windows an antivirus or the search may hold a file that was just written.
async function move(from, to) {
  for (let left = 20; ; left--) {
    try { return await rename(from, to); } catch (e) {
      if (!left || !["EPERM", "EACCES", "EBUSY"].includes(e.code)) throw e;
      await pause(100);
    }
  }
}

// Tried again as a whole, for a process still letting go of a file. Not with rm's own `maxRetries`, which multiply at every level of
// folders: with a file locked for good, it would never end.
async function remove(folder) {
  for (let left = 10; ; left--) {
    try { return await rm(folder, { recursive: true, force: true }); } catch (e) {
      if (!left) throw e;
      // A read-only folder that came in the backup doesn't let its files go.
      if (process.platform !== "win32") spawnSync("/bin/chmod", ["-R", "u+rwX", folder], { stdio: "ignore" });
      await pause(100);
    }
  }
}

// Did any file of the folder change from `since` on? One that can't be looked at may have. The Mac writes .DS_Store when the folder is looked at.
async function changedSince(folder, since) {
  try {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) { if (await changedSince(path, since)) return true; }
      else if (entry.name !== ".DS_Store") {
        const { mtimeMs, ctimeMs } = await lstat(path);
        if (Math.max(mtimeMs, ctimeMs) >= since) return true;
      }
    }
    return false;
  } catch { return true; }
}

// `data`: the app's data folder; `home`: the person's; `exe`: the executable becoming Node; `currentInstall()`: { owner, folder } of the
// installation this app already has, also turned off, or null (no folder, no installation); `saveInstall(change)`: writes the restored one in
// the app's configuration; `freeSpace(folder)`: { bytes, disk }.
export function createRestore({ data, home, exe = process.execPath, resources, currentInstall, saveInstall, freeSpace = spaceOf, log = () => {} }) {
  // A fixed name: after a crash the next start knows what to delete.
  const folder = join(data, "restore-open"), journal = join(data, "restore.json");
  const places = pastasDeDados(data), database = join(places.banco, "pg");
  // One at a time. `opening`: the last open, which `stop` cuts in the middle. `opened`: what `restore` needs of it.
  let queue = Promise.resolve(), opening = null, opened = null;
  // `building`: the process of the restore that is running. `leaving`: a `discard` came, so it stops there.
  let building = null, leaving = false;
  const inTurn = (work) => { const turn = queue.then(work); queue = turn.catch(() => {}); return turn; };
  function stop() {
    if (!opening) return;
    opening.discarded = true;
    if (opening.child) opening.stopped = matarArvore(opening.child);
  }

  async function erase() {
    opened = null;
    try { await remove(folder); } catch (e) {
      log(`restore: opened backup not deleted: ${e.code}`);
      throw new Error(NOT_ERASED);
    }
  }

  function task(step, request, options) {
    const node = garantirNode(exe);
    tirarQuarentena({ exe, node, postgres: resources.postgres, log });
    return rodarTarefa(step, { motor: resources.motor, ...request }, { node, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, ...options });
  }

  // `needs`: [folder, bytes] pairs. What is missing on the first disk where they don't fit, or null.
  async function noRoom(needs) {
    const disks = new Map();
    for (const [where, bytes] of needs) {
      const { bytes: free, disk } = await freeSpace(firstExisting(where)), sum = disks.get(disk) ?? { free, need: 0 };
      disks.set(disk, { ...sum, need: sum.need + bytes });
    }
    for (const [disk, { free, need }] of disks) if (need > free) return { missing: need - free, disk };
    return null;
  }
  const filledUp = async (needs) => (await noRoom(needs)) ?? { missing: SOME_ROOM, disk: (await freeSpace(firstExisting(needs[0][0]))).disk };

  // ---- putting in place ----

  const fromEngine = (path) => import(pathToFileURL(join(resources.motor, ...path.split("/"))).href);
  // The engine's writer of state files, loaded before `restore` or `recover` write the journal.
  let writeAtomic;
  const loadWriter = async () => { writeAtomic ??= (await fromEngine("ops/common/util.mjs")).gravarAtomico; };
  // `flush`: the power may go right after the first renaming.
  const note = (record) => writeAtomic(journal, JSON.stringify(record), 0o600, { flush: true });
  // null when there is none. One that is there and can't be read rejects: taken for none, the app would go on over pieces half exchanged.
  const readJournal = () => { try { return JSON.parse(readFileSync(journal, "utf8")); } catch (e) { if (e.code === "ENOENT") return null; throw e; } };
  const databaseIn = (folder) => bancoEmbutido({ bin: resources.postgres, dados: folder, log });

  // Everything as before the restore. What had already gone is renamed back; a piece still at `from` never left it.
  async function undo({ placed, ...record }) {
    if (placed) note(record);
    for (const { from, to, old } of [...(record.moves ?? [])].reverse()) {
      if (!existsSync(to)) {
        // In neither place: its disk isn't here. Ending now would forget the way back and delete the copy.
        if (old && !existsSync(from)) throw Object.assign(new Error("piece missing"), { code: "ENOENT" });
        continue;
      }
      // Another program made this one again meanwhile (an OpenClaw the person has on does): it gives way, and isn't deleted either.
      if (old && existsSync(from)) await move(from, `${from}-${BEFORE}${timeStamp()}-2`);
      if (!existsSync(from)) await move(to, from);
    }
    if (record.emptyFolder) await mkdir(record.emptyFolder, { recursive: true });
    await clean(record);
  }
  // What is left over. What can't go now stays for the next start, and `old` is what an earlier restore already left; by then there is nothing
  // to rename back, and the journal says so with `leftovers`.
  async function clean({ stages, copy, done, moves, old = [] }) {
    try {
      // First the journal without the moves: from here on nothing may be renamed back, whatever the person puts there.
      // With none, a full disk that refuses the journal is only freed by deleting.
      try { note({ stages, copy, done, old, leftovers: true }); } catch (e) { if (moves?.length) throw e; }
      for (const folder of [database, join(stages.data, "pg"), join(stages.data, "no-pg")]) await databaseIn(folder).parar(); // a build or a copy cut in the middle left it on
      let held = null;
      for (const path of [...Object.values(stages), copy, ...old]) {
        if (!path || ![STAGE, BEFORE].some((mark) => basename(path).startsWith(mark))) continue;
        if (existsSync(dirname(path))) await remove(path).catch((e) => { held = e; });
        else held = { code: "ENOENT" }; // its disk isn't here
      }
      if (held) throw held;
      await rm(journal, { force: true });
    } catch (e) { log(`restore: leftovers not deleted, they stay for the next start: ${e.code}`); }
  }
  // Takes what the journal has to one of the two ends. Rejects when a piece can't be renamed back.
  async function settle(record) {
    if (record.placed) try {
      saveInstall(record.placed);
      await clean({ ...record, copy: undefined, done: true }); // the copy stays: it is the person's
      return "finished";
    } catch (e) { log(`restore: configuration not saved: ${e.code}`); }
    else if (record.done) { await clean(record); return "finished"; }
    await undo(record);
    return "undone";
  }
  // Nothing of Revy Agents may be on while its pieces change places.
  async function turnOff(workspace) {
    await limparSobrasDoLocal({ dados: data, exe, recursos: resources, workspace, log }).catch((e) => log(`restore: sweep: ${e.code}`));
    await databaseIn(database).parar();
  }

  // Why the backup can't go to this folder: a code, or null. An empty one, or one that doesn't exist yet, is good.
  async function folderProblem(target) {
    if (existsSync(join(target, "config", "cliente.json"))) return "folder-of-another-install";
    const { temOutrasCoisas } = await import(pathToFileURL(join(resources.motor, "ops", "operations", "install-workspace.mjs")).href);
    try { return temOutrasCoisas(target) ? "folder-in-use" : null; } catch { return "folder-in-use"; } // a file, or a folder that can't be read
  }
  const hasThings = (path) => { try { return readdirSync(path).length > 0; } catch { return existsSync(path); } };
  const stateFolder = (perfil) => join(home, `.openclaw${perfil && `-${perfil}`}`);
  // What of a Revy Agents is on this computer and a backup of this `perfil` would find in its way: the app's installation, or null, and the
  // `loose` paths no installation explains, which are never deleted.
  async function whatIsHere(perfil) {
    const install = currentInstall(), loose = [], state = stateFolder(perfil);
    let here = null;
    if (install) {
      const { lerCliente } = await fromEngine("ops/common/client.mjs");
      // Without a profile to read (a damaged cliente.json) it has no state here: ~/.openclaw may be the person's own OpenClaw.
      const own = lerCliente(install.folder, { registrar() {} }).perfil ?? "";
      here = { folder: existsSync(install.folder) ? realpathSync(install.folder) : install.folder, perfil: own, state: own && stateFolder(own) };
    } else if (existsSync(join(database, "PG_VERSION"))) loose.push(database);
    if (state !== here?.state && hasThings(state)) loose.push(state);
    return { install: here, loose };
  }

  // `copiedAt`: when the copy of the installation here started.
  async function place({ target, here, built, record, stamp, copiedAt, config }, tell) {
    const { stages } = record, { install, loose } = here, { perfil } = opened;
    const tellMoved = (part) => tell({ passo: "place", texto: "Pondo tudo no lugar", fracao: part * 0.95, teto: 0.95 });
    tellMoved(0);
    // Checked again: building took minutes.
    const problem = (!install && (await folderProblem(target))) || (JSON.stringify(await whatIsHere(perfil)) === JSON.stringify(here) ? null : "needs-yes");
    if (problem) throw Object.assign(new Error(problem), { refusal: problem });
    const setAside = (from) => ({ from, to: `${from}-${BEFORE}${stamp}`, old: true }), replaced = (from, stage) => ({ from, to: join(stage, "before"), old: true });
    const old = [], aside = loose.map(setAside);
    // What the person wrote after the copy started may not be in it: then the old folder isn't deleted either.
    if (install) for (const [from, stage] of [[target, stages.folder], [install.state, stages.home]]) {
      if (!existsSync(from)) continue;
      if (await changedSince(from, copiedAt)) aside.push(setAside(from));
      else old.push(replaced(from, stage));
    }
    if (install) old.push(replaced(database, stages.data));
    // A login made while it was being built stays.
    const entering = built.moves.filter(({ to, login }) => !(login && existsSync(to)));
    const moves = [...[...old, ...aside].filter(({ from }) => existsSync(from)), ...entering];
    Object.assign(record, { moves, emptyFolder: !install && existsSync(target) ? target : null });
    note(record);
    // Empty, or with only what the system puts in a folder; of the other two, what a start cut in the middle left.
    for (const empty of [target, database, stateFolder(perfil)]) if (!moves.some(({ from }) => from === empty)) await remove(empty);
    for (const [i, { from, to }] of moves.entries()) {
      await mkdir(dirname(to), { recursive: true, mode: 0o700 });
      await move(from, to);
      tellMoved((i + 1) / moves.length);
    }
    note(Object.assign(record, { placed: config }));
    saveInstall(config);
    return aside.map(({ to }) => to);
  }

  async function restoreOpened({ target, fullAccess, replace }, onProgress) {
    const { key, name, perfil, sizes, slug, owner } = opened;
    let step = "check";
    const tell = (notice) => { step = notice.passo; onProgress(notice); };
    const refuse = (code, { cause, ...more } = {}) => { log(`restore: stopped at ${step}: ${code}${cause ? ` (${cause})` : ""}`); return { ok: false, code, step, ...more }; };
    tell({ passo: "check", texto: "Conferindo este computador", fracao: 0, teto: 0.9 });
    // One that could not be undone comes first: its journal is the only way back.
    await loadWriter();
    let left;
    try {
      const pending = readJournal();
      if (pending) await settle(pending);
      left = readJournal();
    } catch (e) { return refuse("place-failed", { cause: e.code ?? e.name, stuck: true }); }
    // What still could not be deleted: the new journal takes the place of that one, and must not forget it.
    const old = left ? [...Object.values(left.stages), left.copy, ...(left.old ?? [])].filter(Boolean) : [];
    const here = await whatIsHere(perfil), { install } = here;
    if ((install || here.loose.length) && replace !== true) return refuse("needs-yes");
    if (install) target = install.folder; // the app has one database: in another folder, the old one would be left without it
    else {
      if (typeof target !== "string" || !isAbsolute(target)) return refuse("folder-in-use");
      target = resolve(target);
      if (existsSync(target)) target = realpathSync(target); // a link: what goes in place is the folder it leads to
      const problem = await folderProblem(target);
      if (problem) return refuse(problem, { folder: target });
    }
    if (install || here.loose.length) await turnOff(target);

    const needs = { files: [[dirname(target), sizes.workspace], [home, sizes.state]], chats: [[data, databaseSize(sizes.dump)]] };
    let copies, short;
    if (install) try {
      const { files, database: tables, backups } = await task("weigh-install", { workspace: target, state: install.state, home, database });
      // While it is made, the copy is there three times: as it is, compressed and encrypted.
      needs.keep = [[home, 3 * (files + tables)]];
      needs.kept = [[backups, files + tables]];
      copies = backups;
    } catch (e) { step = "keep"; return refuse("copy-failed", { reason: "files", cause: e.message }); }
    try { short = (install && await noRoom(needs.keep)) || (await noRoom([...(needs.kept ?? []), ...needs.files, ...needs.chats])); } catch (e) { return refuse("place-failed", { cause: e.code, folder: target }); } // a disk that isn't there
    if (short) return refuse("no-space", short);

    const id = STAGE + randomBytes(6).toString("hex"), stamp = timeStamp(), stages = { folder: join(dirname(target), id), home: join(home, `${id}-home`), data: join(data, `${id}-data`) };
    // `copy`: only what gets to the end keeps it. Undone, everything it holds is in its place again.
    const record = { stages, old, ...(install && { copy: join(copies, BEFORE + stamp) }) };
    let failure;
    try {
      note(record);
      await mkdir(dirname(target), { recursive: true });
      for (const stage of Object.values(stages)) await mkdir(stage, { mode: 0o700 });
      const common = { key, home, database, stages, postgres: resources.postgres };
      // The process that builds outlives an app that dies: the next start needs its number.
      const inJournal = { aoProgresso: tell, onStart: (child) => { building = child; note({ ...record, pid: child.pid }); if (leaving) matarArvore(child); } };
      const copiedAt = Date.now();
      const kept = install && await task("keep-copy", { ...common, workspace: target, perfil: install.perfil, state: install.state, folder: record.copy }, inJournal);
      const built = kept?.code ? kept : await task("build-restore", { ...common, opened: join(folder, "files"), name, perfil, folder: target, fullAccess: fullAccess === true, ghConfig: places.ghConfig }, inJournal);
      if (leaving) throw new Error("discarded");
      if (built.moves) {
        // The configuration of an installation already prepared: the app opens inside it, without the first setup.
        const setAside = await place({ target, here, built, record, stamp, copiedAt, config: { modo: "local", workspace: target, dono: slug, endereco: null, conectarVisto: true } }, tell);
        // From here on it is restored: what can't be deleted now goes at the next start.
        await clean({ ...record, copy: undefined, done: true });
        await erase().catch(() => {});
        onProgress({ passo: "place", texto: "Pondo tudo no lugar", fracao: 1, teto: 1 });
        return { ok: true, workspace: target, owner, keptCopy: kept?.file ?? null, setAside, backupFolder: built.backupFolder };
      }
      failure = built;
    } catch (e) { failure = { code: e.refusal ?? (e.code === "ENOSPC" ? "no-space" : { keep: "copy-failed", chats: "database-failed" }[step] ?? "place-failed"), cause: e.code ?? "stopped" }; }
    building = null;
    if (leaving) await serverShowsUp();
    let stuck = false;
    try { await undo(record); } catch (e) { stuck = true; log(`restore: not undone, stays for the next start: ${e.code}`); }
    const { code, cause, reason = "files" } = failure;
    return refuse(code, {
      cause,
      ...(code === "no-space" && await filledUp(needs[step] ?? needs.files)),
      ...(code === "copy-failed" && { reason, folder: copies }),
      ...((code.startsWith("folder") || code === "place-failed") && { folder: target }),
      ...(stuck && { stuck }),
    });
  }

  return {
    // { ok: true, summary } or { ok: false, code }. `summary.existing`: null, { kind: "install", owner, folder } for what `restore` would
    // replace, or { kind: "leftovers" }; `paths` is what it would set aside, with either. The codes: wrong-key-or-damaged, not-a-backup,
    // incomplete, server-without-docker, newer-version,
    // no-space (with `missing` bytes and `disk`) and discarded, when `discard` or another `open` came before the end. Rejects with a fixed
    // sentence when this computer fails.
    open({ file, key }, onProgress) {
      stop();
      const mine = opening = {};
      return inTurn(async () => {
        await erase();
        if (mine.discarded) return { ok: false, code: "discarded" };
        let answer = null, cause;
        try {
          // At least the decrypted file and what is in it, which is never smaller.
          const short = await noRoom([[data, 2 * sizeOr0(file)]]);
          const pgRestore = join(resources.postgres, process.platform === "win32" ? "pg_restore.exe" : "pg_restore");
          answer = short ? { code: "no-space", ...short } : await task("open-backup", { file, key, folder, pgRestore }, { aoProgresso: onProgress, onStart: (child) => { mine.child = child; } });
        } catch (e) { cause = e.message; }
        await mine.stopped;
        if (answer?.summary && !mine.discarded) {
          const install = currentInstall(), { loose } = await whatIsHere(answer.found.perfil), paths = loose.length ? { paths: loose } : null;
          opened = { key, owner: answer.summary.owner, ...answer.found };
          // `currentInstall` knows its owner by the id; the screen says the name the dashboard shows.
          if (install) install.owner = (await fromEngine("site/server/profile.mjs")).nomeDe(install.folder, install.owner);
          return { ok: true, summary: { ...answer.summary, existing: install ? { kind: "install", ...install, ...paths } : paths && { kind: "leftovers", ...paths } } };
        }
        await erase();
        if (mine.discarded) return { ok: false, code: "discarded" };
        log(`restore: backup not opened: ${answer?.code ?? cause}`);
        if (!answer) throw new Error(NOT_OPENED);
        if (answer.code !== "no-space") return { ok: false, code: answer.code };
        const { missing, disk } = answer.disk ? answer : await filledUp([[data, answer.need]]);
        return { ok: false, code: "no-space", missing, disk };
      });
    },

    // Puts in place the backup that is open. `replace: true` is the person's yes to what `summary.existing` says; with an installation here
    // the backup goes to its folder, and not to `folder`. { ok: true, workspace, owner, keptCopy, setAside, backupFolder } or
    // { ok: false, code, step }, with everything as it was and the backup still open: needs-yes, folder-in-use, folder-of-another-install,
    // no-space (with `missing` and `disk`), copy-failed (with `folder` and `reason`: folder, database or files), place-failed and
    // database-failed. `stuck: true`: a piece could not go back, and it is as in `recover`.
    restore({ folder: target, fullAccess, replace }, onProgress = () => {}) {
      return inTurn(() => {
        if (!opened) throw new Error(NOT_OPENED);
        return restoreOpened({ target, fullAccess, replace }, onProgress);
      });
    },

    // Deletes what is open and unencrypted. Any time: also with nothing open, or in the middle of an `open` or a `restore`, which stops and
    // undoes what it did; one already putting things in place ends first.
    discard() {
      stop();
      leaving = true;
      if (building) matarArvore(building);
      return inTurn(() => { leaving = false; return erase(); });
    },

    // Is there a restore that didn't end, for `recover`? false, "finish" (everything is already in its place) or "undo". Leftovers still to be
    // deleted don't count: the restore ended.
    pending() {
      let record;
      try { record = readJournal(); } catch { return "undo"; }
      return !record || record.leftovers ? false : record.placed ? "finish" : "undo";
    },

    // When the app starts, before any service: a restore cut in the middle is undone ("undone"), or ended when everything was already in
    // its place ("finished"), and what was open and unencrypted goes. "stuck": a piece could not go back, because another program holds it or its disk isn't here.
    // Then nothing may be turned on or set up: calling it again tries again.
    recover() {
      return inTurn(async () => {
        await loadWriter();
        let outcome = "nothing";
        try {
          const record = readJournal();
          if (record) {
            if (record.pid && await killLooseTask(record.pid)) await serverShowsUp();
            await turnOff(currentInstall()?.folder);
            outcome = await settle(record);
          }
        } catch (e) { log(`restore: not undone: ${e.code ?? e.name}`); outcome = "stuck"; }
        await erase().catch(() => {});
        return outcome;
      });
    },
  };
}

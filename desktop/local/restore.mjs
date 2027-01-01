// Restoring a backup in the app. `open` decrypts the file into a folder only the person reads, inside the app's data, and says what is in
// it: nothing of theirs changes. `restore` puts it in place on a computer without Revy Agents. Does not depend on Electron.
//
// What `restore` builds stays in private folders (stages) beside each final place, and only then goes there by renaming, which needs no
// room and no time. <data>/restore.json says where the stages are and, from the first renaming on, which go where: with it a failure, or
// the next start of an app that closed in the middle, undoes everything. Saving the app's configuration is what finishes it.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { mkdir, rename, rm, statfs } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, parse, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { bancoEmbutido } from "./database.mjs";
import { garantirNode, matarArvore, rodarTarefa, tirarQuarentena } from "./local-mode.mjs";
import { pastasDeDados } from "./paths.mjs";

// What the screen shows when the problem is this computer, and not the file or the key. The cause goes to the log.
const NOT_OPENED = "Não deu para abrir o backup. Tente de novo.";
const NOT_ERASED = "Não deu para apagar o backup aberto. Feche e abra o Revy Agents.";

const STAGE = ".revy-restoring-";
const MB = 1024 * 1024;
// ponytail: an estimate. Chats take about 5 times their compressed dump; an empty database and its logs, 200 MB. Measure if it refuses too much.
const databaseSize = (dump) => 200 * MB + 5 * dump;
// A disk that filled up although the numbers said it would fit: free at least this.
const SOME_ROOM = 200 * MB;

const firstExisting = (path) => { while (!existsSync(path) && dirname(path) !== path) path = dirname(path); return path; };
const sizeOr0 = (file) => { try { return statSync(file).size; } catch { return 0; } };
const readJson = (file) => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; } };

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
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

async function remove(folder) {
  // The retries are for a process still letting go of a file.
  const gone = () => rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  await gone().catch((e) => {
    if (process.platform === "win32") throw e;
    // A read-only folder that came in the backup doesn't let its files go.
    spawnSync("/bin/chmod", ["-R", "u+rwX", folder], { stdio: "ignore" });
    return gone();
  });
}

// `data`: the app's data folder; `home`: the person's; `exe`: the executable becoming Node; `currentInstall()`: { owner, folder } of the
// installation this app already has, or null; `saveInstall(change)`: writes the restored one in the app's configuration; `freeSpace(folder)`:
// { bytes, disk }.
export function createRestore({ data, home, exe = process.execPath, resources, currentInstall, saveInstall, freeSpace = spaceOf, log = () => {} }) {
  // A fixed name: after a crash the next start knows what to delete.
  const folder = join(data, "restore-open"), journal = join(data, "restore.json");
  const places = pastasDeDados(data), database = join(places.banco, "pg");
  // One at a time. `opening`: the last open, which `stop` cuts in the middle. `opened`: what `restore` needs of it.
  let queue = Promise.resolve(), opening = null, opened = null;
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

  const note = (record) => { writeFileSync(`${journal}.tmp`, JSON.stringify(record), { mode: 0o600 }); renameSync(`${journal}.tmp`, journal); };
  // Renames back what had already gone. A piece still in its stage never left it.
  async function undo({ moves = [], emptyFolder }) {
    for (const { from, to } of [...moves].reverse()) if (!existsSync(from) && existsSync(to)) await move(to, from);
    if (emptyFolder) await mkdir(emptyFolder, { recursive: true });
  }
  async function clean({ stages }) {
    note({ stages }); // without the moves: from here on nothing may be renamed back, whatever the person puts there
    await bancoEmbutido({ bin: resources.postgres, dados: join(stages.data, "pg"), log }).parar(); // a build cut in the middle left it on
    for (const stage of Object.values(stages)) if (basename(stage).startsWith(STAGE)) await remove(stage);
    await rm(journal, { force: true });
  }

  // Why the backup can't go to this folder: a code, or null. An empty one, or one that doesn't exist yet, is good.
  async function folderProblem(target) {
    if (existsSync(join(target, "config", "cliente.json"))) return "folder-of-another-install";
    const { temOutrasCoisas } = await import(pathToFileURL(join(resources.motor, "ops", "operations", "install-workspace.mjs")).href);
    try { return temOutrasCoisas(target) ? "folder-in-use" : null; } catch { return "folder-in-use"; } // a file, or a folder that can't be read
  }
  const hasThings = (path) => { try { return readdirSync(path).length > 0; } catch { return existsSync(path); } };
  // Replacing isn't ready yet: with an installation here, or what is left of one, nothing goes on, not even with the yes.
  const somethingHere = (perfil) => Boolean(currentInstall()) || existsSync(join(database, "PG_VERSION")) || hasThings(stateFolder(perfil));
  const stateFolder = (perfil) => join(home, `.openclaw${perfil && `-${perfil}`}`);

  async function place(target, { moves }, record) {
    const emptyFolder = existsSync(target) ? target : null;
    note({ ...record, moves, emptyFolder });
    // Checked again: building took minutes.
    const problem = (await folderProblem(target)) ?? (somethingHere(opened.perfil) ? "needs-yes" : null);
    if (problem) throw Object.assign(new Error(problem), { refusal: problem });
    // Empty, or with only what the system puts in a folder; of the other two, what a start cut in the middle left.
    for (const empty of [target, database, stateFolder(opened.perfil)]) await remove(empty);
    for (const { from, to } of moves) {
      await mkdir(dirname(to), { recursive: true, mode: 0o700 });
      await move(from, to);
    }
  }

  async function restoreOpened({ target, fullAccess }, onProgress) {
    const { key, name, perfil, sizes, slug, owner } = opened;
    let step = "check";
    const tell = (notice) => { step = notice.passo; onProgress(notice); };
    const refuse = (code, more = {}) => { log(`restore: stopped at ${step}: ${code}${more.cause ? ` (${more.cause})` : ""}`); const { cause, ...rest } = more; return { ok: false, code, step, ...rest }; };
    tell({ passo: "check", texto: "Conferindo este computador", fracao: 0, teto: 0.9 });
    if (somethingHere(perfil)) return refuse("needs-yes");
    if (typeof target !== "string" || !isAbsolute(target)) return refuse("folder-in-use");
    target = resolve(target);
    if (existsSync(target)) target = realpathSync(target); // a link: what goes in place is the folder it leads to
    const problem = await folderProblem(target);
    if (problem) return refuse(problem, { folder: target });
    const needs = { files: [[dirname(target), sizes.workspace], [home, sizes.state]], chats: [[data, databaseSize(sizes.dump)]] };
    let short;
    try { short = await noRoom([...needs.files, ...needs.chats]); } catch (e) { return refuse("place-failed", { cause: e.code, folder: target }); } // a disk that isn't there
    if (short) return refuse("no-space", short);

    const id = STAGE + randomBytes(6).toString("hex"), stages = { folder: join(dirname(target), id), home: join(home, `${id}-home`), data: join(data, `${id}-data`) };
    const record = { stages };
    let failure;
    try {
      note(record);
      await mkdir(dirname(target), { recursive: true });
      for (const stage of Object.values(stages)) await mkdir(stage, { mode: 0o700 });
      const built = await task("build-restore", { opened: join(folder, "files"), name, perfil, key, folder: target, home, fullAccess: fullAccess === true, ghConfig: places.ghConfig, database, stages, postgres: resources.postgres }, { aoProgresso: tell });
      if (built.moves) {
        tell({ passo: "place", texto: "Pondo tudo no lugar", fracao: 0, teto: 0.9 });
        await place(target, built, record);
        // The configuration of an installation already prepared: the app opens inside it, without the first setup.
        saveInstall({ modo: "local", workspace: target, dono: slug, endereco: null, conectarVisto: true });
        // From here on it is restored: what is left over goes at the next start.
        await clean(record).catch((e) => log(`restore: stages not deleted: ${e.code}`));
        await erase().catch(() => {});
        tell({ passo: "place", texto: "Pondo tudo no lugar", fracao: 1, teto: 1 });
        return { ok: true, workspace: target, owner, keptCopy: null, setAside: [], backupFolder: built.backupFolder };
      }
      failure = built;
    } catch (e) { failure = { code: e.refusal ?? (e.code === "ENOSPC" ? "no-space" : step === "chats" ? "database-failed" : "place-failed"), cause: e.code ?? "stopped" }; }
    try { await undo(readJson(journal) ?? record); await clean(record); } catch (e) { log(`restore: not undone, stays for the next start: ${e.code}`); }
    return refuse(failure.code, { cause: failure.cause, ...(failure.code === "no-space" && await filledUp(step === "chats" ? needs.chats : needs.files)), ...(failure.code.startsWith("folder") || failure.code === "place-failed" ? { folder: target } : {}) });
  }

  return {
    // { ok: true, summary } or { ok: false, code }: wrong-key-or-damaged, not-a-backup, incomplete, server-without-docker, newer-version,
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
          const install = currentInstall();
          opened = { key, owner: answer.summary.owner, ...answer.found };
          return { ok: true, summary: { ...answer.summary, existing: install && { kind: "install", ...install } } };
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

    // Puts in place the backup that is open. { ok: true, workspace, owner, keptCopy, setAside, backupFolder } or { ok: false, code, step },
    // with nothing changed and the backup still open: needs-yes, folder-in-use, folder-of-another-install, no-space (with `missing` and
    // `disk`), place-failed and database-failed.
    restore({ folder: target, fullAccess }, onProgress = () => {}) {
      return inTurn(() => {
        if (!opened) throw new Error(NOT_OPENED);
        return restoreOpened({ target, fullAccess }, onProgress);
      });
    },

    // Deletes what is open and unencrypted. Any time: also with nothing open, or in the middle of an `open`.
    discard() {
      stop();
      return inTurn(erase);
    },

    // When the app starts, before any service: a restore cut in the middle is undone ("undone"), or only cleaned up when it had already
    // finished ("finished"), and what was open and unencrypted goes. It never keeps the app from starting.
    recover() {
      return inTurn(async () => {
        const record = readJson(journal);
        let outcome = "nothing";
        if (record) try {
          // It only starts without an installation: with one in the configuration, it got to the end.
          outcome = currentInstall() ? "finished" : "undone";
          if (outcome === "undone") await undo(record);
          await clean(record);
        } catch (e) { log(`restore: not undone, stays for the next start: ${e.code}`); }
        await erase().catch(() => {});
        return outcome;
      });
    },
  };
}

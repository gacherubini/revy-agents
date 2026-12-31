// Where the backup goes, as Settings changes it. The choice has no setting of its own: it is what the workspace .env says
// (BACKUP_S3_* complete: the cloud; a BACKUP_DESTINO other than the standard folder: a folder; otherwise, only this computer).
import { rmSync } from "node:fs";
import { homedir } from "node:os";
import { lerCliente } from "../common/client.mjs";
import { definirVariaveis } from "../common/env-file.mjs";
import { createDefaultFolder, currentBackupEnv, defaultFolder, failureMark, newBackupKey } from "./backup.mjs";
import { recordChange } from "./backup-result.mjs";
import { noDocker } from "./service.mjs";

// Writes the new destination, all at once. `change`: { to: "cloud", endpoint, bucket, region, accessKey, secretKey }, { to: "folder", path }
// or { to: "here" }, already checked by the caller. Creates the standard folder and the key if they are missing, never swaps a key that
// exists and never deletes a copy. The next backup, whoever starts it, reads the file again: nothing restarts.
export function saveDestination({ raiz, change, ambiente = process.env, casa = homedir(), agora = Date.now() }) {
  const env = currentBackupEnv(raiz, ambiente), cloud = change.to === "cloud", standard = defaultFolder(casa);
  const values = {
    BACKUP_S3_ENDPOINT: cloud ? change.endpoint : null,
    BACKUP_S3_BUCKET: cloud ? change.bucket : null,
    BACKUP_S3_CHAVE: cloud ? change.accessKey : null,
    BACKUP_S3_SEGREDO: cloud ? change.secretKey : null,
    BACKUP_S3_REGIAO: (cloud && change.region) || null,
  };
  if (!env.BACKUP_CHAVE?.trim()) values.BACKUP_CHAVE = newBackupKey();
  // In the container the folder is always /backups, which every start writes.
  if (!noDocker(ambiente)) {
    // The cloud keeps the folder already in use.
    const folder = change.to === "folder" ? change.path : (cloud && env.BACKUP_DESTINO?.trim()) || standard;
    if (folder === standard) createDefaultFolder(casa);
    // A local installation already uses the standard one without the variable, and the watchdog knows that computer may stay off for days.
    values.BACKUP_DESTINO = folder === standard && lerCliente(raiz).local === true ? null
      // With forward slashes, a Windows path with an apostrophe can be written too.
      : process.platform === "win32" ? folder.replaceAll("\\", "/") : folder;
  }
  definirVariaveis(raiz, values);
  recordChange(raiz, agora);
  rmSync(failureMark(raiz), { force: true }); // the wait after a failure belonged to the old destination
}

// The file system as it is. In the desktop app `node` is Electron, whose `fs` takes a .asar file for a folder: a recursive `rm` does not manage to
// delete one and goes on trying, holding whoever waits for it. Whoever deletes a folder a project wrote in (it may hold a copy of Electron) uses this one.
import fs from "node:fs";
import { createRequire } from "node:module";

export const realFs = process.versions.electron ? createRequire(import.meta.url)("original-fs") : fs;

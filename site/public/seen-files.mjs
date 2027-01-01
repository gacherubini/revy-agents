// The files of each task that the person ticked as seen, kept in this browser. A tick is for one version of the file: when the Developer
// changes it again, it is gone. Storage full or blocked: the ticks hold until the page reloads.
export const MAX_TASKS = 50;
const KEY = 'revy:seen-files';

export function createSeenFiles({ storage = () => globalThis.localStorage, now = () => Date.now() } = {}) {
  let tasks = new Map(); // number -> { at, files: Map(name -> version) }
  const load = () => {
    try {
      const kept = JSON.parse(storage().getItem(KEY));
      if (Array.isArray(kept)) tasks = new Map(kept.map(([task, at, files]) => [task, { at, files: new Map(files) }]));
    } catch { /* blocked, or not ours: what is in memory holds */ }
    return tasks;
  };
  return {
    // Reads the storage once for a whole list.
    of(task) {
      const files = load().get(task)?.files;
      return ({ nome, version }) => Boolean(version) && files?.get(nome) === version;
    },
    set(task, { nome, version }, seen) {
      const { files } = load().get(task) ?? { files: new Map() };
      if (seen) files.set(nome, version); else files.delete(nome);
      tasks.delete(task);
      if (files.size) tasks.set(task, { at: now(), files });
      const newest = [...tasks].sort((a, b) => b[1].at - a[1].at).slice(0, MAX_TASKS);
      tasks = new Map(newest);
      try { storage().setItem(KEY, JSON.stringify(newest.map(([n, t]) => [n, t.at, [...t.files]]))); } catch { /* full or blocked */ }
    },
  };
}

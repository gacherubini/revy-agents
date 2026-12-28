// The unsent message of each chat, kept in the browser: text, chosen skill and attached files (only the reference of what was already
// uploaded, never content). One localStorage entry per person and chat, so whoever else signs in on the same browser never reads it.
// Storage full or blocked: the draft is not kept, and typing and sending go on.
import { anexosDoItem } from './send-queue.mjs';

export const MAX_DRAFTS = 50;

export function createDrafts({ storage = globalThis.localStorage, now = () => Date.now() } = {}) {
  const prefix = (person) => `vb:draft:${encodeURIComponent(person)}:`;
  const parse = (raw) => {
    let d; try { d = JSON.parse(raw); } catch { return null; }
    return typeof d?.text === 'string' ? { text: d.text, skill: typeof d.skill === 'string' ? d.skill : null, files: anexosDoItem(d.files) } : null;
  };
  const age = (key) => { try { return Number(JSON.parse(storage.getItem(key)).at) || 0; } catch { return 0; } };
  // Chats deleted elsewhere leave their draft behind: past the limit, the oldest go.
  const prune = (person) => {
    const mine = Object.keys(storage).filter((key) => key.startsWith(prefix(person)));
    if (mine.length <= MAX_DRAFTS) return;
    const byAge = mine.map((key) => [key, age(key)]).sort((a, b) => b[1] - a[1]);
    for (const [key] of byAge.slice(MAX_DRAFTS)) storage.removeItem(key);
  };
  return {
    /** The localStorage key, for the page to follow another tab's `storage` event. */
    keyOf: (person, chat) => prefix(person) + chat,
    /** What is stored -> { text, skill, files } or null. */
    parse,
    read(person, chat) { try { return person ? parse(storage.getItem(prefix(person) + chat)) : null; } catch { return null; } },
    /** `draft` null erases it. Returns whether the storage took it. */
    write(person, chat, draft) {
      if (!person) return false;
      try {
        if (!draft) { storage.removeItem(prefix(person) + chat); return true; }
        storage.setItem(prefix(person) + chat, JSON.stringify({ ...draft, at: now() }));
        prune(person); return true;
      } catch { return false; /* full or blocked */ }
    },
  };
}

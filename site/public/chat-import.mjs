// The chats in the file ChatGPT or Claude sends when you export your data, read in the browser (import-chats.mjs shows them). No DOM.
// Neither maker documents its format. What is known of both, with sources: github.com/mohamed-chs/convoviz, docs/dev.
// Only what the person and the assistant said comes in: no reasoning, no tools, no hidden messages. A file stays as its name.

const list = (v) => (Array.isArray(v) ? v : []);
const string = (v) => (typeof v === 'string' ? v : '');

// Seconds (ChatGPT, sometimes milliseconds) or ISO (Claude) as milliseconds, null when it is no date.
function time(v) {
  const ms = typeof v === 'number' ? Math.round(v > 1e11 ? v : v * 1000) : Date.parse(string(v));
  return Number.isFinite(ms) && ms > 0 && ms < 8.64e15 ? ms : null;
}

// From the last message to the first one by `parent`, oldest first. `all`: id -> { parent }.
function branch(all, leaf) {
  const path = new Map();
  for (let id = leaf; all.has(id) && !path.has(id); id = all.get(id).parent) path.set(id, all.get(id));
  return [...path.values()].reverse();
}
const newest = (items) => items.reduce((a, b) => ((b.when ?? 0) >= (a?.when ?? 0) ? b : a), null);

// What ChatGPT puts between private characters: of a link and of a name the words stay, a mark of a source goes.
const MARK = /\ue200([^\ue200-\ue202]*)\ue202([^\ue200\ue201]*)\ue201/g;
function readMark(_, kind, payload) {
  const parts = payload.split('\ue202');
  if (kind === 'url') return parts[0];
  if (kind !== 'entity') return '';
  try { return string(JSON.parse(payload)[1]); } catch { return ''; }
}

// A block that Revy's own agents write as a card with buttons (blocks.mjs) stays as code. The database takes neither NUL nor half an emoji.
const clean = (text) => text.replace(/```(?=opcoes|rotina)/g, '``` ').replaceAll('\0', '').toWellFormed().trim();
const withFiles = (text, names) => [...new Set(names.map(string).filter(Boolean))].map((n) => `[${n}]`).concat(text).filter(Boolean).join('\n\n');

const REASONING = ['thoughts', 'reasoning_recap'];
function chatGptText({ author, content, metadata, recipient, channel, weight }, next) {
  const role = author?.role, type = content?.content_type;
  if (!['user', 'assistant'].includes(role) || !['text', 'multimodal_text'].includes(type) || metadata?.is_visually_hidden_from_conversation || weight === 0) return '';
  // A call of a tool, or a note between two steps of the reasoning, which newer files no longer mark as one.
  if (role === 'assistant' && ((recipient ?? 'all') !== 'all' || (channel ?? 'final') !== 'final' || metadata?.is_thinking_preamble_message || REASONING.includes(next?.content?.content_type))) return '';
  // An interactive answer carries its text apart.
  const plain = string(metadata?.model_dil_v2?.fallbackMarkdown).replace(/<escape>(.*?)<\/escape>/gs, '$1');
  const text = plain || list(content.parts).map((p) => string(p?.text ?? p)).filter(Boolean).join('\n\n');
  if (role === 'user') return withFiles(text, list(metadata?.attachments).map((a) => a?.name));
  return text.replace(MARK, readMark).replace(/[\ue203\ue204]/g, '').replace(/【[^【】]*†[^【】]*】/g, '');
}
function fromChatGpt(chat) {
  const all = new Map(Object.entries(chat.mapping).map(([id, n]) => [id, { id, parent: n?.parent, message: n?.message ?? {}, when: time(n?.message?.create_time) }]));
  const path = branch(all, all.has(chat.current_node) ? chat.current_node : newest([...all.values()])?.id);
  return {
    from: `chatgpt:${chat.conversation_id ?? chat.id}`, title: chat.title, when: time(chat.update_time) ?? time(chat.create_time),
    messages: path.map(({ message, when }, i) => ({ role: message.author?.role, when, texto: chatGptText(message, path[i + 1]?.message) })),
  };
}

function claudeText({ content, text, attachments, files }) {
  const said = list(content).filter((b) => ['text', 'voice_note'].includes(b?.type)).map((b) => string(b.text).trim()).filter(Boolean).join('\n\n') || string(text);
  // A long text that was pasted comes as a file without a name: it is part of what the person wrote.
  const pasted = list(attachments).filter((a) => !a?.file_name).map((a) => string(a?.extracted_content).trim());
  return withFiles([...pasted, said].filter(Boolean).join('\n\n'), [...list(attachments), ...list(files)].map((f) => f?.file_name));
}
const FIRST = /^0{8}-0{4}-[04]0{3}-[08]0{3}-0{12}$/; // the parent of a first message
function fromClaude(chat) {
  const messages = chat.chat_messages.filter((m) => m?.uuid), ids = new Set(messages.map((m) => m.uuid));
  // Files from before 2026 say no parent: there the order of the file is the chat. So it is for one whose parent is not in the file.
  const items = messages.map((message, i) => {
    const parent = message.parent_message_uuid;
    return { id: message.uuid, parent: ids.has(parent) || FIRST.test(parent) ? parent : messages[i - 1]?.uuid, message, when: time(message.created_at) };
  });
  const path = branch(new Map(items.map((m) => [m.id, m])), messages.some((m) => m.parent_message_uuid) ? newest(items)?.id : items.at(-1)?.id);
  return {
    from: `claude:${chat.uuid}`, title: chat.name, when: time(chat.updated_at) ?? time(chat.created_at),
    messages: path.map(({ message, when }) => ({ role: message.sender === 'human' ? 'user' : message.sender, when, texto: claudeText(message) })),
  };
}

// One message of the dashboard holds 200,000 characters: a longer one goes on in the next. Counted by whole characters, which are one or two of those.
const PIECE = /[^]{1,100000}/gu;
const TITLE = 80;

/** `data`: what the file holds. The chats with something said in them, newest first: { from, title, when, messages: [{ role, texto, quando }] }. null when it is no such file. */
export function readChats(data) {
  const chats = list(data?.conversations ?? (Array.isArray(data) ? data : [data]));
  const known = chats.filter((c) => ((c?.conversation_id ?? c?.id) && c.mapping && typeof c.mapping === 'object') || (c?.uuid && Array.isArray(c.chat_messages)));
  // An account without chats sends an empty list, and some lists end with an empty object.
  if (!known.length) return chats.every((c) => c && typeof c === 'object' && !Object.keys(c).length) && Array.isArray(data) ? [] : null;
  return known.map((c) => {
    const { messages, title, when, from } = c.mapping ? fromChatGpt(c) : fromClaude(c);
    const said = messages.filter((m) => m.role === 'user' || m.role === 'assistant')
      .flatMap(({ role, when: quando, texto }) => (clean(texto).match(PIECE) ?? []).map((piece) => ({ role, texto: piece, ...(quando && { quando }) })));
    const name = clean(string(title) || said.find((m) => m.role === 'user')?.texto.slice(0, TITLE) || '').replace(/\s+/g, ' ');
    return { from, title: name.slice(0, TITLE).toWellFormed(), when: when ?? said.findLast((m) => m.quando)?.quando ?? null, messages: said };
  }).filter((c) => c.messages.length).sort((a, b) => (b.when ?? 0) - (a.when ?? 0));
}

// "Import chats" in the chat list: takes the file of a ChatGPT or Claude export, shows its chats and saves the chosen ones with the open
// agent. The file is read in the browser and only the chosen chats leave it. Style in conversation.css.
import { locale, tx } from './language.mjs';
import { anelHtml } from './waiting.mjs';
import { readChats } from './chat-import.mjs';
import { unzip } from './unzip.mjs';

const MAX_MESSAGES = 100, MAX_BYTES = 1_500_000; // what one save takes (ops/company/conversations.mjs, LIMITE_CONVERSA in server.mjs)
const el = (tag, className, ...children) => { const n = document.createElement(tag); if (className) n.className = className; n.append(...children); return n; };
const button = (className, ...children) => { const b = el('button', className, ...children); b.type = 'button'; return b; };
const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
// A big account comes in several files: conversations-000.json, conversations-001.json...
const isChatFile = (name) => /(^|\/)conversations(-\d+)?\.json$/i.test(name);

/** The chats of the files the person chose, a ZIP or the JSON inside it. null when one of them is no export. */
export async function readFiles(files) {
  const chats = new Map();
  for (const file of files) {
    const zip = /\.zip$/i.test(file.name), texts = zip ? (await unzip(file, isChatFile))?.map((f) => f.text) : [await file.text()];
    if (!texts?.length) return null;
    for (const text of texts) {
      const read = readChats(JSON.parse(text));
      if (!read) return null;
      for (const chat of read) chats.set(chat.from, chat);
    }
  }
  return [...chats.values()].sort((a, b) => (b.when ?? 0) - (a.when ?? 0));
}

/** One chat in as many saves as it needs; each says after which message it goes on. Returns the chat's id here. */
export async function saveChat({ from, title, when, messages }, save) {
  let id = null, last = null;
  for (let at = 0; at < messages.length;) {
    const part = [];
    for (let bytes = 0; at < messages.length && part.length < MAX_MESSAGES; at++) {
      bytes += new TextEncoder().encode(JSON.stringify(messages[at])).length;
      if (part.length && bytes > MAX_BYTES) break;
      part.push(messages[at]);
    }
    const saved = await save({ titulo: title, mensagens: part, desde: last, imported: { from, when } });
    id = saved.id; last = saved.mids.at(-1);
  }
  return id;
}

/** `save(part)` sends one save to the server; `done(ids)` runs once the window is closed and nothing is on its way, with the chats that came in. */
export function openImport({ save, done }) {
  if (document.querySelector('dialog.imp')) return;
  const back = document.activeElement, d = el('dialog', 'imp'), title = el('h2', '', tx('Importar conversas')), close = button('imp-close'), body = el('div', 'imp-body');
  const input = el('input'), status = el('p', 'imp-status'), imported = [];
  let busy = false;
  title.id = 'imp-title'; d.setAttribute('aria-labelledby', title.id); status.setAttribute('role', 'status');
  close.setAttribute('aria-label', tx('Fechar')); close.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8"/></svg>';
  Object.assign(input, { type: 'file', accept: '.zip,.json', multiple: true, hidden: true });

  const say = (text, error = false) => { status.textContent = text; status.classList.toggle('error', error); };
  const wait = (text) => { say(text); status.insertAdjacentHTML('afterbegin', anelHtml(16)); };

  function askFile() {
    const drop = button('imp-drop', el('strong', '', tx('Soltar aqui ou escolher')), el('span', '', tx('O arquivo .zip, ou o conversations.json que vem dentro')));
    drop.addEventListener('click', () => input.click());
    body.replaceChildren(el('p', '', tx('No ChatGPT ou no Claude, abra as configurações e peça a exportação dos seus dados. O link do arquivo chega por e-mail.')), drop,
      el('p', 'imp-note', tx('O arquivo é lido neste navegador. Só as conversas que você escolher vão para o Revy. De imagens e arquivos anexados fica só o nome.')));
    return drop;
  }
  async function take(files) {
    if (busy || !files.length) return;
    busy = true; wait(tx('Lendo o arquivo…'));
    let chats = null;
    try { chats = await readFiles(files); } catch { /* cut or broken: the same sentence as for another file */ }
    busy = false; input.value = '';
    if (!d.open) return;
    if (!chats) say(tx('Não achei conversas do ChatGPT nem do Claude nesse arquivo.'), true);
    else if (!chats.length) say(tx('Esse arquivo não tem nenhuma conversa.'), true);
    else { say(''); choose(chats); }
  }

  function choose(chats) {
    const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }), chosen = new Set(), search = el('input', 'imp-search'), all = el('input'), list = el('ul', 'imp-list'), go = button('imp-go');
    Object.assign(search, { type: 'search', placeholder: tx('Filtrar pelo título'), autocomplete: 'off', spellcheck: false }); search.setAttribute('aria-label', tx('Filtrar pelo título'));
    all.type = 'checkbox';
    const rows = chats.map((chat) => {
      const box = el('input'), n = chat.messages.length; box.type = 'checkbox';
      const row = el('li', '', el('label', '', box, el('span', 'imp-name', chat.title || tx('Conversa')), el('small', '', [chat.when && date.format(chat.when), n === 1 ? tx('1 mensagem') : tx`${n} mensagens`].filter(Boolean).join(' · '))));
      box.addEventListener('change', () => { if (box.checked) chosen.add(chat); else chosen.delete(chat); count(); });
      return { chat, row, box, words: plain(chat.title) };
    });
    const shown = () => rows.filter((r) => !r.row.hidden);
    function count() {
      const n = chosen.size, here = shown(), on = here.filter((r) => r.box.checked).length;
      go.textContent = n === 1 ? tx('Importar 1 conversa') : n ? tx`Importar ${n} conversas` : tx('Importar');
      go.disabled = busy || !n;
      all.checked = on > 0 && on === here.length; all.indeterminate = on > 0 && on < here.length;
    }
    search.addEventListener('input', () => {
      const words = plain(search.value).split(/\s+/).filter(Boolean);
      for (const r of rows) r.row.hidden = !words.every((w) => r.words.includes(w));
      say(shown().length ? '' : tx('Nenhuma conversa com esse título.')); count();
    });
    all.addEventListener('change', () => { for (const r of shown()) { r.box.checked = all.checked; if (all.checked) chosen.add(r.chat); else chosen.delete(r.chat); } count(); });
    go.addEventListener('click', async () => {
      const total = chosen.size; let n = 0, failed = null;
      busy = true; for (const x of [search, all, go, ...rows.map((r) => r.box)]) x.disabled = true;
      for (const r of rows) {
        if (!chosen.has(r.chat) || !d.open) continue;
        wait(tx`Importando ${++n} de ${total}…`);
        try { imported.push(await saveChat(r.chat, save)); } catch (e) { failed = e; break; }
        // What is in leaves the choice: trying again after an error sends only the rest.
        chosen.delete(r.chat); r.box.checked = false;
      }
      busy = false;
      // Closed halfway: the chat on its way came in whole, and the rest stayed out.
      if (!d.open) { done(imported); return; }
      if (!failed) { d.close(); return; }
      for (const x of [search, all, go, ...rows.map((r) => r.box)]) x.disabled = false;
      say(tx`Parei em ${n} de ${total}: ${failed.message} As que faltam continuam marcadas.`, true); count();
    });
    body.replaceChildren(el('div', 'imp-tools', search, el('label', 'imp-all', all, tx('Todas'))), list, el('div', 'imp-foot', go));
    list.append(...rows.map((r) => r.row)); count(); search.focus();
  }

  input.addEventListener('change', () => take([...input.files]));
  for (const type of ['dragover', 'drop']) d.addEventListener(type, (e) => { e.preventDefault(); if (type === 'drop' && body.querySelector('.imp-drop')) take([...e.dataTransfer.files]); });
  close.addEventListener('click', () => d.close());
  d.addEventListener('click', (e) => { if (e.target === d && !busy) d.close(); });
  // The page's own shortcuts stay quiet behind the window.
  d.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); if (!busy) d.close(); } });
  d.addEventListener('close', () => { d.remove(); back?.focus?.({ preventScroll: true }); if (!busy) done(imported); });
  const drop = askFile();
  d.append(el('div', 'imp-top', title, close), body, status, input);
  document.body.append(d); d.showModal(); drop.focus();
}

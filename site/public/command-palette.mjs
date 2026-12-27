// The window that jumps to an agent or a screen (Ctrl . or the magnifier at the top of the sidebar, both in rail.js): type a few letters, Enter opens it.
// The places come from the sidebar's own links, so it only offers what the person can already open.
// A modal <dialog>: Esc closes, focus stays inside and returns to where it was. Style in shell.css.
import { tx } from './language.mjs';

const plain = (text) => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

// Every word typed has to be in the name, in any order, with or without accents and capitals. Names that start with it come first, then
// names with a word that starts with it; the rest keeps the order of the sidebar.
export function findPlaces(places, typed) {
  const query = plain(typed), words = query.split(/\s+/).filter(Boolean);
  const rank = (name) => (name.startsWith(query) ? 0 : words.every((w) => ` ${name}`.includes(` ${w}`)) ? 1 : 2);
  return places.map((place) => ({ place, name: plain(place.name) })).filter(({ name }) => words.every((w) => name.includes(w)))
    .sort((a, b) => rank(a.name) - rank(b.name)).map(({ place }) => place);
}

// A link with [hidden] is a screen this person doesn't have.
function readPlaces() {
  const read = (selector, kind, name) => [...document.querySelectorAll(selector)].map((link) => ({ name: name(link), kind, href: link.href, icon: link.querySelector('img, svg') }));
  return [
    ...read('#sb-lista .sb-ag-link', tx('Agente'), (link) => link.querySelector('.sb-ag-nome').textContent),
    ...read('#trilho a[href]:not([hidden]), #eu-menu a[href]:not([hidden])', tx('Tela'), (link) => link.textContent.trim()),
  ];
}

const el = (tag, className, ...children) => { const n = document.createElement(tag); if (className) n.className = className; n.append(...children); return n; };

export function openPalette() {
  if (document.querySelector('dialog.pal')) return;
  const back = document.activeElement, places = readPlaces();
  const d = el('dialog', 'pal'), field = el('input', 'pal-field'), list = el('ul', 'pal-list'), none = el('p', 'pal-none');
  d.setAttribute('aria-label', tx('Ir para um agente ou uma tela'));
  Object.assign(field, { type: 'text', placeholder: tx('Ir para um agente ou uma tela'), autocomplete: 'off', spellcheck: false, enterKeyHint: 'go' });
  list.id = 'pal-list'; list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', tx('Agentes e telas'));
  none.setAttribute('role', 'status');
  for (const [name, value] of [['role', 'combobox'], ['aria-label', tx('Ir para um agente ou uma tela')], ['aria-expanded', 'true'], ['aria-controls', list.id], ['aria-autocomplete', 'list']]) field.setAttribute(name, value);
  let found = [], active = 0;

  const go = (place) => {
    d.close();
    if (place.href !== location.href) location.href = place.href;
  };
  const mark = (i) => {
    active = i;
    [...list.children].forEach((option, k) => option.setAttribute('aria-selected', String(k === i)));
    if (!found.length) { field.removeAttribute('aria-activedescendant'); return; }
    field.setAttribute('aria-activedescendant', list.children[i].id);
    list.children[i].scrollIntoView({ block: 'nearest' });
  };
  const draw = () => {
    found = findPlaces(places, field.value);
    list.replaceChildren(...found.map((place, i) => {
      const icon = el('span', 'pal-icon'), option = el('li', '', icon, el('span', 'pal-name', place.name), el('span', 'pal-kind', place.kind));
      icon.setAttribute('aria-hidden', 'true'); if (place.icon) icon.append(place.icon.cloneNode(true));
      option.id = `pal-${i}`; option.setAttribute('role', 'option');
      option.addEventListener('click', () => go(place));
      return option;
    }));
    list.hidden = !found.length; none.textContent = found.length ? '' : tx('Nenhum agente ou tela com esse nome.');
    mark(0);
  };

  field.addEventListener('input', draw);
  list.addEventListener('mousedown', (e) => e.preventDefault()); // the field keeps focus
  // The page's own shortcuts stay quiet behind the window.
  d.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); d.close(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (found[active]) go(found[active]); }
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && found.length) { e.preventDefault(); mark((active + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length); }
  });
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  d.addEventListener('close', () => { d.remove(); back?.focus?.({ preventScroll: true }); });
  d.append(field, list, none);
  document.body.append(d); draw(); d.showModal(); field.focus();
}

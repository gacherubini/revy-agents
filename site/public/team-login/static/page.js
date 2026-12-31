// The team's login pages (site/server/team-login.mjs). Without this script they still work: it only copies, switches language and tells when
// the time to confirm ran out.
const all = (query) => document.querySelectorAll(query);

const languages = document.querySelector('nav');
languages.hidden = false;
languages.addEventListener('click', ({ target }) => {
  const button = target.closest('button');
  if (!button) return;
  for (const other of all('nav button')) other.toggleAttribute('aria-current', other === button);
  for (const main of all('main')) main.hidden = main.lang !== button.lang;
  document.documentElement.lang = button.lang;
  document.cookie = `painel_idioma=${button.dataset.language}; SameSite=Lax; Path=/; Max-Age=31536000${location.protocol === 'https:' ? '; Secure' : ''}`;
});

// The button spends the link: a second press would find it spent. Coming back to the page, it is as it was.
const pressed = (yes) => { for (const form of all('form')) { form.querySelector('button').hidden = yes; form.querySelector('[role=status]').hidden = !yes; } };
for (const form of all('form')) form.addEventListener('submit', () => pressed(true));
addEventListener('pageshow', () => pressed(false));

for (const button of all('.copy button')) {
  const code = button.previousElementSibling, text = button.textContent;
  let back;
  button.hidden = false;
  button.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(code.textContent); } catch { getSelection().selectAllChildren(code); return; }
    button.textContent = button.dataset.copied;
    clearTimeout(back);
    back = setTimeout(() => { button.textContent = text; }, 2000);
  });
}

// By the clock, and also on return to the tab: the phone stops the timers of a page in the background.
const waiting = [...all('[data-late-in]')];
if (waiting.length) {
  const end = Date.now() + Number(waiting[0].dataset.lateIn);
  const check = () => { if (Date.now() >= end) for (const live of waiting) { live.hidden = true; live.nextElementSibling.hidden = false; } };
  setTimeout(check, end - Date.now());
  document.addEventListener('visibilitychange', check);
}

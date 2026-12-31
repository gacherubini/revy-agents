// The pages where a person on the team signs in to a system with their own account (ops/connections/team-login.mjs), without a dashboard
// session: the link, the way back and the link that no longer works. They and what they load are under /team-login/ and nowhere else, so that
// one rule is enough for who keeps the dashboard behind Cloudflare Access. Each page has both languages, and page.js switches: the way back
// only opens once and could not be reloaded. The button leaves a cookie, and the way back asks for it (team-login.mjs, `browser`).
import { randomBytes } from 'node:crypto';
import { confirmationText } from '../../ops/connections/team-login.mjs';
import { TEAM_RETURN } from '../../ops/connections/mcp-login.mjs';
import { lerCliente } from '../../ops/common/client.mjs';
import { fusoDe } from '../../ops/common/timezone.mjs';
import { LOCALES, traduzirCom } from '../public/language.mjs';
import EN from './language-en.mjs';
import { idiomaDoPedido } from './language.mjs';
import { idiomaEscolhido, nomeDe } from './profile.mjs';

export const TEAM_LOGIN = '/team-login/';
const COOKIE = 'revy_team_login', BROWSER = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]{43})(?:;|$)`);
const LOGO = '<svg class="logo" viewBox="0 0 165 60" role="img" aria-label="Revy"><g transform="translate(0 43.2) scale(.072)"><path d="M60 -60V-330A190 190 0 0 1 250 -520" fill="none" stroke="currentColor" stroke-width="120" stroke-linecap="round"/><circle cx="440" cy="-520" r="70" fill="currentColor"/><path transform="translate(530 0)" fill="currentColor" d="M324 19Q254 19 200.5 -5.0Q147 -29 111.5 -69.5Q76 -110 57.5 -160.5Q39 -211 39 -264V-284Q39 -339 57.5 -389.5Q76 -440 111.0 -480.0Q146 -520 198.5 -543.5Q251 -567 318 -567Q406 -567 466.5 -527.5Q527 -488 559.0 -424.5Q591 -361 591 -286V-232H106V-323H494L442 -281Q442 -330 428.0 -365.0Q414 -400 386.5 -418.5Q359 -437 318 -437Q276 -437 247.0 -418.0Q218 -399 203.0 -362.5Q188 -326 188 -273Q188 -224 202.0 -187.5Q216 -151 246.0 -131.0Q276 -111 324 -111Q368 -111 396.0 -128.0Q424 -145 434 -170H581Q569 -115 534.0 -72.0Q499 -29 446.0 -5.0Q393 19 324 19Z M773.0 0 609.0 -548H774.0L928.0 0ZM823.0 0V-133H984.0V0ZM882.0 0 1015.0 -548H1169.0L1027.0 0Z M1228.0 217V81H1342.0Q1368.0 81 1386.0 74.5Q1404.0 68 1415.0 53.0Q1426.0 38 1433.0 12L1568.0 -548H1720.0L1567.0 44Q1551.0 108 1522.5 146.0Q1494.0 184 1446.5 200.5Q1399.0 217 1326.0 217ZM1400.0 -12V-137H1516.0V-12ZM1334.0 -12 1166.0 -548H1327.0L1486.0 -12Z"/></g></svg>';
const CHANNELS = { whatsapp: 'WhatsApp', telegram: 'Telegram' };
const BACK_TO = { whatsapp: (number) => `https://wa.me/${number.replace(/\D/g, '')}`, telegram: (bot) => `https://t.me/${bot}` };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** `login`: createTeamLogin. `contact(chat)`: the number or bot the chat is with, or null. `version`: criarVersaoEstatica. */
export function createTeamLoginPages({ root, login, contact, version, now }) {
  const hour = (language, when) => new Intl.DateTimeFormat(LOCALES[language], { hour: '2-digit', minute: '2-digit', timeZone: fusoDe(root) }).format(when);

  // `body(tx, language)`: the page in one language. The values of tx are already escaped.
  function show(c, status, body, { person, going } = {}) {
    let theirs = null;
    try { theirs = person && idiomaEscolhido(root, person); } catch { /* unreadable profile: the installation's */ }
    const first = idiomaDoPedido({ cookie: c.cookies, instalacao: theirs || lerCliente(root).idioma });
    const main = (l) => `<main lang="${LOCALES[l]}"${l === first ? '' : ' hidden'}>${LOGO}${body((key, ...values) => traduzirCom(l === 'en' ? EN : null, key, ...values), l)}</main>`;
    const button = (l, name) => `<button type="button" data-language="${l}" lang="${LOCALES[l]}"${l === first ? ' aria-current="true"' : ''}>${name}</button>`;
    c.resposta.setHeader('Content-Type', 'text/html; charset=utf-8');
    return c.terminar(status, version.marcar(`<!doctype html>
<html lang="${LOCALES[first]}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#000000">
<meta name="robots" content="noindex">
<title>Revy</title>
${going ? `<meta http-equiv="refresh" content="0;url=${esc(going)}">\n` : ''}<link rel="icon" href="/team-login/static/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/team-login/static/page.css">
<script src="/team-login/static/page.js" defer></script>
</head>
<body>
${main('pt')}
${main('en')}
<nav aria-label="Português, English" hidden>${button('en', 'English')}${button('pt', 'Português')}</nav>
</body>
</html>
`));
  }
  const simple = (...lines) => (tx) => lines.map((l, i) => { const text = typeof l === 'string' ? tx(l) : tx(...l); return i ? `<p>${text}</p>` : `<h1>${text}</h1>`; }).join('');

  // The same for a link used, expired, replaced or altered: it does not say which, nor whose.
  const invalid = (c) => show(c, 410, simple('Este link não vale mais', 'Ele já foi usado, venceu ou foi trocado por um mais novo.', 'Para receber outro, peça de novo na sua conversa com a Revy.'));
  const failed = (c, system) => show(c, 200, simple(['O {0} não concluiu o login', esc(system)], 'Nenhuma conta foi ligada. Espere alguns minutos, peça de novo na conversa e use o link que chegar.'));

  // `going`: the button was pressed, and the page takes the browser to the system. A 303 does not serve: the CSP of the form (form-action) applies to it.
  function link(c, { person, system, host, expires }, going) {
    const s = esc(system), busy = (tx) => `<span class="ring" aria-hidden="true"></span>${tx('Abrindo o {0}…', s)}`;
    return show(c, 200, (tx, l) => `<h1>${tx('Entre no {0} com a sua conta', s)}</h1>
<div class="whose"><span>${tx('Este link é de')}</span><strong>${esc(nomeDe(root, person))}</strong><span>${tx('Não é você? Feche esta página e peça o seu link na conversa.')}</span></div>
<p class="small">${tx('Você digita a senha no site do {0}, em {1}. Ela não passa pela conversa nem pelo Revy.', s, `<b>${esc(host)}</b>`)}</p>
${going ? `<a class="action" href="${esc(going)}" aria-busy="true">${busy(tx)}</a>` : `<form method="post"><button class="action">${tx('Entrar no {0}', s)}</button><span class="action" role="status" aria-busy="true" hidden>${busy(tx)}</span></form>`}
<p class="small">${tx('O link vale até {0} e só funciona uma vez.', hour(l, expires))}</p>`, { person, going });
  }

  async function confirmation(c, { person, system, chat, code, expires }) {
    const s = esc(system), channel = CHANNELS[chat.channel], name = `<strong>${esc(nomeDe(root, person))}</strong>`;
    let to = null;
    try { to = await contact(chat); } catch { /* the message to copy is enough */ }
    return show(c, 200, (tx, l) => {
      const text = confirmationText(system, code, l);
      const copy = chat.agent === 'revy' ? tx('O {0} não abriu? Copie esta mensagem e mande na sua conversa com a Revy:', channel) : tx('O {0} não abriu? Copie esta mensagem e mande na conversa em que você recebeu o link:', channel);
      return `<div data-late-in="${expires - now()}"><h1>${tx('Falta confirmar na conversa')}</h1>
<p>${tx('A conta vai ser ligada na conversa de {0}. Não mande esta mensagem para mais ninguém.', name)}</p>
${to ? `<p>${tx('A mensagem já vai escrita. É só enviar.')}</p>
<a class="action" href="${esc(`${BACK_TO[chat.channel](to)}?text=${encodeURIComponent(text)}`)}">${tx('Voltar para o {0}', channel)}</a>
<p class="small">${copy}</p>` : `<p>${tx('Copie esta mensagem e mande na conversa em que você recebeu o link:')}</p>`}
<div class="copy"><code>${esc(text)}</code><button type="button" data-copied="${tx('Copiado')}" aria-live="polite" hidden>${tx('Copiar')}</button></div>
<p class="small">${tx('Vale até {0}. Sem essa mensagem, a conta não é ligada.', hour(l, expires))}</p></div>
<div role="status" hidden>${simple('O prazo para confirmar acabou', ['A conta não foi ligada, e o acesso que esperava foi apagado. Peça algo do {0} na conversa para receber outro link.', s])(tx)}</div>`;
    }, { person });
  }

  const only = (c, methods) => { c.resposta.setHeader('Allow', methods); return c.terminar(405, 'Método não permitido.'); };
  // Whoever has the link may press the button from anywhere: the link itself is the permission, so the Origin is not checked.
  return async function answer(c) {
    if (c.caminho === TEAM_RETURN) {
      if (c.metodo !== 'GET') return only(c, 'GET');
      const q = new URLSearchParams(c.consulta), browser = BROWSER.exec(c.cookies ?? '')?.[1];
      const back = await login.finish({ state: q.get('state'), code: q.get('code'), error: q.get('error'), browser });
      if (!back) return invalid(c);
      if (back.result === 'confirm') return confirmation(c, back);
      if (back.result === 'other-browser') return show(c, 200, simple('Este login começou em outro navegador', 'Nenhuma conta foi ligada. Para entrar, peça de novo na sua conversa com a Revy e termine no mesmo navegador em que abrir o link.', 'Se você não abriu nenhum link, alguém mandou este endereço para você. É só fechar a página.'));
      if (back.result === 'failed') return failed(c, back.system);
      return show(c, 200, simple('Você não autorizou o acesso', ['Nenhuma conta foi ligada. Se mudar de ideia, peça algo do {0} na conversa e você recebe outro link.', esc(back.system)]));
    }
    if (!['GET', 'HEAD', 'POST'].includes(c.metodo)) return only(c, 'GET, HEAD, POST');
    const secret = c.caminho.slice(TEAM_LOGIN.length), found = login.peek(secret);
    if (!found) return invalid(c);
    if (c.metodo !== 'POST') return link(c, found);
    // Kept when it is already there: the same browser may be signing in to two systems at once.
    const browser = BROWSER.exec(c.cookies ?? '')?.[1] ?? randomBytes(32).toString('base64url');
    c.resposta.setHeader('Set-Cookie', `${COOKIE}=${browser}; Path=${TEAM_LOGIN}; Max-Age=3600; HttpOnly; Secure; SameSite=Lax`);
    const gone = await login.start(secret, browser);
    return !gone ? invalid(c) : gone.failed ? failed(c, gone.system) : link(c, found, gone.redirect);
  };
}

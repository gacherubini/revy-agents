// "How the team's sign-in works": the essentials of docs/login-da-equipe.md in a window of its own, over whatever is open. Whoever changes one
// changes the other. A modal <dialog>: Esc, the button and a click outside close only it, and the focus goes back to where it was. Style in
// connect-app.css.
//
//   guideButton(className, text, section)   the link that opens it; `section`: 'address' | 'cloudflare' | 'remove', already open and in view
import { tx } from './language.mjs';

const svg = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
const CLOSE = svg('<path d="M6 6l12 12M18 6 6 18"/>'), CLOCK = svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>'), DOWN = svg('<path d="m6 9 6 6 6-6"/>');
const TEAM_PATH = '/team-login/*';
function el(tag, className, ...children) { const e = document.createElement(tag); if (className) e.className = className; e.append(...children); return e; }
const button = (className, ...children) => { const b = el('button', className, ...children); b.type = 'button'; return b; };
// A line that starts with its subject in bold.
const lead = (tag, subject, text) => el(tag, null, el('strong', null, subject), ` ${text}`);

export function guideButton(className, text, section) {
  const b = button(`tl-link ${className}`.trim(), text); b.setAttribute('aria-haspopup', 'dialog');
  b.addEventListener('click', () => { b.focus(); openTeamLoginGuide(section); }); // Safari does not focus a clicked button
  return b;
}

const steps = () => [
  [tx('Pede algo do sistema no WhatsApp ou no Telegram'), tx('O número ou o Telegram da pessoa precisa estar em Pessoas.')],
  [tx('Recebe um link só dela, na conversa particular'), tx('O link funciona uma vez e não serve para outra pessoa.')],
  [tx('Toca em Entrar e faz o login no site do sistema'), tx('A senha não passa pela conversa nem pelo Revy.')],
  [tx('Volta para a conversa e envia a mensagem já escrita'), tx('O Revy responde que a conta está ligada, e ela pede de novo o que queria.')],
];

function copyPath() {
  const code = el('code', null, TEAM_PATH), copy = button('tl-copy', tx('Copiar'));
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(TEAM_PATH); } catch { getSelection().selectAllChildren(code); return; } // no clipboard outside https
    copy.textContent = tx('Copiado'); setTimeout(() => { copy.textContent = tx('Copiar'); }, 1600);
  });
  return el('div', 'tl-path', code, copy);
}

const sections = () => ({
  address: [tx('Meu painel não tem endereço na internet'),
    el('p', null, tx('É o painel que só abre no seu computador ou na rede de casa. O link não teria para onde apontar, então o Revy não manda nenhum. Há dois caminhos:')),
    lead('p', tx('Colar um token por pessoa.'), tx('Gere o token na conta dela, no site do sistema. Em Pessoas, abra a ficha dela, vá à aba Acesso e cole em Sistemas da equipe.')),
    lead('p', tx('Dar um endereço ao painel.'), tx('Você precisa de um domínio seu. O Cloudflare Tunnel leva esse domínio até o painel, mesmo num computador de casa. Quem instalou o Revy faz isso em poucos passos, na configuração da instalação.'))],
  cloudflare: [tx('Uso o Cloudflare Access no painel'),
    el('p', null, tx('O Access pede o login dele antes, e a pessoa não passa dali. Libere um caminho só, no endereço do painel:')), copyPath(),
    el('ol', null, ...[tx('Na Cloudflare, abra Zero Trust, Access controls, Applications e edite a aplicação do painel.'), tx('Em Destinations, escolha Manage public paths e acrescente o caminho acima.'), tx('Escolha Apply e depois Save. Antes do Save, nada muda.')].map((s) => el('li', null, s))),
    el('p', null, tx('O resto do painel continua fechado. Não libere mais nada.'))],
  remove: [tx('Como tirar o acesso de alguém'),
    el('ul', null, lead('li', tx('De uma pessoa, num sistema:'), tx('em Pessoas, abra a ficha dela e desconecte em Sistemas da equipe.')),
      lead('li', tx('De uma pessoa, em tudo:'), tx('remova a pessoa. Os acessos dela saem junto.')),
      lead('li', tx('De toda a equipe, num sistema:'), tx('em Conexões, desligue “A equipe usa”. Você continua usando.'))),
    el('p', null, tx('O Revy apaga o acesso aqui e pede ao sistema para cortar também. Um token colado você apaga também no site do sistema.'))],
});

function openTeamLoginGuide(section) {
  const back = document.activeElement, title = el('h2', null, tx('Como funciona o login da equipe')), close = button('tl-close');
  title.id = 'team-login-guide-title'; close.innerHTML = CLOSE; close.setAttribute('aria-label', tx('Fechar'));
  const time = el('div', 'tl-time'); time.innerHTML = CLOCK;
  time.append(el('p', null, el('strong', null, tx('São 10 minutos para cada parte')), tx('Tocar em Entrar, terminar o login e enviar a mensagem. Se o tempo acabar, nada é ligado: basta pedir de novo para receber outro link.')));
  let target;
  const more = el('div', 'tl-more', ...Object.entries(sections()).map(([key, [name, ...content]]) => {
    const summary = el('summary', null, el('span', null, name)), d = el('details', null, summary, el('div', null, ...content));
    summary.insertAdjacentHTML('beforeend', DOWN);
    if (key === section) { d.open = true; target = d; }
    return d;
  }));
  const body = el('div', 'tl-body',
    el('p', null, tx('Você liga o sistema uma vez. Depois, cada pessoa da equipe entra com a própria conta. Ninguém usa a sua, e cada um vê só o que a conta dele deixa.')),
    el('div', null, el('h3', null, tx('O que a pessoa faz')), el('ol', 'tl-steps', ...steps().map(([what, detail]) => el('li', null, el('strong', null, what), el('span', null, detail))))),
    time, more);
  body.tabIndex = -1;
  const d = el('dialog', 'tl-guide', el('div', 'tl-top', title, close), body); d.setAttribute('aria-labelledby', title.id);
  close.addEventListener('click', () => d.close());
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  // The page's own shortcuts stay quiet behind the window (Esc on the Map also closes its section).
  d.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); d.close(); } });
  d.addEventListener('close', () => { d.remove(); back?.focus?.({ preventScroll: true }); });
  document.body.append(d); d.showModal();
  // On the body, the arrow keys already scroll it.
  (target?.querySelector('summary') ?? body).focus({ preventScroll: true });
  if (target) body.scrollTop = target.offsetTop - body.offsetTop - 8;
}

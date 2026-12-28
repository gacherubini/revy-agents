// "Onde o Desenvolvedor trabalha", in the Developer's settings: on the server, or only on the person's own computer (ops/pipeline/link).
// A computer connects through the desktop app open on it (window.revyApp.developer, desktop/preload.cjs), which asks for the person's yes there.
import { tx, txHtml } from './language.mjs';
import { escapar } from './characters.mjs';
import { opcaoHtml, marcarOpcao, ligarOpcoes } from './agent-dialogs.mjs';
import { confirmar } from './dashboard-channel.mjs';

const EVERY_MS = 4000, SYSTEM = { darwin: 'Mac', win32: 'Windows' };
export function statusOf(c) {
  if (c.update === 'computer') return tx('atualize o aplicativo do Revy nele');
  if (c.update === 'server') return tx('atualize o Revy do servidor');
  return c.paused ? tx('pausado nele') : c.connected ? tx('conectado') : tx('desligado ou sem internet');
}

// `read()`: { computador, noProprio }; `ask()`: { ticket }; `remove(id)`. `app`: the bridge of the desktop app, or null in a browser.
export function mountPlace({ box, value, read, ask, remove, app = null, onChange }) {
  let place = value === 'computer' ? 'computer' : 'server', computer = null, here = null, hidden = true, busy = false, problem = '';
  box.className = 'es-onde'; box.hidden = true;
  box.innerHTML = txHtml`<h3 id="es-onde-t">Onde o Desenvolvedor trabalha</h3><div class="es-lugares" role="radiogroup" aria-labelledby="es-onde-t">${
    opcaoHtml('server', txHtml`<strong>No servidor</strong><small>Funciona com o seu computador desligado.</small>`)}${
    opcaoHtml('computer', txHtml`<strong>Só no meu computador</strong><small>O código, os testes e o Claude rodam lá. A conversa e as tarefas continuam aqui.</small>`)}</div><div class="es-computador"></div>`;
  const choices = box.querySelector('.es-lugares'), mine = box.querySelector('.es-computador');
  const draw = () => {
    box.hidden = hidden; marcarOpcao(choices, place);
    // Connected, it shows also with the choice on the server: its tasks go on there, and it can be removed.
    mine.hidden = place !== 'computer' && !computer;
    const isHere = here?.here && here.name === computer?.name;
    const row = computer ? txHtml`<div class="linha fixa"><span class="txt"><strong>${escapar(computer.name)}</strong><small>${escapar(`${SYSTEM[computer.platform] ?? computer.platform} · ${statusOf(computer)}`)}</small></span>${
      isHere ? txHtml`<button type="button" class="cf-bt" data-prepare>Preparar</button>` : ''}<button type="button" class="cf-bt" data-remove>${tx('Remover')}</button></div>` : '';
    const how = computer ? '' : app
      ? txHtml`<button type="button" class="cf-bt cheio" data-connect${busy ? ' disabled' : ''}>${busy ? tx('Conectando…') : tx('Conectar este computador')}</button>`
      : `<p class="es-nota">${tx('Para conectar um computador, abra esta tela pelo aplicativo do Revy instalado nele.')}</p>`;
    mine.innerHTML = `${row}${how}<p class="erro" role="alert"${problem ? '' : ' hidden'}>${escapar(problem)}</p>`
      + `<p class="es-nota">${tx('As chaves e as contas conectadas do servidor não vão para o seu computador: as tarefas usam o Claude e o GitHub dele. A escolha vale para as tarefas novas.')}</p>`;
  };
  async function look() {
    try { const r = await read(); hidden = r.noProprio === true; computer = r.computador ?? null; } catch { return; }
    here = await app?.state().catch(() => null) ?? null;
    if (!busy) draw();
  }
  async function connect() {
    busy = true; problem = ''; draw();
    try {
      const { ticket } = await ask(), r = await app.connect(ticket);
      if (r?.error) problem = r.error;
    } catch (e) { problem = e.message || tx('Não deu para conectar. Tente de novo.'); }
    busy = false; await look(); draw();
  }
  ligarOpcoes(choices, (v) => { if (v === place) return; place = v; draw(); onChange?.(); });
  mine.addEventListener('click', (e) => {
    if (e.target.closest('[data-connect]') && !busy) connect();
    if (e.target.closest('[data-prepare]')) app.prepare();
    if (e.target.closest('[data-remove]') && computer) {
      const { id, name } = computer;
      confirmar({ titulo: tx`Remover ${name}?`, texto: tx('Ele para de trabalhar agora. As tarefas que estão nele ficam paradas até você conectar o mesmo computador de novo.'), sim: tx('Remover'), fazer: async () => { await remove(id); await look(); } });
    }
  });
  look();
  // Only while someone is looking at it.
  const clock = setInterval(() => { if (!box.isConnected) clearInterval(clock); else if (box.offsetParent && !document.hidden) look(); }, EVERY_MS);
  return { value: () => place, receive: (v) => { place = v === 'computer' ? 'computer' : 'server'; draw(); } };
}

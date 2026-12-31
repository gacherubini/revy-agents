// The Backup tab of Settings (owner only): where the copies go, what became of the last one, the warnings and the key that opens them.
// Everything comes from GET /api/backup (site/server/backup.mjs), which carries no key. The bucket's keys, the password and the backup's own
// key are only in this module's memory and in the open window, and leave with it.
import { locale, tx, txHtml } from './language.mjs';
import { tamanho } from './numbers.mjs';
import { anelHtml } from './waiting.mjs';
import { campoDeSenha, comEntradaNova } from './create-password.mjs';
import { criarJanela } from './agent-dialogs.mjs';
import { mostrarAviso } from './toast.mjs';
import { botao, cartao, esc, ler, linha, pedir, selo, svg } from '/settings-parts.mjs';

const READ_AGAIN_MS = 3000;
// What can be told before asking for the password. The rest the server refuses, with the sentence ready.
const EMPTY = () => ({
  'endpoint-missing': tx('Preencha o endereço.'), 'endpoint-https': tx('O endereço precisa começar com https://, sem senha nem “?”.'), 'bucket-missing': tx('Preencha o nome do bucket.'),
  'access-key-missing': tx('Preencha a chave de acesso.'), 'secret-key-missing': tx('Preencha a chave secreta.'),
  'folder-missing': tx('Escolha uma pasta.'), 'folder-incomplete': tx('Cole o caminho completo, começando por / ou pela letra do disco.'),
});
// The field each refusal belongs to; without one, it goes above the buttons.
const FIELD = {
  'endpoint-missing': 'endpoint', 'endpoint-https': 'endpoint', unreachable: 'endpoint', 'bucket-missing': 'bucket', 'bucket-not-found': 'bucket', 'wrong-region': 'region',
  'access-key-missing': 'accessKey', 'bad-keys': 'accessKey', 'secret-key-missing': 'secretKey',
};
const fieldOf = (code) => FIELD[code] ?? (code.startsWith('folder-') ? 'path' : '');
// Why the last copy failed, and why it didn't reach the cloud (ops/operations/backup-result.mjs).
const COPY_FAILED = (reason, folder) => ({
  'folder-not-found': tx`A pasta ${folder} não está disponível. Ligue o disco e teste de novo.`,
  'folder-not-writable': tx`Não consegui gravar na pasta ${folder}. Libere a escrita e teste de novo.`,
  'folder-inside-revy': tx`A pasta ${folder} é do próprio Revy Agents. Escolha uma fora dela.`,
  'disk-full': tx('O disco está cheio. Libere espaço e teste de novo.'),
}[reason] ?? tx('Não consegui terminar a cópia. Teste de novo daqui a pouco.'));
const SEND_FAILED = (reason) => ({
  'bad-keys': tx('O serviço não reconheceu as chaves. Troque os dados da nuvem aqui embaixo.'),
  'bucket-not-found': tx('O serviço não achou o bucket. Troque os dados da nuvem aqui embaixo.'),
  'no-permission': tx('As chaves não têm permissão nesse bucket. Troque os dados da nuvem aqui embaixo.'),
  'wrong-region': tx('O serviço usa outra região. Troque os dados da nuvem aqui embaixo.'),
  interrupted: tx('O envio parou no meio. Teste de novo e deixe o Revy Agents ligado até o fim.'),
  unreachable: tx('Não consegui chegar ao serviço. Confira a internet e teste de novo.'),
}[reason] ?? tx('O serviço recusou a cópia. Teste de novo daqui a pouco.'));

const hour = (ms) => new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
const isToday = (ms) => new Date(ms).toDateString() === new Date().toDateString();
function when(ms) {
  const day = new Date(ms), yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (isToday(ms)) return tx`Hoje às ${hour(ms)}`;
  if (day.toDateString() === yesterday.toDateString()) return tx`Ontem às ${hour(ms)}`;
  const otherYear = day.getFullYear() !== yesterday.getFullYear() && { year: 'numeric' };
  return tx`${day.toLocaleDateString(locale, { day: 'numeric', month: 'short', ...otherYear })} às ${hour(ms)}`;
}

const status = (tone, text) => `<span class="aj-estado ${tone}">${tone === 'busy' ? anelHtml(18) : '<i></i>'}${text}</span>`;
const guide = (address, text) => (address ? ` <a href="${esc(address)}" target="_blank" rel="noopener noreferrer">${text}</a>` : '');
const facts = (pairs) => `<dl class="bk-dados">${pairs.map(([name, value]) => `<dt>${name}</dt><dd>${esc(value)}</dd>`).join('')}</dl>`;
const skeleton = (lines) => `<section class="aj-cartao" aria-hidden="true">${'<div class="aj-linha"><span class="osso osso-ic"></span><div class="aj-txt bk-osso"><span class="osso osso-titulo"></span><span class="osso osso-texto"></span></div></div>'.repeat(lines)}</section>`;
const blankForm = () => ({ endpoint: '', bucket: '', region: '', accessKey: '', secretKey: '', path: '' });

export async function mountBackup(place) {
  place.innerHTML = '<div id="bk-aviso"></div><div id="bk-copia" aria-live="polite"></div><div id="bk-onde"></div><div id="bk-chave"></div>';
  const $ = (id) => place.querySelector(`#${id}`);
  let data = null, choice = null, form = blankForm(), refusal = null; // `refusal`: { code, text, asked }
  // `typed`: { change, password }, of a save the service refused. It only comes back filled in for that same save, with nothing changed.
  let typed = null, canPick = false, gone = false;

  // ---- the warning and the last copy ----
  const failed = () => data.lastRun?.ok === false;
  function warning() {
    const box = (title, text, action = '', wrong = false) => `<div class="bk-aviso${wrong ? ' erro' : ''}" role="${wrong ? 'alert' : 'status'}">${svg('alerta')}<div class="aj-txt"><b>${title}</b><span>${text}</span></div>${action}</div>`;
    if (failed()) return box(isToday(data.lastRun.at) ? tx('A cópia de hoje falhou') : tx('A última cópia falhou'), esc(COPY_FAILED(data.lastRun.reason, data.folder)), data.running ? '' : botao('test', tx('Testar agora'), 'cheio'), true);
    const turnOn = () => (choice ? '' : botao('open-cloud', tx('Ligar a nuvem'), 'cheio'));
    if (!data.destination) return box(tx('O backup está desligado'), tx('Nenhuma cópia está sendo feita. Escolha aqui embaixo onde ela fica.'), turnOn());
    if (!data.onlyHere) return '';
    const only = tx('Seu backup existe só neste computador');
    if (data.destination === 'here') return box(data.lastGood ? only : tx('Seu backup vai ficar só neste computador'), tx('Se o disco quebrar, a cópia se perde junto.'), turnOn());
    return box(only, data.lastRun?.cloud === 'failed' ? tx('O último envio para a nuvem falhou.') : data.cloud.sent ? tx('A nuvem está ligada, mas a última cópia ainda não chegou lá.') : tx('A nuvem está ligada, mas nenhuma cópia chegou lá ainda.'));
  }
  function places() {
    const { running, lastRun, cloud, folder } = data, chosen = data.destination === 'folder';
    const row = (icon, tone, name, text, end) => linha(selo(icon, tone), name, esc(text), end, { classe: 'bk-lugar' });
    const here = running?.step === 'copying' ? status('busy', tx('Copiando'))
      : failed() && lastRun.reason === 'folder-not-found' ? status('problema', tx('Não abre'))
        : data.inFolder ? status('ok', tx('Guardada')) : status('', tx('Vazia'));
    const first = chosen ? row('pasta', 'amarelo', tx('Na pasta escolhida'), folder, here) : row('pc', 'verde', tx('Neste computador'), folder, here);
    if (!cloud) return first;
    const lost = !running && (lastRun?.cloud === 'failed' || (cloud.sent && data.onlyHere));
    const end = running ? (running.step === 'sending' ? status('busy', tx('Enviando')) : status('', tx('Na espera')))
      : lost ? status('problema', tx('Não chegou')) : cloud.sent ? status('ok', tx('Enviada'))
        : cloud.sent === false ? status('atencao', tx('Nada enviado')) : status('', tx('Sem informação'));
    const text = lost && lastRun?.cloud === 'failed' ? SEND_FAILED(lastRun.cloudReason) : !running && cloud.sent === null ? tx('A próxima cópia diz se chegou.') : tx`Bucket ${cloud.bucket}`;
    return first + row('nuvem', 'azul', tx('Na nuvem'), text, end);
  }
  function lastCopy() {
    const { running, lastGood } = data;
    const line = running ? `<b>${tx('Fazendo uma cópia agora')}</b><span>${tx`Começou às ${hour(running.since)}. Você pode sair desta tela.`}</span>`
      : lastGood ? `<b>${when(lastGood.at)}</b><span>${tamanho(lastGood.bytes)}</span>` : `<span>${failed() || !data.destination ? tx('Nenhuma cópia ainda.') : tx('Nenhuma cópia ainda. Teste agora para fazer a primeira.')}</span>`;
    // With the red warning the button is there: only one "Testar agora" on the screen.
    const test = running ? botao('test', `${anelHtml(18)}${tx('Copiando')}`, '', ' aria-disabled="true"') : failed() || !data.destination ? '' : botao('test', tx('Testar agora'));
    return `<section class="aj-cartao aj-denso bk-copia"><header><div><h2>${failed() && !running && lastGood ? tx('Última cópia que deu certo') : tx('Última cópia')}</h2><div class="bk-quando">${line}</div></div>${test}</header>${lastGood || running || data.inFolder ? places() : ''}</section>`;
  }
  // Only what changed is painted again: the screen reader would repeat it, and the ring would start over.
  const painted = new Map();
  function put(id, html) { if (painted.get(id) !== html) { painted.set(id, html); $(id).innerHTML = html; } }
  function paintCopy() {
    const inside = ['bk-aviso', 'bk-copia'].some((id) => $(id).contains(document.activeElement));
    put('bk-aviso', warning()); put('bk-copia', lastCopy());
    if (inside && !place.contains(document.activeElement)) place.querySelector('[data-a="test"]')?.focus({ preventScroll: true });
  }

  // ---- where it goes ----
  function field(id, label, { type = 'text', hint = '', example = '', whole = false, optional = false, beside = '' } = {}) {
    const wrong = refusal && fieldOf(refusal.code) === id ? refusal.text : '', invalid = wrong || (refusal?.code === 'bad-keys' && id === 'secretKey');
    const input = `<input id="bk-${id}" data-f="${id}" type="${type}" value="${esc(form[id])}" placeholder="${esc(example)}" autocomplete="${type === 'password' ? 'new-password' : 'off'}" spellcheck="false" autocapitalize="off"${invalid ? ' aria-invalid="true"' : ''}${wrong ? ` aria-describedby="bk-e-${id}"` : hint ? ` aria-describedby="bk-d-${id}"` : ''}>`;
    return `<div class="bk-campo${whole ? ' toda' : ''}"><label for="bk-${id}">${label}${optional ? ` <span>${tx('(opcional)')}</span>` : ''}</label>${beside ? `<div class="bk-junto">${input}${beside}</div>` : input}${wrong ? `<p class="bk-erro" id="bk-e-${id}" role="alert">${esc(wrong)}</p>` : hint ? `<small id="bk-d-${id}">${hint}</small>` : ''}</div>`;
  }
  const refused = () => (refusal?.asked ? `<div>${fieldOf(refusal.code) ? '' : `<p class="bk-erro" role="alert">${esc(refusal.text)}</p>`}<p>${tx('Nada foi salvo. O backup continua como estava.')}</p></div>` : '');
  const leavesCloud = () => (data.cloud ? txHtml('<p>A nuvem desliga e as chaves do bucket saem deste computador. As cópias que já estão no bucket ficam lá.</p>') : '');
  const actionOf = (to) => (to === 'cloud' ? (data.cloud ? tx('Salvar os dados') : tx('Ligar a nuvem')) : to === 'folder' ? tx('Usar esta pasta') : tx('Deixar só neste computador'));
  const buttons = (to) => `<div class="bk-acoes"><button type="submit" class="aj-botao cheio">${actionOf(to)}</button>${botao('cancel', tx('Cancelar'))}</div>`;
  const onlyIfElsewhere = () => txHtml('<p>Só protege se a pasta for de outro disco ou sincronizada com a nuvem.</p>');
  function inside(to) {
    if (choice !== to) {
      if (to === 'cloud') return `<div class="bk-dentro">${facts([[tx('Endereço'), data.cloud.endpoint.replace(/^https:\/\//i, '')], [tx('Bucket'), data.cloud.bucket], [tx('Chaves'), tx('Guardadas. Elas não aparecem aqui.')]])}<div class="bk-acoes">${botao('edit', tx('Trocar os dados'))}</div></div>`;
      if (to === 'folder') return `<div class="bk-dentro">${facts([[tx('Pasta'), data.folder]])}${onlyIfElsewhere()}<div class="bk-acoes">${botao('edit', tx('Trocar a pasta'))}</div></div>`;
      return '';
    }
    const body = {
      cloud: () => `<p>${tx('Use a sua conta em qualquer serviço compatível com S3, como o Cloudflare R2.')}${guide(data.guides.cloud, tx('Ver o passo a passo'))}</p><div class="bk-campos">
        ${field('endpoint', tx('Endereço'), { whole: true, example: tx('https://sua-conta.r2.cloudflarestorage.com'), hint: tx('Pode colar com o nome do bucket no fim.') })}
        ${field('bucket', tx('Bucket'), { example: 'backup-revy' })}${field('region', tx('Região'), { example: 'auto', optional: true })}
        ${field('accessKey', tx('Chave de acesso'))}${field('secretKey', tx('Chave secreta'), { type: 'password' })}</div>
        ${refused() || `<p>${data.cloud ? `${tx('Para mudar qualquer dado, preencha as duas chaves de novo.')} ` : ''}${tx('Antes de salvar, um arquivo pequeno é gravado e apagado no bucket, para conferir os dados.')}</p>`}`,
      folder: () => `<div class="bk-campos">${field('path', tx('Pasta'), { whole: true, example: tx('/Volumes/HD Externo/Revy'), hint: canPick ? '' : tx('O caminho completo, no computador onde o Revy Agents roda.'), beside: canPick ? botao('pick', tx('Escolher pasta')) : '' })}</div>${onlyIfElsewhere()}${leavesCloud()}${refused()}`,
      here: () => (leavesCloud() || (!data.destination ? `<p>${esc(tx`Uma cópia por dia vai para a pasta ${data.folder}.`)}</p>` : '') || txHtml('<p>As próximas cópias voltam para a pasta padrão. As que estão na pasta de agora ficam lá.</p>')) + refused(),
    }[to]();
    return `<form class="bk-dentro" data-form="${to}" novalidate>${body}${buttons(to)}</form>`;
  }
  function paintWhere() {
    const options = [['cloud', 'nuvem', 'azul', tx('Nuvem'), tx('Uma cópia a mais, fora deste computador, na sua conta.')],
      ['folder', 'pasta', 'amarelo', tx('Uma pasta que eu escolher'), tx('Um HD externo ou uma pasta do Google Drive, por exemplo.')],
      ['here', 'pc', 'verde', tx('Só neste computador'), tx('Se o disco quebrar, a cópia vai junto.')]].filter(([to]) => to !== 'folder' || !data.docker);
    const marked = choice ?? data.destination;
    $('bk-onde').innerHTML = `<section class="aj-cartao"><header><h2 id="bk-onde-t">${tx('Onde o backup fica')}</h2></header><div role="radiogroup" aria-labelledby="bk-onde-t">${options.map(([to, icon, tone, name, text]) => `<div class="bk-item"><label class="aj-linha">${selo(icon, tone)}<span class="aj-txt"><b>${name}${to === 'cloud' ? `<span class="bk-tag">${tx('Recomendada')}</span>` : ''}</b><span>${text}</span></span>${to === data.destination ? `<span class="bk-uso">${tx('Em uso')}</span>` : ''}<input class="bk-radio" type="radio" name="bk-onde" value="${to}"${to === marked ? ' checked' : ''}></label>${to === marked ? inside(to) : ''}</div>`).join('')}</div>${data.docker ? `<p class="bk-pe">${tx('No Docker, a pasta das cópias é escolhida na instalação.')}${guide(data.guides.docker, tx('Ver como trocar'))}</p>` : ''}</section>`;
  }
  const paintKey = () => { $('bk-chave').innerHTML = cartao(linha(selo('chave', 'laranja'), tx('Chave do backup'), tx('Sem ela, nenhuma cópia abre. Guarde fora deste computador.'), botao('see-key', tx('Ver a chave')), { classe: 'bk-chave-linha' })); };
  const focusMarked = () => (place.querySelector('.bk-radio:checked') ?? place.querySelector('.bk-radio'))?.focus({ preventScroll: true });
  const focusRefusal = () => (place.querySelector('#bk-onde [aria-invalid=true]') ?? place.querySelector('#bk-onde [type=submit]'))?.focus();

  function choose(to, atField = false) {
    choice = to; refusal = typed = null;
    if (to === 'cloud' && data.cloud && !form.endpoint) Object.assign(form, { endpoint: data.cloud.endpoint, bucket: data.cloud.bucket, region: data.cloud.region });
    if (to === 'folder' && data.destination === 'folder' && !form.path) form.path = data.folder;
    paintCopy(); paintWhere();
    if (atField) place.querySelector('#bk-onde form input')?.focus(); else focusMarked();
  }
  function cancel() { choice = refusal = typed = null; form = blankForm(); paintCopy(); paintWhere(); focusMarked(); }

  // ---- the window: the password, and then the key ----
  let afterClosing = null, keepTyped = false;
  const box = criarJanela({ id: 'dlg-backup', classe: 'aj-janela bk-janela' });
  const wipe = () => { box.meio.replaceChildren(); box.pe.replaceChildren(); box.pe.hidden = true; };
  // Registered after the window's own: it gives the focus back to what opened it, and here the form may ask for it.
  box.el.addEventListener('close', () => {
    wipe();
    if (!keepTyped) typed = null;
    keepTyped = false;
    const next = afterClosing; afterClosing = null; next?.();
  });
  function askPassword({ title, text, action, wait, change = null, send, done, refuse }) {
    if (typed?.change !== change) typed = null;
    const creating = data.noPassword;
    box.titulo.textContent = title;
    box.meio.innerHTML = `<form id="f-backup" novalidate><p>${creating ? tx('Você ainda não tem uma senha no painel. Crie uma agora: ela também serve para entrar.') : text}</p><div class="bk-campo"><label for="bk-senha">${tx('Sua senha do painel')}</label><input type="password" id="bk-senha" aria-describedby="bk-senha-erro"></div><p class="bk-erro" id="bk-senha-erro" role="alert" hidden></p><div class="bk-espera" role="status"></div></form>`;
    box.pe.innerHTML = `<button type="submit" form="f-backup" class="cf-bt cheio">${action}</button><button type="button" class="cf-bt" data-fechar>${tx('Cancelar')}</button>`;
    box.pe.hidden = false;
    const input = box.meio.querySelector('input'), error = box.meio.querySelector('.bk-erro'), waiting = box.meio.querySelector('.bk-espera');
    const password = campoDeSenha(input); password.pintar(creating);
    const inputs = [...box.meio.querySelectorAll('input')];
    for (const i of inputs) i.value = typed?.password ?? '';
    const deny = (sentence) => { error.textContent = sentence; error.hidden = false; input.setAttribute('aria-invalid', 'true'); input.focus(); input.select(); };
    const lock = (on) => { box.el.toggleAttribute('data-travado', on); for (const b of box.pe.children) b.disabled = on; for (const i of inputs) i.readOnly = on; waiting.innerHTML = on ? `${anelHtml(18)}<span>${wait}</span>` : ''; };
    box.meio.querySelector('form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (box.el.hasAttribute('data-travado')) return;
      if (!input.value) return deny(creating ? tx('Crie uma senha para continuar.') : tx('Digite a sua senha.'));
      if (creating && [...input.value].length < 10) return deny(tx('A senha precisa ter 10 caracteres ou mais.'));
      if (password.falta()) return deny(password.falta());
      error.hidden = true; input.removeAttribute('aria-invalid'); lock(true);
      let answer, problem;
      try { answer = await comEntradaNova(() => send(input.value)); } catch (e) { problem = e; }
      if (gone) return;
      lock(false);
      if (problem && !(refuse && problem.code)) return deny(problem.message);
      // The password was right: whoever had none has this one now.
      data.noPassword = false;
      if (!problem) { typed = null; return done(answer); }
      typed = { change, password: input.value }; keepTyped = true;
      refuse(problem);
    });
    box.abrir(input);
  }
  function showKey(key) {
    if (!box.el.open) return;
    box.titulo.textContent = tx('Chave do backup');
    box.meio.innerHTML = `<p>${tx('Guarde esta chave fora deste computador, num gerenciador de senhas ou num papel. Sem ela, nenhuma cópia abre, nem as da nuvem.')}</p><code class="bk-a-chave" tabindex="0" aria-label="${esc(tx('Chave do backup'))}">${esc(key)}</code>`;
    box.pe.innerHTML = `<button type="button" class="cf-bt cheio" data-copy>${tx('Copiar a chave')}</button><button type="button" class="cf-bt" data-fechar>${tx('Fechar')}</button>`;
    const copy = box.pe.querySelector('[data-copy]'), shown = box.meio.querySelector('code');
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(shown.textContent); copy.textContent = tx('Chave copiada'); }
      catch { getSelection().selectAllChildren(shown); copy.textContent = tx('Selecionada: agora copie'); } // no clipboard outside https
      setTimeout(() => { copy.textContent = tx('Copiar a chave'); }, 1800);
    });
    copy.focus();
  }
  const seeKey = () => askPassword({
    title: tx('Ver a chave do backup'), text: tx('Quem tem a chave e uma cópia consegue ler tudo o que está nela. Digite a sua senha do painel para continuar.'), action: tx('Ver a chave'), wait: tx('Conferindo a senha.'),
    send: (senha) => pedir('/api/backup/key', { senha }), done: ({ key }) => showKey(key),
  });

  // ---- saving ----
  function missing(to) {
    const endpoint = form.endpoint.trim(), path = form.path.trim();
    if (to === 'cloud') return !endpoint ? 'endpoint-missing' : !/^https:\/\//i.test(endpoint) ? 'endpoint-https' : !form.bucket.trim() ? 'bucket-missing' : !form.accessKey.trim() ? 'access-key-missing' : !form.secretKey.trim() ? 'secret-key-missing' : null;
    if (to === 'folder') return !path ? 'folder-missing' : !/^([\\/]|[A-Za-z]:[\\/])/.test(path) ? 'folder-incomplete' : null;
    return null;
  }
  function save(to) {
    const code = missing(to);
    refusal = code && { code, text: EMPTY()[code] };
    paintWhere();
    if (refusal) return focusRefusal();
    const { path, ...cloud } = form, change = { to, ...(to === 'cloud' ? cloud : to === 'folder' ? { path } : {}) };
    askPassword({
      title: actionOf(to), action: actionOf(to), change: JSON.stringify(change), text: tx('Digite a sua senha do painel para confirmar.'),
      wait: { cloud: tx('Conferindo os dados com o serviço. Pode levar até 20 segundos.'), folder: tx('Conferindo a pasta.'), here: tx('Salvando.') }[to],
      send: (senha) => pedir('/api/backup/destination', { ...change, senha }),
      done(state) {
        reading++; // a read asked before this change is already old
        data = { ...data, ...state }; choice = refusal = null; form = blankForm();
        paintCopy(); paintWhere();
        afterClosing = focusMarked; box.fechar();
        mostrarAviso({ cloud: tx('Nuvem ligada. A primeira cópia já começou.'), folder: tx('Pasta salva. A primeira cópia já começou.'), here: tx('Salvo. Uma cópia já começou.') }[to]);
        follow();
      },
      refuse(e) { refusal = { code: e.code, text: e.message, asked: true }; paintWhere(); afterClosing = focusRefusal; box.fechar(); },
    });
  }

  // ---- while a copy runs ----
  let following = false, timer = null, reading = 0;
  function follow() { following = true; clearTimeout(timer); timer = setTimeout(readAgain, READ_AGAIN_MS); }
  async function readAgain() {
    clearTimeout(timer);
    const mine = ++reading, news = await ler('/api/backup').catch(() => null); // unreachable for a moment: the next one tells
    if (gone || mine !== reading) return;
    if (news) {
      data = news; paintCopy();
      if (following && !news.running) { following = false; tellEnd(news.lastRun); }
    }
    if (following) follow();
  }
  function tellEnd(run) {
    if (run?.ok) mostrarAviso(run.cloud === 'sent' ? tx('Cópia pronta e enviada') : run.cloud === 'failed' ? tx('Cópia pronta aqui, mas não chegou na nuvem') : tx('Cópia pronta'));
  }
  async function test() {
    if (following) return mostrarAviso(tx('Já há uma cópia em andamento'));
    following = true;
    try { if (!(await pedir('/api/backup/run')).started) mostrarAviso(tx('Já há uma cópia em andamento')); }
    catch (e) { following = false; if (!gone) mostrarAviso(e.message, { ms: 8000 }); return; }
    if (!gone) await readAgain();
  }

  // ---- what the person touches ----
  place.addEventListener('change', (e) => {
    if (e.target.name !== 'bk-onde') return;
    if (e.target.value === data.destination) cancel(); else choose(e.target.value);
  });
  place.addEventListener('input', (e) => { const { f } = e.target.dataset; if (f) form[f] = e.target.value; });
  place.addEventListener('submit', (e) => { e.preventDefault(); save(e.target.dataset.form); });
  place.addEventListener('click', async (e) => {
    const action = e.target.closest('[data-a]')?.dataset.a;
    if (action === 'test') await test();
    else if (action === 'open-cloud') choose('cloud', true);
    else if (action === 'edit') choose(data.destination, true);
    else if (action === 'cancel') cancel();
    else if (action === 'see-key') seeKey();
    else if (action === 'read-again') await open();
    else if (action === 'pick') {
      const picked = await window.revyApp.esteComputador.escolherPasta().catch(() => null);
      if (!picked || gone || choice !== 'folder') return;
      form.path = picked; refusal = null; paintWhere(); $('bk-path').focus();
    }
  });
  // Another tab or another page: the key and the passwords don't stay behind, not even in the page the browser keeps for "back".
  const clean = () => { wipe(); typed = null; if (box.el.open) box.fechar(); };
  function leave() {
    gone = true; clearTimeout(timer); clean(); form = blankForm(); box.el.remove();
    removeEventListener('hashchange', leave); removeEventListener('pagehide', clean);
  }
  addEventListener('hashchange', leave); addEventListener('pagehide', clean);

  async function open() {
    place.setAttribute('aria-busy', 'true'); painted.clear();
    $('bk-aviso').replaceChildren(); $('bk-copia').innerHTML = `<span class="bk-leitor">${tx('Carregando')}</span>${skeleton(2)}`; $('bk-onde').innerHTML = skeleton(3);
    const app = window.revyApp?.esteComputador;
    // Only the app running on this computer picks a folder that is really here: connected to a server, it would be of the wrong computer.
    const [state, here] = await Promise.all([ler('/api/backup').catch(() => null), typeof app?.escolherPasta === 'function' ? app.ler().catch(() => null) : null]);
    if (gone) return;
    place.removeAttribute('aria-busy');
    if (!state) {
      $('bk-onde').replaceChildren();
      $('bk-copia').innerHTML = cartao(`<div class="bk-vazio" role="alert"><span>${tx('Não consegui ler o estado do backup. As cópias que já existem continuam guardadas.')}</span>${botao('read-again', tx('Tentar de novo'))}</div>`);
      return;
    }
    data = state; canPick = here?.local === true;
    paintCopy(); paintWhere(); paintKey();
    if (data.running) follow();
  }
  await open();
}

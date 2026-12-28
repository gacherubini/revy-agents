// Developer Settings: the pipeline stages ("How it works", in a window). Each switch writes at once. Brakes stay on the
// default or what is stored; repo, model and account are per card, chosen in the conversation's "New request".
// `montarEsteira` draws the section and returns what to write.
import { tx, txHtml } from './language.mjs';
import { escapar } from './characters.mjs';
import { rotuloDaEtapa } from './pipeline-conversation.mjs';
import { mountPlace } from './developer-place.mjs';

// Each stage with the board name and what it does, in the owner's words. Each one's skills (ids) are in "Details".
const ETAPAS = [
  ['grill', tx('Faz perguntas até entender o pedido.')], ['produto', tx('Escreve o plano para você aprovar.')], ['design', tx('Desenha a tela antes de fazer.')],
  ['dev', tx('Escreve o código e roda os testes.')], ['qa', tx('Testa o que foi feito.')], ['review', tx('Revisa o código antes de entregar.')], ['seguranca', tx('Procura falhas de segurança.')],
].map(([id, faz]) => [id, rotuloDaEtapa(id), faz]);
// Without `opcoes.etapasNoAr` (old server), the previous list counts: design, QA, Review and Security come later.
const NO_AR_ANTES = ['grill', 'produto', 'dev'];

// Where the last check of each repository's tasks runs. A repository with no test found on GitHub cannot be turned on: the owner says which file has them.
function githubRow(r, i) {
  const known = Array.isArray(r.tests) && r.tests.length > 0, id = `es-gh-${i}`;
  const what = r.resting ? tx('O GitHub não testou as últimas PRs daqui. Por um dia, os testes rodam no computador.') : r.tests === null && !r.workflows.length ? tx('Não consegui ver os testes deste repositório.')
    : !known ? tx('Não achei testes que rodem numa PR. Escolha o arquivo dos testes.')
      : r.privado === false ? tx('Público: testar no GitHub é de graça.')
        : r.privado ? tx('Privado: gasta a cota de testes da sua conta no GitHub.') : tx('Se for privado, gasta a cota de testes da sua conta no GitHub.');
  const choose = (!known || r.asked) && r.workflows.length
    ? `<select class="es-gh-arquivo" data-github-file="${i}" aria-label="${escapar(tx`Arquivo dos testes de ${r.repo}`)}"><option value="">${tx('Escolher arquivo')}</option>${r.workflows.map((w) => `<option value="${escapar(w)}"${r.tests?.includes(w) ? ' selected' : ''}>${escapar(w.split('/').pop())}</option>`).join('')}</select>` : '';
  return `<li><div class="linha fixa"><span class="txt"><strong id="${id}">${escapar(r.repo)}</strong><small>${what}</small>${choose}</span>`
    + `<button type="button" class="troca" role="switch" data-github="${i}" aria-checked="${r.on}" aria-labelledby="${id}"${known || r.on ? '' : ' disabled'}></button></div></li>`;
}

// `readGithub`: () => the repositories ({ repo, privado, on, tests, asked, workflows }), read when the window is drawn. Without it, or with none, the section stays out.
// `computer`: { read, ask, remove, app } of developer-place.mjs; without it that section stays out.
export function montarEsteira({ raiz, esteira, opcoes, aoMudar, readGithub, computer = null }) {
  const padrao = opcoes.esteiraPadrao ?? {};
  const etapas = { ...padrao.etapas, ...esteira?.etapas };
  // Still without ready skill (outside etapasNoAr): show off and locked.
  const noAr = new Set(Array.isArray(opcoes.etapasNoAr) ? opcoes.etapasNoAr : NO_AR_ANTES);
  const DEPOIS = new Set(ETAPAS.map(([id]) => id).filter((id) => !noAr.has(id)));
  for (const e of DEPOIS) etapas[e] = false;

  raiz.classList.add('esteira-config');
  const etapaHtml = ([id, nome, faz]) => {
    const travada = DEPOIS.has(id);
    return `<li><div class="linha fixa"><span class="txt"><strong>${nome}</strong><small>${faz}</small></span>`
      + `${travada ? txHtml('<span class="es-tag">chega depois</span>') : ''}<button type="button" class="troca" role="switch" data-etapa="${id}" aria-checked="${etapas[id] === true}" aria-label="${nome}"${travada ? ' disabled' : ''}></button></div></li>`;
  };
  const comSkills = ETAPAS.filter(([id]) => opcoes.skills?.[id]?.length);
  const detalhes = comSkills.length ? txHtml`<details class="es-detalhes"><summary>Detalhes</summary><dl>${comSkills.map(([id, nome]) => `<dt>${nome}</dt><dd class="es-skills-lista">${escapar(opcoes.skills[id].join(', '))}</dd>`).join('')}</dl></details>` : '';
  raiz.innerHTML = txHtml`<p class="es-nota">Ele pode rodar qualquer comando no computador em que trabalha, sem trava. Ligue só as etapas que você quer.</p><ul class="linhas">${ETAPAS.map(etapaHtml).join('')}</ul>${detalhes}<section hidden data-place></section><section class="es-github" hidden></section>`;
  let moved = false, stored = esteira?.place;
  const where = computer && mountPlace({ ...computer, box: raiz.querySelector('[data-place]'), value: esteira?.place, onChange: () => { moved = true; aoMudar?.(); } });

  // Only what the person changed here: the agent on screen may come from the browser's copy, and the server keeps the choices that do not come.
  const github = {}, place = raiz.querySelector('.es-github'), keyOf = (r) => r.repo.toLowerCase();
  let repos = [];
  const drawGithub = () => {
    place.hidden = repos.length === 0;
    if (repos.length) place.innerHTML = txHtml`<h3>Testar no GitHub</h3><p class="es-nota">Ligado, os testes finais de cada tarefa rodam no GitHub e deixam este computador livre. O código sobe antes, numa PR de rascunho.</p><ul class="linhas">${repos.map(githubRow).join('')}</ul>`;
  };
  const choose = (r) => { github[keyOf(r)] = { on: r.on, ...(r.asked && r.tests?.length && { workflows: r.tests }) }; aoMudar?.(); };
  readGithub?.().then((list) => { repos = (Array.isArray(list) ? list : []).map((r) => ({ ...r, read: r })); drawGithub(); }, () => {});
  raiz.addEventListener('change', (e) => {
    const r = repos[e.target.closest('[data-github-file]')?.dataset.githubFile]; if (!r) return;
    Object.assign(r, { tests: e.target.value ? [e.target.value] : [], asked: Boolean(e.target.value), on: Boolean(e.target.value) && r.on });
    choose(r); drawGithub();
  });

  raiz.addEventListener('click', (e) => {
    const g = e.target.closest('button[data-github]');
    if (g && !g.disabled) { const r = repos[g.dataset.github]; r.on = !r.on; g.setAttribute('aria-checked', String(r.on)); choose(r); return; }
    const b = e.target.closest('button[data-etapa]'); if (!b || b.disabled) return;
    etapas[b.dataset.etapa] = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', String(etapas[b.dataset.etapa]));
    aoMudar?.();
  });

  return {
    // Goes on the agent save. Without `freios` (the server keeps the stored) and without `repos` (the old list vanishes on this save).
    estado: () => ({ esteira: { etapas: { ...etapas }, ...(moved && { place: where.value() }), ...(Object.keys(github).length && { github: { ...github } }) } }),
    // What was stored: the switch the server refused flips back. `fresh`: the whole block, just read from the server.
    receber(novo, { fresh = false } = {}) {
      Object.assign(etapas, novo?.etapas);
      if (fresh) { stored = novo?.place; moved = false; }
      where?.receive(novo?.place ?? stored);
      for (const [key, mine] of Object.entries(github)) {
        const stored = novo?.github?.[key], r = repos.find((x) => keyOf(x) === key);
        if (JSON.stringify(stored) === JSON.stringify(mine)) continue;
        if (stored) github[key] = stored; else delete github[key];
        if (r) Object.assign(r, r.read, stored && { on: stored.on, ...(stored.workflows && { tests: stored.workflows, asked: true }) });
        drawGithub();
      }
      for (const e of DEPOIS) etapas[e] = false;
      for (const b of raiz.querySelectorAll('button[data-etapa]')) b.setAttribute('aria-checked', String(etapas[b.dataset.etapa] === true));
    },
  };
}

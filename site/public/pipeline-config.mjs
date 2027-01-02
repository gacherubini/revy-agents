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
  const what = r.resting ? tx('O GitHub não testou as últimas PRs: por um dia, testa no computador.') : r.tests === null && !r.workflows.length ? tx('Não achei os testes.')
    : !known ? tx('Escolha o arquivo dos testes.')
      : r.privado === false ? tx('Grátis')
        : r.privado ? tx('Usa a cota da sua conta') : tx('Se for privado, usa a cota da sua conta');
  const choose = (!known || r.asked) && r.workflows.length
    ? `<select class="es-gh-arquivo" data-github-file="${i}" aria-label="${escapar(tx`Arquivo dos testes de ${r.repo}`)}"><option value="">${tx('Escolher arquivo')}</option>${r.workflows.map((w) => `<option value="${escapar(w)}"${r.tests?.includes(w) ? ' selected' : ''}>${escapar(w.split('/').pop())}</option>`).join('')}</select>` : '';
  return `<li><div class="linha fixa"><span class="txt"><strong id="${id}">${escapar(r.repo)}</strong><small>${what}</small>${choose}</span>`
    + `<button type="button" class="troca" role="switch" data-github="${i}" aria-checked="${r.on}" aria-labelledby="${id}"${known || r.on ? '' : ' disabled'}></button></div></li>`;
}

// The issues with the label `revy` of each repository become tasks (ops/pipeline/issue-tasks.mjs). All off until the owner turns one on.
const issueRow = (r, i) => `<li><div class="linha fixa"><span class="txt"><strong id="es-is-${i}">${escapar(r.repo)}</strong></span><button type="button" class="troca" role="switch" data-issues="${i}" aria-checked="${r.issues === true}" aria-labelledby="es-is-${i}"></button></div></li>`;

// `readGithub`: () => the repositories ({ repo, privado, on, tests, asked, workflows, issues }), read when the window is drawn. Without it, or with none, the sections stay out.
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
  raiz.innerHTML = txHtml`<p class="es-nota">Ele roda qualquer comando no computador em que trabalha, sem trava.</p><ul class="linhas">${ETAPAS.map(etapaHtml).join('')}</ul>${detalhes}<section hidden data-place></section><section class="es-github" hidden></section><section class="es-issues" hidden></section>`;
  let moved = false, stored = esteira?.place;
  const where = computer && mountPlace({ ...computer, box: raiz.querySelector('[data-place]'), value: esteira?.place, onChange: () => { moved = true; aoMudar?.(); } });

  // Only what the person changed here: the agent on screen may come from the browser's copy, and the server keeps the choices that do not come.
  const github = {}, issues = {}, place = raiz.querySelector('.es-github'), keyOf = (r) => r.repo.toLowerCase();
  let repos = [];
  const drawGithub = () => {
    // One with no test file has nothing to choose; it shows only while it is on, to be turned off.
    const rows = repos.map((r, i) => (r.on || r.read.on || r.tests?.length || r.workflows.length ? githubRow(r, i) : '')).join('');
    place.hidden = !rows;
    if (rows) place.innerHTML = txHtml`<h3>Testar no GitHub</h3><p class="es-nota">Os testes finais rodam lá, numa PR de rascunho.</p><ul class="linhas">${rows}</ul>`;
  };
  const drawIssues = () => {
    const box = raiz.querySelector('.es-issues');
    box.hidden = !repos.length;
    if (repos.length) box.innerHTML = txHtml`<h3>Issues do GitHub</h3><p class="es-nota">Uma issue com a etiqueta revy vira uma tarefa, e o plano espera o seu sim. Só conta a etiqueta de quem pode escrever no repositório.</p><ul class="linhas">${repos.map(issueRow).join('')}</ul>`;
  };
  const choose = (r) => { github[keyOf(r)] = { on: r.on, ...(r.asked && r.tests?.length && { workflows: r.tests }) }; aoMudar?.(); };
  readGithub?.().then((list) => { repos = (Array.isArray(list) ? list : []).map((r) => ({ ...r, read: r })); drawGithub(); drawIssues(); }, () => {});
  raiz.addEventListener('change', (e) => {
    const r = repos[e.target.closest('[data-github-file]')?.dataset.githubFile]; if (!r) return;
    Object.assign(r, { tests: e.target.value ? [e.target.value] : [], asked: Boolean(e.target.value), on: Boolean(e.target.value) && r.on });
    choose(r); drawGithub();
  });

  raiz.addEventListener('click', (e) => {
    const g = e.target.closest('button[data-github]');
    if (g && !g.disabled) { const r = repos[g.dataset.github]; r.on = !r.on; g.setAttribute('aria-checked', String(r.on)); choose(r); return; }
    const s = e.target.closest('button[data-issues]');
    if (s) { const r = repos[s.dataset.issues]; r.issues = r.issues !== true; s.setAttribute('aria-checked', String(r.issues)); issues[keyOf(r)] = r.issues; aoMudar?.(); return; }
    const b = e.target.closest('button[data-etapa]'); if (!b || b.disabled) return;
    etapas[b.dataset.etapa] = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', String(etapas[b.dataset.etapa]));
    aoMudar?.();
  });

  return {
    // Goes on the agent save. Without `freios` (the server keeps the stored) and without `repos` (the old list vanishes on this save).
    estado: () => ({ esteira: { etapas: { ...etapas }, ...(moved && { place: where.value() }), ...(Object.keys(github).length && { github: { ...github } }), ...(Object.keys(issues).length && { issues: { ...issues } }) } }),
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
      for (const key of Object.keys(issues)) {
        const stored = novo?.issues?.[key], r = repos.find((x) => keyOf(x) === key);
        if (stored === issues[key]) continue;
        if (stored === undefined) delete issues[key]; else issues[key] = stored;
        if (r) r.issues = stored ?? r.read.issues;
        drawIssues();
      }
      for (const e of DEPOIS) etapas[e] = false;
      for (const b of raiz.querySelectorAll('button[data-etapa]')) b.setAttribute('aria-checked', String(etapas[b.dataset.etapa] === true));
    },
  };
}

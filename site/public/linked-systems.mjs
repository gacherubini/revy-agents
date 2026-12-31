// "Linked systems" on the Connections screen: each system connected by its address, what its tools do, who has signed in and the "the team
// uses it" switch. It does not depend on Composio. Taking the mark off asks first, and says who loses the access.
//
//   criarSistemas({ api, abrir, atualizar })
//     abrir()       opens "connect by address"
//     atualizar()   rereads the state and calls `mostrar` with it
//   .mostrar({ todas, leitura, enderecoNaInternet, guia })   `leitura`: null | 'so-dono' | 'falhou'
import { tx, locale } from './language.mjs';
import { chaveDaEquipe } from './connect-app.mjs';
import { anelHtml, ocupar } from './waiting.mjs';

const MAIS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
const FECHAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
function el(tag, classe, ...filhos) { const e = document.createElement(tag); if (classe) e.className = classe; e.append(...filhos.filter((f) => f != null)); return e; }
function botao(classe, texto) { const b = el('button', classe, texto); b.type = 'button'; return b; }
const juntar = (nomes) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(nomes);

export function oQueFazem({ leem, mudam }) {
  const le = leem === 1 ? tx('1 lê') : tx`${leem} leem`, muda = mudam === 1 ? tx('1 muda algo') : tx`${mudam} mudam algo`;
  return !mudam ? le : !leem ? muda : `${le}, ${muda}`;
}

export function criarSistemas({ api, abrir, atualizar }) {
  const raiz = el('section', 'sistemas'), titulo = el('h2', null, tx('Sistemas ligados')), topo = el('div', 'sis-topo', titulo), corpo = el('div');
  titulo.id = 't-sistemas'; raiz.setAttribute('aria-labelledby', titulo.id);
  const guia = el('a', 'sis-guia', tx('Como funciona o login da equipe')); guia.target = '_blank'; guia.rel = 'noopener noreferrer'; guia.hidden = true;
  const ligar = botao('acao sis-ligar'); ligar.id = 'ligar-endereco'; ligar.innerHTML = MAIS; ligar.append(el('span', null, tx('Ligar pelo endereço')));
  ligar.addEventListener('click', abrir);
  topo.append(guia, ligar); raiz.append(topo, corpo);
  const parar = el('dialog', 'ligar-dialogo sis-parar'); raiz.append(parar);
  parar.addEventListener('click', (e) => { if (e.target === parar) parar.close(); });

  let dados = null, desenhado = '';
  const ocupados = new Set(), avisos = new Map(); // by id: { erro, texto }

  const nota = (classe, ...partes) => el('p', `sis-nota ${classe}`, el('span', null, ...partes));
  const ligacao = (texto, href, fora) => { const a = el('a', null, texto); a.href = href; if (fora) { a.target = '_blank'; a.rel = 'noopener noreferrer'; } return a; };

  function semEndereco() {
    const [antes, meio, fim = ''] = tx('O painel não tem endereço na internet, então o link de entrada não sai. Em {0} você cola o token de cada pessoa, ou veja {1}.').split(/\{\d\}/);
    return nota('atencao caixa', antes, ligacao(tx('Pessoas'), '/pessoas'), ...(dados.guia ? [meio, ligacao(tx('como dar um endereço ao painel'), dados.guia, true), fim] : [tx(' você cola o token de cada pessoa.')]));
  }

  function marca(f) {
    const chip = el('span', 'sis-marca'); chip.setAttribute('aria-hidden', 'true');
    const inicial = f.nome.charAt(0).toUpperCase();
    if (!f.marca) { chip.textContent = inicial; return chip; }
    const img = el('img'); img.src = f.marca; img.alt = ''; img.addEventListener('error', () => { chip.textContent = inicial; }, { once: true });
    chip.append(img); return chip;
  }

  function linha(f) {
    const s = f.sistema, n = s.entraram.length, ocupado = ocupados.has(s.id), aviso = avisos.get(s.id);
    const desc = el('small', null, s.podeEquipe ? s.endereco : tx('Não pede login, então a equipe não pode usar')); desc.id = `sis-${s.id}`;
    const quem = el('span', 'sis-quem', !s.equipe ? tx('Só você') : ligacao(!n ? tx('Ninguém entrou ainda') : n === 1 ? tx`1 de ${s.pessoas} entrou` : tx`${n} de ${s.pessoas} entraram`, '/pessoas'));
    const chave = chaveDaEquipe(s.equipe, tx`A equipe usa ${f.nome}`);
    chave.dataset.sistema = s.id; chave.setAttribute('aria-describedby', desc.id);
    // The mark comes off even from a system that lost its login; putting it on needs one.
    chave.disabled = ocupado || (!s.podeEquipe && !s.equipe);
    chave.addEventListener('click', () => trocar(f));
    const lado = el('div', 'sis-chave', el('span', 'sis-rotulo', tx('A equipe usa')));
    if (ocupado) lado.insertAdjacentHTML('beforeend', anelHtml(18));
    lado.append(chave);
    const li = el('li', 'sis-linha', el('div', 'sis-nome', marca(f), el('div', null, el('strong', null, f.nome), desc)), el('span', 'sis-faz', oQueFazem(s)), quem, lado);
    if (aviso) { const p = nota(aviso.erro ? 'erro' : 'atencao', aviso.texto); p.setAttribute('role', 'status'); li.append(p); }
    return li;
  }

  function desenhar() {
    if (!dados) return;
    raiz.hidden = dados.leitura === 'so-dono';
    guia.hidden = !dados.guia; if (dados.guia) guia.href = dados.guia;
    const sistemas = dados.todas.filter((f) => f.sistema), vista = JSON.stringify([sistemas, dados.leitura, dados.enderecoNaInternet, dados.guia, [...ocupados], [...avisos]]);
    if (vista === desenhado) return; // a reread that changed nothing does not swap the switch under the finger
    desenhado = vista;
    const foco = corpo.contains(document.activeElement) ? document.activeElement.dataset.sistema : null;
    if (dados.leitura === 'falhou') {
      const b = botao('acao', tx('Tentar de novo')); b.addEventListener('click', () => ocupar(b, tx('Carregando'), atualizar));
      corpo.replaceChildren(el('div', 'sis-vazio', nota('erro', tx('Não deu para carregar os sistemas ligados. Quem já usa continua usando.')), b));
    } else if (!sistemas.length) {
      corpo.replaceChildren(el('div', 'sis-vazio', el('p', null, tx('Nenhum sistema ligado ainda. Cole o endereço MCP de um sistema da empresa e escolha se a equipe também usa, cada pessoa com a própria conta.'))));
    } else {
      const cabeca = el('div', 'sis-cabeca', ...['Sistema', 'Ferramentas', 'Quem usa', 'A equipe usa'].map((t) => el('span', null, tx(t)))); cabeca.setAttribute('aria-hidden', 'true');
      const ul = el('ul', 'sis-lista', ...sistemas.map(linha)); ul.setAttribute('aria-labelledby', titulo.id);
      corpo.replaceChildren(...(dados.enderecoNaInternet ? [] : [semEndereco()]), cabeca, ul);
    }
    if (foco) corpo.querySelector(`[data-sistema="${foco}"]`)?.focus();
  }

  const comFoco = (id) => corpo.querySelector(`[data-sistema="${id}"]`)?.focus();
  // Rereads before letting go of the switch, so it never shows the old position in between.
  async function mudar({ nome, sistema: { id } }, equipe) {
    avisos.delete(id); ocupados.add(id); desenhar();
    try {
      const r = await api('/api/fontes/equipe', { id, equipe });
      if (r.unconfirmed?.length) avisos.set(id, { texto: tx`Os acessos foram apagados aqui, mas o ${nome} não confirmou o corte de ${juntar(r.unconfirmed)}. Confira lá se o acesso saiu.` });
    } catch (e) { avisos.set(id, { erro: true, texto: e.message || tx('Não foi possível concluir.') }); }
    await atualizar().catch(() => {});
    ocupados.delete(id); desenhar(); comFoco(id);
  }

  async function trocar(f) {
    const { id } = f.sistema;
    if (!f.sistema.equipe) return mudar(f, true);
    // Who has signed in may have changed since the page opened: the question is about who is in now.
    ocupados.add(id); desenhar();
    await atualizar().catch(() => {});
    ocupados.delete(id); desenhar(); comFoco(id);
    const agora = dados.todas.find((x) => x.sistema?.id === id);
    if (agora?.sistema.equipe) perguntar(agora);
  }

  function perguntar(f) {
    const { entraram } = f.sistema, n = entraram.length;
    const h = el('h2', null, tx`Parar de usar o ${f.nome} com a equipe?`), x = botao('ligar-fechar'); h.id = 't-parar'; x.innerHTML = FECHAR; x.setAttribute('aria-label', tx('Fechar'));
    const quem = n ? el('p', null, el('strong', null, n === 1 ? tx('1 pessoa perde o acesso:') : tx`${n} pessoas perdem o acesso:`), ` ${juntar(entraram)}.`) : el('p', null, tx('Ninguém entrou ainda, então ninguém perde acesso.'));
    const nao = botao('acao fantasma', tx('Cancelar')), sim = botao('acao sis-tirar', n ? tx('Tirar o acesso da equipe') : tx('Tirar da equipe'));
    parar.setAttribute('aria-labelledby', h.id);
    parar.replaceChildren(el('div', 'ligar-dialogo-topo', h, x), quem, el('p', null, tx`O Revy apaga os acessos aqui e pede ao ${f.nome} para cortar também. Você continua usando com a sua conta.`), el('div', 'sis-pe', nao, sim));
    for (const b of [x, nao]) b.addEventListener('click', () => parar.close());
    sim.addEventListener('click', () => { parar.close(); mudar(f, false); });
    parar.showModal(); nao.focus();
  }

  const osso = () => { const c = (w, h = 12, r = 6) => { const s = el('span', 'osso'); Object.assign(s.style, { width: `${w}px`, height: `${h}px`, borderRadius: `${r}px`, maxWidth: '100%' }); return s; }; return el('div', 'sis-linha', el('div', 'sis-nome', c(36, 36, 10), c(150)), c(120), c(100), el('div', 'sis-chave', c(44, 26, 13))); };
  const espera = el('div', 'sis-espera', osso(), osso()); espera.setAttribute('aria-hidden', 'true');
  corpo.append(espera);
  return { elemento: raiz, mostrar(novos) { dados = novos; desenhar(); } };
}

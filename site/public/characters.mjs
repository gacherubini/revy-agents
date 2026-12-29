// Mirrors PERSONAGENS of ops/agent/agents.mjs (server module, not importable in the browser).
export const PERSONAGENS = ['revy', 'carreira', 'trabalho', 'financas', 'prospeccao', 'ideias', 'atendimento', 'agenda', 'vendas', 'divulgacao', 'saude', 'professor', 'advogado', 'medico', 'chef', 'viagem', 'designer', 'dados', 'economias', 'releases', 'languages', 'games', 'home', 'books'];

// Revy card text when the registry has none (server and Team screen use this).
export const FAZ_REVY = 'Seu agente do dia a dia: lembretes, anotações e qualquer pedido.';

export const escapar = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// The big drawing of a screen, in the same <img> from one character to another. The browser keeps painting the old one until the
// new one arrives, when color and marking are already the new one's: so the <img> vanishes at once and only returns with the asked drawing.
// Asking another midway swaps listeners, so the last counts. If it fails, asks again and, the second time, the small face stays.
export function mostrarPersonagem(img, id) {
  if (img.dataset.personagem === id) return;
  img.dataset.personagem = id;
  const inteiro = `/characters/${encodeURIComponent(id)}.png`, tentativas = [inteiro, inteiro.replace('.png', '-face.png')];
  img.onload = () => {
    img.style.visibility = '';
    // The jump asked by the screen ran with the drawing hidden: restarts now that it can be seen.
    if (img.classList.contains('pula')) { img.classList.remove('pula'); void img.offsetWidth; img.classList.add('pula'); }
  };
  img.onerror = () => { const outra = tentativas.shift(); if (outra) img.src = outra; };
  img.style.visibility = 'hidden';
  img.src = inteiro;
}

// Agent avatar: below 80px uses the cropped face; from 80px, the whole character.
export function avatarHtml({ nome, personagem }, tamanho, classe = '') {
  const id = PERSONAGENS.includes(personagem) ? personagem : 'revy';
  const arquivo = tamanho < 80 ? `${id}-face.png` : `${id}.png`;
  const acessivel = classe.includes('deco') ? ' aria-hidden="true"' : ` role="img" aria-label="${escapar(nome)}"`;
  return `<span class="ag-av ${classe}" data-t="${tamanho}"${acessivel}><img src="/characters/${arquivo}" alt="" width="${tamanho}" height="${tamanho}"></span>`;
}

// The dashboard CSP blocks style="...": the size goes in data-t and this function applies it through CSSOM after innerHTML.
export function ajustarAvatares(raiz = document) {
  for (const e of raiz.querySelectorAll('.ag-av[data-t]')) e.style.setProperty('--t', `${e.dataset.t}px`);
}

// The light of each character: the color of its threads, the same as the website's --luz (landing/public/css/site.css).
export const LIGHTS = { revy: '#fff5e8', financas: '#4be38c', agenda: '#2fdcd8', trabalho: '#ff8426', prospeccao: '#b277ff', atendimento: '#5790ff', carreira: '#7d9bff', divulgacao: '#e07bff', vendas: '#7ddc6a', ideias: '#ffe9c4',
  saude: '#b6e04a', professor: '#ff7d72', advogado: '#e56b8c', medico: '#6fd0f5', chef: '#e8bd78', viagem: '#3fd9c2', designer: '#ff6fae', dados: '#ffc247', economias: '#8c9bff',
  releases: '#aeb6c4', languages: '#7cecb4', games: '#ff5c8a', home: '#d08a54', books: '#cfa8ff' };

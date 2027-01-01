// The Audio tab of Settings (owner only): turning recordings and voice messages into text on the computer where Revy Agents runs.
// Everything comes from /api/transcription (site/server/local-transcription.mjs). Turning on downloads the model, so the tab follows it.
import { tx } from './language.mjs';
import { tamanho } from './numbers.mjs';
import { anelHtml } from './waiting.mjs';
import { mostrarAviso } from './toast.mjs';
import { botao, cartao, esc, ler, linha, pedir, pintarCores, selo } from '/settings-parts.mjs';

const READ_AGAIN_MS = 1000;

export async function mountAudio(place) {
  let data = await ler('/api/transcription'), clock = null, sending = false;

  function state() {
    const { on, job, failure, groq, bytes } = data;
    const line = (tone, text) => `<p class="aj-estado ${tone}">${tone === 'busy' ? anelHtml(18) : '<i></i>'}<span>${text}</span></p>`;
    if (job?.step === 'trying') return line('busy', tx('Testando neste computador'));
    if (job) {
      const percent = Math.floor(job.done / bytes * 100);
      return `<div class="au-baixando"><span class="aj-barra" role="progressbar" aria-label="${tx('Baixando o modelo')}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><b data-p="${percent}"></b></span><span>${tx`Baixando: ${percent}% de ${tamanho(bytes)}`}</span></div>`;
    }
    if (on) return line('ok', tx('Ligada. Os áudios viram texto aqui.'));
    return (failure ? line('problema', esc(failure)) : '')
      + line(groq ? '' : 'atencao', groq ? tx('Hoje o áudio vai para a Groq, com a sua chave.') : tx('Hoje os agentes não entendem áudio.'));
  }
  function paint(focused = place.contains(document.activeElement)) {
    const { on, job, bytes } = data;
    const action = job ? botao('off', tx('Cancelar')) : on ? botao('off', tx('Desligar e apagar')) : botao('on', tx`Baixar e ligar (${tamanho(bytes)})`, 'cheio');
    place.innerHTML = cartao(linha(selo('som', 'ciano'), tx('Transcrever sem mandar o áudio para fora'),
      tx('Vale para o microfone do chat e para os áudios do Telegram e do WhatsApp. O áudio fica no computador onde o Revy Agents roda.'), action, { classe: 'larga' })
      + `<div class="au-estado" role="status">${state()}</div>`
      + `<ul class="au-notas"><li>${tx('Entende português, inglês e mais 12 idiomas, sem escolher antes.')}</li><li>${tx('Precisa de 1 GB de memória livre enquanto transcreve. Parado, não gasta nada.')}</li><li>${tx('Um áudio por vez, de até 10 minutos.')}</li></ul>`);
    pintarCores(place);
    place.querySelector('[data-a]').disabled = sending;
    if (focused) place.querySelector('[data-a]').focus();
  }
  function follow() {
    clearTimeout(clock);
    if (data.job && place.isConnected) clock = setTimeout(async () => {
      try { data = await ler('/api/transcription'); } catch { /* the next read tries again */ }
      if (place.isConnected) { paint(); follow(); }
    }, READ_AGAIN_MS);
  }
  place.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-a]'); if (!b || sending) return;
    sending = true; b.disabled = true; clearTimeout(clock);
    try { data = await pedir(`/api/transcription/${b.dataset.a}`); } catch (x) { mostrarAviso(x.message, { ms: 8000 }); }
    // Disabled, the button lost the keyboard: it comes back, unless the person went elsewhere.
    sending = false; paint(document.activeElement === document.body); follow();
  });
  paint();
  // The caller puts the tab on the page before asking for it: from here it follows a download started before.
  follow();
}

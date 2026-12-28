// The video player, over the screen: the task popup and the chat open it.
//
//   abrirVideo({ nome, bytes, ver, baixar, volta })
//     ver, baixar  the two ready addresses: the one that plays and the one that downloads
//     volta()      returns the button to focus on close (the list may have been redrawn with the player open)
//
// One per page, attached to <body>, outside what the task and the chat redraw. The controls are the browser's.
import { tx } from './language.mjs';
import { tamanho } from './numbers.mjs';
import { carregarCss, el, icone } from './task-actions.mjs';

let dialogo = null, aberto = null; // aberto: { video, volta }

function montar() {
  dialogo = el('dialog', { class: 'vp' });
  // Only a click starting and ending outside closes: dragging the video's bar and letting go outside does not.
  const fora = (e) => e.target === dialogo || e.target.classList.contains('vp-area');
  let comecouFora = false;
  dialogo.addEventListener('pointerdown', (e) => { comecouFora = fora(e); });
  dialogo.addEventListener('click', (e) => { if (comecouFora && fora(e)) dialogo.close(); });
  // `close` arrives a moment later; by then another video may already be open.
  dialogo.addEventListener('close', () => { if (!dialogo.open) soltar(); });
  document.body.append(dialogo);
}

// Without the address, the browser stops the video and drops the download.
function soltar() {
  if (!aberto) return;
  const { video, volta } = aberto; aberto = null;
  video.pause(); video.removeAttribute('src'); video.load();
  dialogo.replaceChildren();
  volta?.()?.focus({ preventScroll: true });
}

export async function abrirVideo({ nome, bytes, ver, baixar, volta }) {
  await Promise.race([carregarCss('/video-player.css'), new Promise((ok) => setTimeout(ok, 1500))]);
  if (!dialogo) montar();
  if (dialogo.open) return;
  soltar();
  const video = el('video', { controls: true, playsinline: true, preload: 'metadata', tabindex: '0', 'aria-label': tx`Vídeo ${nome}` });
  const baixa = el('a', { class: 'vp-baixar', href: baixar, download: nome, 'aria-label': tx`Baixar ${nome}` }, icone('baixa'), tx('Baixar'));
  const falhou = () => {
    if (aberto?.video !== video || !video.isConnected) return;
    const comFoco = video === document.activeElement;
    video.pause(); dialogo.classList.add('erro');
    video.replaceWith(el('p', { class: 'vp-aviso', role: 'alert' }, tx('Não deu para tocar este vídeo aqui. Baixe para assistir.')));
    if (comFoco) baixa.focus();
  };
  video.addEventListener('error', falhou);
  // The frame takes the video's shape, so a vertical one fills the phone.
  video.addEventListener('loadedmetadata', () => { if (video.videoWidth) video.style.setProperty('--forma', video.videoWidth / video.videoHeight); });
  // Sound without image: the browser plays only the audio of a format it does not know, over a black screen.
  video.addEventListener('loadeddata', () => { if (!video.videoWidth) falhou(); });
  dialogo.classList.remove('erro'); dialogo.setAttribute('aria-label', nome);
  dialogo.replaceChildren(el('header', {}, el('p', {}, el('b', { title: nome }, nome), el('span', {}, tamanho(bytes))), baixa,
    el('button', { class: 'vp-x', 'aria-label': tx('Fechar'), title: tx('Fechar'), on: { click: () => dialogo.close() } }, icone('fecha'))), el('div', { class: 'vp-area' }, video));
  aberto = { video, volta };
  dialogo.showModal(); video.focus();
  video.src = ver;
}

// The "preparing" screen: the bar and steps (meter.js, calculation in progress.js) and the error. The app sends notices through
// window.revy.aoProgresso: { passo, texto, fracao?, teto? }, { passo: "pronto" } or { erro, voltar }.
const $ = (id) => document.getElementById(id);
let erroMostrado = false, acabou = false;

function mostrarErro(foto) {
  erroMostrado = true;
  $("tela").dataset.estado = "erro";
  $("titulo").textContent = RevyTextos.traduzir("Algo parou no caminho");
  $("sub").textContent = RevyTextos.traduzir("Nada se perdeu. Dá para tentar de novo.");
  $("erro").textContent = RevyTextos.traduzir(foto.erro);
  $("form").hidden = false;
  $("voltar").hidden = !foto.voltar;
}

const medidor = RevyMedidor($("tela"), {
  onPaint(foto) {
    if (foto.erro && !erroMostrado) mostrarErro(foto);
    if (foto.fim && !acabou) {
      acabou = true;
      $("tela").dataset.estado = "pronto";
      $("titulo").textContent = RevyTextos.traduzir("Pronto");
      $("sub").textContent = RevyTextos.traduzir("Abrindo o painel.");
      $("anuncio").textContent = RevyTextos.traduzir("Pronto. Abrindo o painel.");
    }
  },
});

window.revy.aoProgresso((p) => medidor.receive(p));
$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!$("voltar").hidden) window.revy.escolherModo("local");
  else window.revy.tentarDeNovo();
});
$("voltar").addEventListener("click", () => window.revy.escolherModo("local"));

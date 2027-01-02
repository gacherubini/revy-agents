for (const botao of document.querySelectorAll("[data-modo]")) {
  botao.addEventListener("click", () => window.revy.escolherModo(botao.dataset.modo));
}
document.getElementById("restore").addEventListener("click", () => window.revy.restore.start());

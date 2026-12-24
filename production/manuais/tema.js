// Mesmo tema do aplicativo (chave `cmcrm.theme`); sem escolha salva, o do aparelho.
(function () {
  var salvo = null;
  try {
    salvo = window.localStorage.getItem("cmcrm.theme");
  } catch (e) {
    salvo = null;
  }
  if (salvo === "light" || salvo === "dark") document.documentElement.dataset.theme = salvo;
})();

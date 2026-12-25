// Busca, índice no celular, ampliar imagem e impressão. Arquivo próprio: a política de segurança
// de conteúdo do produto (`script-src 'self'`) bloqueia script dentro da página.
(function () {
  var INDICE = window.MANUAL_BUSCA || [];
  var campo = document.getElementById("busca");
  var caixa = document.getElementById("resultados");

  function normal(s) {
    return s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  }

  function fechar() {
    caixa.hidden = true;
  }

  campo.addEventListener("input", function () {
    var q = normal(campo.value.trim());
    caixa.textContent = "";
    if (!q) return fechar();
    var achados = INDICE.filter(function (s) {
      return normal(s.titulo + " " + s.texto).indexOf(q) !== -1;
    }).slice(0, 12);
    achados.forEach(function (s) {
      var a = document.createElement("a");
      a.href = "#" + s.id;
      var titulo = document.createElement("strong");
      titulo.textContent = s.titulo;
      a.appendChild(titulo);
      var onde = normal(s.texto).indexOf(q);
      var trecho = document.createElement("span");
      trecho.textContent = s.texto.slice(Math.max(0, onde - 40), Math.max(0, onde - 40) + 140);
      a.appendChild(trecho);
      a.addEventListener("click", function () {
        campo.value = "";
        fechar();
      });
      caixa.appendChild(a);
    });
    if (!achados.length) caixa.textContent = "Nada encontrado.";
    caixa.hidden = false;
  });

  document.addEventListener("click", function (e) {
    if (!e.target.closest(".busca")) fechar();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") fechar();
  });
  document.getElementById("imprimir").addEventListener("click", function () {
    window.print();
  });

  // No celular o índice começa fechado e fecha ao escolher um item.
  var indice = document.querySelector("details.indice");
  var estreito = window.matchMedia("(max-width: 860px)");
  if (estreito.matches) indice.open = false;
  // Quem chega por link ou pela busca vê aberto o capítulo da seção.
  function abrirCapitulo() {
    if (!window.location.hash) return;
    var link = indice.querySelector('a[href="' + window.location.hash.replace(/"/g, "") + '"]');
    if (link) link.parentElement.open = true;
  }
  window.addEventListener("hashchange", abrirCapitulo);
  abrirCapitulo();

  indice.addEventListener("click", function (e) {
    if (estreito.matches && e.target.closest("a")) indice.open = false;
  });
})();

(function () {
  var sobreposicao = null;
  var origem = null;

  function fechar() {
    if (!sobreposicao) return;
    sobreposicao.remove();
    sobreposicao = null;
    origem.focus();
  }

  function abrir(img) {
    origem = img;
    sobreposicao = document.createElement("div");
    sobreposicao.className = "ampliada";
    sobreposicao.setAttribute("role", "dialog");
    sobreposicao.setAttribute("aria-modal", "true");
    sobreposicao.setAttribute("aria-label", img.alt);
    var grande = document.createElement("img");
    grande.src = img.src;
    grande.alt = img.alt;
    var botao = document.createElement("button");
    botao.type = "button";
    botao.setAttribute("aria-label", "Fechar");
    botao.textContent = "×";
    sobreposicao.append(grande, botao);
    sobreposicao.addEventListener("click", fechar);
    document.body.appendChild(sobreposicao);
    botao.focus();
  }

  document.addEventListener("click", function (e) {
    var img = e.target.closest("img.ampliavel");
    if (img) abrir(img);
  });
  document.addEventListener("keydown", function (e) {
    if (sobreposicao) {
      if (e.key === "Escape") fechar();
      if (e.key === "Tab") e.preventDefault();
    } else if ((e.key === "Enter" || e.key === " ") && e.target.matches("img.ampliavel")) {
      e.preventDefault();
      abrir(e.target);
    }
  });
})();

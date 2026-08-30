/*
 * Fundo da tela de login compartilhada pelos três produtos (Fase 13).
 *
 * Substitui o `cmcrm-particles.js` da Fase 11.4: em vez do campo de partículas desenhado em
 * canvas, o fundo passa a ser o MESMO vídeo da montanha que abre www.cloudmountain.com.br
 * (`/media/hero-loop.mp4`, 1,46 MB) — decisão do dono em 30/08/2026, "aplique em todos", o que
 * inclui o CMCRM e portanto aposenta as partículas.
 *
 * Por que o arquivo é servido pelo próprio tema, e não buscado do site: uma tela de login que
 * baixa recurso de um servidor externo passa a depender de internet para desenhar, e conta a
 * esse servidor quem está entrando e quando. O vídeo mora em `resources/img/` e sai do mesmo
 * host que já serve o formulário.
 *
 * Por que JS e não um `template.ftl` próprio: este tema herda `keycloak.v2` e NÃO carrega
 * template algum — é assim que ele sobrevive a upgrades do Keycloak sem precisar reconciliar o
 * FreeMarker do produto a cada versão. As partículas já usavam esta mesma porta de entrada.
 */
(function () {
  "use strict";

  /*
   * Cada produto tem logo e paleta próprios, e a mesma tela autentica os três. O Keycloak diz
   * qual produto pediu o login pelo `client_id` da própria URL de autorização — é a única pista
   * confiável disponível a um tema estático.
   *
   * Telas que NÃO nascem de uma authorization request (erro, sessão expirada) chegam sem esse
   * parâmetro. Aí o fallback é a marca da casa, que é justamente o que faz sentido mostrar
   * quando não se sabe de onde a pessoa veio — nunca a marca de um produto errado.
   */
  function produtoAtual() {
    try {
      var id = new URLSearchParams(window.location.search).get("client_id") || "";
      var m = /^(cmcrm|presales|cmsaas)-web$/.exec(id);
      return m ? m[1] : "cloudmountain";
    } catch (e) {
      return "cloudmountain";
    }
  }

  /*
   * A ABA DO NAVEGADOR também é a tela de entrada.
   *
   * O `<title>` que o Keycloak escreve vem do realm — e o realm é UM só para os três produtos,
   * então as três abas diziam "CloudMountain". O favicon era pior: o template aponta para
   * `img/favicon.ico`, que este tema não tem, e quem respondia era o ícone padrão herdado do
   * Keycloak. Ou seja, a aba não dizia em qual produto a pessoa está entrando, e o ícone não
   * era de ninguém.
   *
   * Os títulos são os MESMOS que cada aplicação usa no próprio `index.html` — a aba do login
   * tem de parecer a aba do produto, não uma variação dela. Sem `client_id` (erro, sessão
   * expirada) fica a marca da casa, que é a resposta certa quando não se sabe de onde a pessoa
   * veio — a mesma regra que já vale para a logo e para a paleta.
   */
  var IDENTIDADE = {
    cmcrm: { titulo: "CMCRM", icone: "favicon-cmcrm.png" },
    presales: { titulo: "Pre-Sales Compliance Platform", icone: "favicon-presales.png" },
    cmsaas: { titulo: "CMSaaS Manager", icone: "favicon-cmsaas.png" },
    cloudmountain: { titulo: "CloudMountain", icone: "favicon-cloudmountain.png" },
  };

  function aplicarIdentidadeDaAba(produto) {
    var id = IDENTIDADE[produto] || IDENTIDADE.cloudmountain;
    try {
      document.title = id.titulo;
    } catch (e) {
      /* título é acessório: se falhar, a tela continua funcionando */
    }
    try {
      /*
       * Remove TODOS os `rel~=icon` antes de inserir o próprio: o template do keycloak.v2 já
       * escreveu o dele, e navegador que encontra dois costuma ficar com o primeiro. Trocar o
       * `href` do existente resolveria o caso de um; apagar e reinserir resolve o de qualquer
       * quantidade, inclusive a que uma versão futura do Keycloak resolver escrever.
       */
      var antigos = document.querySelectorAll('link[rel~="icon"], link[rel="shortcut icon"]');
      for (var i = 0; i < antigos.length; i++) antigos[i].parentNode.removeChild(antigos[i]);
      var link = document.createElement("link");
      link.rel = "icon";
      link.type = "image/png";
      link.href = assetUrl(id.icone);
      document.head.appendChild(link);
    } catch (e) {
      /* idem: sem ícone a pessoa entra do mesmo jeito */
    }
  }

  function init() {
    var produto = produtoAtual();
    document.documentElement.setAttribute("data-produto", produto);
    aplicarIdentidadeDaAba(produto);

    /*
     * `prefers-reduced-motion` não é preferência estética: quem liga isso costuma ter motivo
     * vestibular ou de atenção. Nesse caso a pessoa recebe o quadro parado (o poster) e o vídeo
     * nunca chega a ser baixado — `preload="none"` evita gastar 1,46 MB de rede para exibir uma
     * imagem que o poster já entrega em 123 KB.
     */
    var reduzirMovimento = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    var video = document.createElement("video");
    video.id = "cloudmountain-fundo";
    /*
     * `aria-hidden` porque é decoração: um leitor de tela anunciando "vídeo" antes do campo de
     * usuário só atrapalha quem precisa entrar. `muted` + ausência de faixa de áudio no arquivo
     * é o que faz os navegadores permitirem o autoplay sem interação — conferido no arquivo:
     * ele não tem trilha de áudio nenhuma. `playsinline` impede o iOS de abrir em tela cheia.
     */
    video.setAttribute("aria-hidden", "true");
    video.muted = true;
    video.defaultMuted = true;
    video.loop = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.setAttribute("poster", assetUrl("hero-poster.webp"));
    video.preload = reduzirMovimento ? "none" : "metadata";

    if (!reduzirMovimento) {
      video.autoplay = true;
      var source = document.createElement("source");
      source.src = assetUrl("hero-loop.mp4");
      source.type = "video/mp4";
      video.appendChild(source);
    }

    document.body.prepend(video);

    /*
     * O véu vem DEPOIS do vídeo e antes do formulário. Sem ele o cartão de login flutua sobre
     * uma imagem em movimento e o texto perde contraste conforme o quadro muda — o site já
     * resolve isso do mesmo jeito (`hero__veil`), e a receita é portada em vez de reinventada.
     */
    var veu = document.createElement("div");
    veu.id = "cloudmountain-veu";
    veu.setAttribute("aria-hidden", "true");
    document.body.insertBefore(veu, video.nextSibling);

    if (!reduzirMovimento) {
      /*
       * `autoplay` sozinho não é garantia: uma aba aberta em segundo plano, ou uma política mais
       * dura do navegador, deixa o vídeo parado. O `play()` explícito cobre esse caso, e a
       * promessa rejeitada é engolida de propósito — quando ela falha, o poster continua na
       * tela e a pessoa entra do mesmo jeito. Um erro no console de uma tela de login não
       * ajuda ninguém.
       */
      var p = video.play();
      if (p && typeof p.catch === "function") p.catch(function () {});
    }
  }

  /*
   * O tema é servido sob um caminho versionado (`/resources/<hash>/login/<tema>/`), então o
   * endereço dos arquivos não pode ser escrito à mão. Este script é carregado de dentro desse
   * mesmo caminho, e a própria tag <script> que o carregou sabe qual é — é dela que sai a base.
   */
  function assetUrl(nome) {
    var atual = document.currentScript;
    if (!atual) {
      var todos = document.getElementsByTagName("script");
      for (var i = todos.length - 1; i >= 0; i--) {
        if (todos[i].src && todos[i].src.indexOf("cloudmountain-fundo.js") !== -1) {
          atual = todos[i];
          break;
        }
      }
    }
    if (!atual || !atual.src) return "img/" + nome;
    return atual.src.replace(/\/js\/cloudmountain-fundo\.js.*$/, "/img/" + nome);
  }

  /*
   * O script é carregado no <head> pelo template do keycloak.v2, então `document.body` ainda não
   * existe quando ele roda. Guardar a base do asset AGORA (enquanto `document.currentScript`
   * ainda aponta para esta tag) e só então esperar o DOM é o que mantém `assetUrl` funcionando:
   * dentro de um listener, `currentScript` já é null.
   */
  var base = assetUrl("");
  assetUrl = function (nome) {
    return base + nome;
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();

/*
 * "Powered by CloudMountain" e "Licensed to <cliente>" no rodapé da tela de entrada (Fase 14).
 *
 * Até a Fase 13 essa marca morava no rodapé do formulário de login do PreSales
 * (`src/components/Login.tsx`). A F13 apagou aquele formulário: os três produtos passaram a
 * entrar por esta tela, que roda no processo do KEYCLOAK. E é isso que decide todo o desenho
 * daqui para baixo — esta página não tem sessão, não tem cookie de produto nenhum e não alcança
 * banco nem cache de ninguém. Ela não pode PERGUNTAR ao produto quem é o cliente; só pode
 * perguntar a alguém que responda sem autenticação.
 *
 * Por isso existe `GET /api/public/installations/:id/brand` no CMSaaS, criada nesta mesma fase.
 * Ela devolve quatro campos e nada mais — nome, logo, saúde do heartbeat e o id. Vigência de
 * contrato, cidade, plano e modo de bloqueio continuam exigindo sessão, como sempre exigiram.
 *
 * Por que JS e não um `template.ftl` próprio: este tema herda `keycloak.v2` e NÃO carrega
 * template algum, o que é o que o deixa sobreviver a um upgrade do Keycloak sem reconciliar
 * FreeMarker. O fundo em vídeo já usa esta mesma porta de entrada, pela mesma razão.
 */
(function () {
  "use strict";

  /* ------------------------------------------------------------------------------------
   * CONFIGURAÇÃO DE IMPLANTAÇÃO — não é lógica, é o mapa deste sítio.
   *
   * Uma instalação é um par (produto, cliente), e este Keycloak atende os três produtos de UM
   * sítio. O `client_id` da URL de autorização diz qual produto pediu o login — é a mesma e
   * única pista que `cloudmountain-fundo.js` usa para escolher a paleta, e não há outra
   * disponível a um tema estático. Daí para o id da instalação é este mapa que responde.
   *
   * Um `client_id` fora do mapa não desenha "Licensed to" — o que é a resposta certa: preferir
   * não afirmar a afirmar o cliente errado.
   * ---------------------------------------------------------------------------------- */
  /*
   * O endereco do CMSaaS acompanha a ROTA por onde a pessoa chegou, em vez de ser um IP fixo.
   *
   * Achado real de 31/08/2026: com o IP escrito a mao, quem entrava pelo nome do Tailscale via
   * o "Licensed to" SUMIR dos tres produtos. O certificado do Tailscale (Let's Encrypt) cobre o
   * nome, nao o endereco IP, entao a chamada abaixo morria em ERR_CERT_AUTHORITY_INVALID -- e
   * como o `.catch` desta funcao engole a falha de proposito (o rodape nao pode derrubar a tela
   * de login), o bloco simplesmente nao era desenhado, sem erro nenhum a vista.
   *
   * A regra e a mesma que `apps/web/src/api/base-url.ts` e `auth/oidc.ts` ja usam do lado do
   * produto: a rota decide o host. Aqui nao da para trocar so o hostname, porque o CMSaaS mora
   * em OUTRA maquina -- entao o mapa e explicito.
   */
  var CMSAAS = (function () {
    var h = window.location.hostname;
    if (/\.ts\.net$/.test(h)) return "https://saasmanager-01.tail7af88b.ts.net";
    if (/^100\./.test(h)) return "https://100.123.127.33";
    return "https://192.168.3.182";
  })();

  var INSTALACAO_POR_CLIENTE = {
    "cmcrm-web": "inst_bed57121b7635e0c",
    "presales-web": "inst_presales_dev",
    "cmsaas-web": "inst_fe697d4101cd9993",
  };

  function instalacaoAtual() {
    try {
      var id = new URLSearchParams(window.location.search).get("client_id") || "";
      return INSTALACAO_POR_CLIENTE[id] || null;
    } catch (e) {
      return null;
    }
  }

  /*
   * O tema é servido sob um caminho versionado (`/resources/<hash>/login/<tema>/`), então o
   * endereço dos arquivos não pode ser escrito à mão. A própria tag <script> que carregou este
   * arquivo sabe qual é — e precisa ser lida AGORA, no corpo do script: dentro de um listener,
   * `document.currentScript` já é null. Mesma receita de `cloudmountain-fundo.js`.
   */
  var BASE_DOS_ATIVOS = (function () {
    var atual = document.currentScript;
    if (!atual) {
      var todos = document.getElementsByTagName("script");
      for (var i = todos.length - 1; i >= 0; i--) {
        if (todos[i].src && todos[i].src.indexOf("cloudmountain-licenca.js") !== -1) {
          atual = todos[i];
          break;
        }
      }
    }
    if (!atual || !atual.src) return "img/";
    return atual.src.replace(/\/js\/cloudmountain-licenca\.js.*$/, "/img/");
  })();

  function marca(rotulo, src, alternativo, modificador) {
    var bloco = document.createElement("div");
    bloco.className = "cloudmountain-marca" + (modificador ? " " + modificador : "");

    var texto = document.createElement("span");
    texto.className = "cloudmountain-marca__rotulo";
    texto.textContent = rotulo;
    bloco.appendChild(texto);

    /*
     * Uma imagem so, e nao um par claro/escuro como o `#kc-header-wrapper` do topo usa: o rodape
     * desenha sobre um scrim proprio, que e escuro nos DOIS temas porque o video por tras dele
     * tambem e. Nao existem duas situacoes a atender, entao nao existe troca a fazer — e a marca
     * da casa entra na versao de fundo escuro, a de assinatura branca.
     */
    var img = document.createElement("img");
    img.className = "cloudmountain-marca__img";
    img.src = src;
    img.alt = alternativo;
    bloco.appendChild(img);

    return bloco;
  }

  function init() {
    var rodape = document.createElement("div");
    rodape.id = "cloudmountain-rodape";

    /*
     * O "Powered by" é fato estático — não depende de rede, e por isso é desenhado já. Se a
     * consulta ao CMSaaS falhar ou demorar, a tela fica com metade do rodapé, que é exatamente
     * o que ela era antes desta fase.
     */
    rodape.appendChild(
      marca("Powered by", BASE_DOS_ATIVOS + "logo-cloudmountain.png", "CloudMountain"),
    );
    document.body.appendChild(rodape);

    var instalacao = instalacaoAtual();
    if (!instalacao) return;

    /*
     * `AbortController` com 4 segundos: a logo é decoração, e uma tela de LOGIN que espera uma
     * rede lenta é uma tela que não deixa ninguém entrar. Sem sinal em 4s, desiste em silêncio.
     *
     * `credentials: "omit"` de propósito: não há o que enviar, e mandar cookie para outra origem
     * numa chamada anônima só criaria superfície. `cache: "default"` deixa o `max-age=300` que a
     * rota manda fazer o trabalho dele em vez de bater no servidor a cada carregamento.
     */
    var controle = new AbortController();
    var desistir = setTimeout(function () {
      controle.abort();
    }, 4000);

    fetch(CMSAAS + "/api/public/installations/" + encodeURIComponent(instalacao) + "/brand", {
      credentials: "omit",
      signal: controle.signal,
    })
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .then(function (dados) {
        clearTimeout(desistir);
        if (!dados) return;

        /*
         * Instalação que nunca deu heartbeat não desenha nada — sem moldura, sem "carregando",
         * sem silhueta cinza. Um lugar vazio é honesto; um espaço reservado afirma que existe
         * uma logo a caminho, e pode não existir. A rota já devolve nulo nesse caso; a checagem
         * aqui é a segunda tranca, para o dia em que a rota mudar de ideia.
         */
        if (dados.heartbeat_health === "never") return;
        if (!dados.customer_logo_base64 || !dados.customer_name) return;

        /*
         * A resposta vem de um servidor da casa, mas é o único conteúdo desta tela que nasce
         * fora dela — e uma tela de login é o pior lugar do sistema para confiar em string
         * alheia. `data:image/` recusado deixa a área vazia em vez de virar `javascript:` num
         * `src`, e o nome entra por `textContent`/`alt`, nunca por `innerHTML`.
         */
        if (
          !/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(
            dados.customer_logo_base64,
          )
        )
          return;

        var separador = document.createElement("span");
        separador.className = "cloudmountain-rodape__separador";
        separador.setAttribute("aria-hidden", "true");
        rodape.appendChild(separador);

        /*
         * `--licenca` porque as duas metades do rodape NAO sao a mesma coisa desenhada duas
         * vezes. A marca da casa e um ativo do tema, desenhado para este fundo. A do cliente e
         * um upload que ninguem daqui controla: chega em qualquer proporcao e, quase sempre, com
         * fundo branco chapado. Sem moldura ela vira um retangulo branco colado sobre o video —
         * o modificador da a ela um chip proprio, que faz qualquer upload parecer intencional.
         */
        rodape.appendChild(
          marca(
            "Licensed to",
            dados.customer_logo_base64,
            String(dados.customer_name),
            "cloudmountain-marca--licenca",
          ),
        );
      })
      .catch(function () {
        /*
         * Engolido de propósito, como o `play()` do vídeo de fundo: rede fora, CMSaaS parado,
         * certificado que este navegador não conhece — nenhum desses é motivo para alguém não
         * conseguir entrar no produto, nem para um erro vermelho no console de uma tela de
         * login. Some a metade direita do rodapé, e só.
         */
        clearTimeout(desistir);
      });
  }

  /*
   * O script é carregado no <head> pelo template do keycloak.v2, então `document.body` ainda não
   * existe quando ele roda.
   */
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();

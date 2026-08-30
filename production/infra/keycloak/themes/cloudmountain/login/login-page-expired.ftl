<#import "template.ftl" as layout>
<#--
  Tela de sessão expirada do CMCRM (doc 19, Fase 2).

  Como a de erro, o `keycloak.v2` não a traz e o `base` respondia — sem título (escondido pelo
  mesmo CSS) e com as duas ações escritas como "Clique aqui", duas vezes na mesma frase, o que
  obriga a ler o texto inteiro para descobrir qual dos dois "aqui" é o que se quer. Viraram
  dois botões nomeados pelo que fazem, o de começar do zero em primeiro plano porque é a saída
  que sempre funciona.

  Sobre quando esta tela aparece: sondando os caminhos reais deste realm (doc 19 §5.2), o
  Keycloak 26.4 quase sempre prefere REINICIAR o fluxo — mostrando o formulário de login com o
  aviso `loginTimeout` — a servir esta página. Ela continua temada mesmo assim: é barato, e o
  caminho que leva até ela (a sessão de autenticação expirar por tempo, com o cookie de
  reinício ainda válido) existe no produto e não deve ser o único que ninguém cuidou.
-->
<@layout.registrationLayout; section>
    <#if section = "header">
        ${msg("pageExpiredTitle")}
    <#elseif section = "form">
        <p id="instruction1" class="instruction">${msg("pageExpiredMsg1")}</p>
        <a id="loginRestartLink" class="${properties.kcButtonPrimaryClass!} ${properties.kcButtonBlockClass!}"
           href="${url.loginRestartFlowUrl}">${msg("cmcrmExpiredRestart")}</a>
        <p id="instruction2" class="instruction">${msg("pageExpiredMsg2")}</p>
        <a id="loginContinueLink" class="${properties.kcButtonSecondaryClass!} ${properties.kcButtonBlockClass!}"
           href="${url.loginAction}">${msg("cmcrmExpiredContinue")}</a>
    </#if>
</@layout.registrationLayout>

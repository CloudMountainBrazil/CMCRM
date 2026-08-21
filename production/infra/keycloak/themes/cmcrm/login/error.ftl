<#import "template.ftl" as layout>
<#--
  Tela de erro do CMCRM (doc 19, Fase 2).

  O tema `keycloak.v2` não traz `error.ftl` — quem respondia era o `base`, e o resultado tinha
  dois problemas que só apareceram olhando a tela renderizada:

  1. Ficava SEM TÍTULO. O `<h1 id="kc-page-title">` do template mora dentro de
     `.pf-v5-c-login__main-header`, que o CSS do tema esconde por completo desde a Fase 11.4
     Parte B do doc 12 — lá, para tirar o "Entrar na sua conta" que duplicava o formulário. A
     regra valia para todas as páginas, e levou junto o título de uma tela onde ele é a única
     coisa que explica o que houve. Agora o CSS é escopado por `data-page-id`.

  2. Ficava SEM SAÍDA. O link "Voltar" do `base` depende de `client.baseUrl`, que estava vazio
     no client `cmcrm-web` — a condição era falsa e nada era renderizado. Quem caísse aqui não
     tinha para onde ir a não ser digitar o endereço de novo. O `bootstrap-realm.ts` passou a
     preencher `rootUrl`/`baseUrl`, e a saída virou um botão de verdade, não um link solto.
-->
<@layout.registrationLayout displayMessage=false; section>
    <#if section = "header">
        ${kcSanitize(msg("errorTitle"))?no_esc}
    <#elseif section = "form">
        <div id="kc-error-message">
            <p class="instruction">${kcSanitize(message.summary)?no_esc}</p>
            <#if !skipLink??>
                <#if client?? && client.baseUrl?has_content>
                    <a id="backToApplication" class="${properties.kcButtonPrimaryClass!} ${properties.kcButtonBlockClass!}"
                       href="${client.baseUrl}">${kcSanitize(msg("backToApplication"))?no_esc}</a>
                </#if>
            </#if>
        </div>
    </#if>
</@layout.registrationLayout>

import { useEffect, useState, type ReactNode } from "react";
import logoLockup from "../assets/logo-lockup.png";
import logoLockupDark from "../assets/logo-lockup-dark.png";
import { getMarcaPublica, type MarcaPublicaDto } from "../api/platform-operations.js";

/**
 * A moldura das telas de ENTRADA deste app — `/login` e `/callback`.
 *
 * Nenhuma das duas coleta credencial: quem pergunta usuário e senha é o Keycloak, no tema
 * `cloudmountain` compartilhado pelos três produtos (Fase 13). Mas as duas APARECEM, e por tempo
 * suficiente para serem julgadas: `/login` enquanto o redirecionamento não acontece, e as duas
 * quando ele falha — Keycloak fora do ar, certificado que este navegador não conhece, rede caindo
 * no meio.
 *
 * Até a F14b elas eram um cartão branco sobre `bg-neutral-50`, sem nada em volta, enquanto a tela
 * para onde elas levam tem vídeo, véu e rodapé de marca. Quem batia numa falha via uma tela de
 * outro produto. O relato do dono foi exatamente esse: "a tela do CMCRM ainda está antiga, sem o
 * vídeo atrás" — e ele estava olhando para cá, não para o Keycloak.
 *
 * Componente compartilhado, e não a mesma marcação copiada nos dois arquivos, porque foi
 * justamente a cópia que deixou as duas divergirem da tela real sem ninguém perceber.
 */

/**
 * A marca do cliente desta instalação, se houver — e NUNCA um motivo para a tela não montar.
 *
 * Estado inicial `null` = a tela é exatamente a de sempre. O bloco só aparece depois que a
 * resposta chega com marca. Não há `carregando`, não há esqueleto e não há mensagem de erro: os
 * três estados que sobram de uma consulta que falha ("não sei ainda", "não deu", "não há") levam
 * à mesma tela, e inventar uma diferença visível entre eles só daria à tela de entrada uma forma
 * de ficar feia por causa de um heartbeat.
 *
 * `catch` que engole de propósito — inclusive rede fora, que é o cenário em que esta tela mais
 * aparece. `vivo` evita `setState` depois que o componente saiu (quem entra rápido troca de tela
 * antes de a resposta voltar).
 */
function useMarcaDaInstalacao(): MarcaPublicaDto | null {
  const [marca, setMarca] = useState<MarcaPublicaDto | null>(null);

  useEffect(() => {
    let vivo = true;
    getMarcaPublica()
      .then((resposta) => {
        if (vivo && resposta?.temMarca && resposta.nome) setMarca(resposta);
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, []);

  return marca;
}

export function TelaDeEntrada({ children }: { children: ReactNode }) {
  const marca = useMarcaDaInstalacao();

  return (
    <div
      className="relative flex min-h-screen items-center justify-center overflow-hidden bg-cover bg-center px-4"
      style={{ backgroundImage: "url(/hero-poster.webp)" }}
    >
      {/*
        `aria-hidden` porque é decoração: um leitor de tela anunciando "vídeo" antes da mensagem
        só atrapalha quem já está numa tela que não deu certo. `muted` mais um arquivo sem trilha
        de áudio é o que faz o navegador permitir o autoplay sem interação; `playsInline` impede o
        iOS de abrir em tela cheia. Mesmos atributos, pelos mesmos motivos, que o tema do Keycloak
        usa em `cloudmountain-fundo.js`.
      */}
      {/*
        O poster tambem entra como FUNDO do contentor, e nao so como atributo do <video>.
        Medido: quando o navegador nao consegue decodificar o arquivo, o elemento vai para
        MEDIA_ERR_SRC_NOT_SUPPORTED e para de desenhar o proprio poster — a tela fica BRANCA, sem
        erro visivel. Foi assim que esta tela apareceu vazia numa captura, com o arquivo integro
        (md5 conferido), servido com `video/mp4` e com Range (206) funcionando.
        Com o quadro no fundo, o pior caso vira a imagem parada em vez de nada, que e exatamente o
        que `prefers-reduced-motion` ja entrega de proposito.
      */}
      <video
        aria-hidden="true"
        autoPlay
        muted
        loop
        playsInline
        poster="/hero-poster.webp"
        /*
         * `src` DIRETO no <video>, e nao um <source> filho.
         *
         * Medido: com `<source>`, o React monta o <video> primeiro e anexa o filho depois — a
         * essa altura o navegador ja rodou o algoritmo de selecao de recurso e desistiu.
         * Resultado: `networkState === 3` (NETWORK_NO_SOURCE), `readyState === 0`, o arquivo
         * nunca chega a ser pedido na rede, e a tela fica branca sem nenhum erro. O poster
         * carrega (200) e mesmo assim nao pinta, porque o elemento esta em estado de "sem fonte".
         *
         * O tema do Keycloak nao tem esse problema porque monta o <video> por JS, com
         * appendChild — o filho ja esta la quando o elemento entra no documento.
         */
        src="/hero-loop.mp4"
        className="absolute inset-0 h-full w-full object-cover"
      />

      {/* O véu entra entre o vídeo e o cartão: sem ele o texto perde contraste conforme o quadro
          muda, e o cartão flutua sobre imagem em movimento. */}
      <div aria-hidden="true" className="absolute inset-0 bg-white/45 dark:bg-black/55" />

      <div className="relative z-10 flex w-full max-w-[380px] flex-col items-center gap-5 rounded-lg border border-border bg-surface p-8 shadow-ds-card">
        <img src={logoLockup} alt="CMCRM" className="brand-lockup-light h-auto w-40" />
        <img src={logoLockupDark} alt="CMCRM" className="brand-lockup-dark h-auto w-40" />
        {children}
      </div>

      {/* Rodapé de marca, na mesma anatomia do tema do Keycloak: rótulo minúsculo em versalete
          sobre a marca da casa, num scrim escuro — escuro nos dois temas, porque o vídeo atrás
          dele também é.

          O "Licensed to" ENTRA aqui a partir da F6 (decisão do dono, 01/09/2026). A objeção
          anterior — "depende de uma consulta ao CMSaaS, e esta tela pode estar no meio de uma
          falha de rede" — caiu porque a premissa dela caiu: o CMCRM guarda nome e logo do cliente
          LOCALMENTE, no snapshot que o heartbeat grava (`platform_installation_status`), e a tela
          lê a própria API da instalação (`GET /platform-operations/marca-publica`), não o CMSaaS.
          Nenhuma chamada externa, nenhuma origem nova na CSP — e, se a consulta local falhar ou
          não houver marca, o bloco simplesmente não existe: a tela é a mesma de antes.

          "Licensed to" e "Powered by" são um par, e ficam nos dois em inglês pelo mesmo motivo
          que o rodapé nasceu assim — são rótulos de assinatura de marca, os mesmos do tema
          compartilhado pelos três produtos, não frases da interface (que é toda em português). */}
      <div className="pointer-events-none absolute bottom-5 left-1/2 z-10 flex -translate-x-1/2 flex-col items-center gap-1 rounded-[14px] border border-white/10 bg-[rgba(10,18,32,0.42)] px-[1.15rem] py-[0.6rem] backdrop-blur-[10px]">
        {marca ? (
          <>
            <span className="font-mono text-[9px] uppercase leading-none tracking-[0.12em] text-white/80">
              Licensed to
            </span>
            <div className="flex items-center gap-2">
              {marca.logoBase64 ? (
                /* `alt` vazio de propósito: o nome do cliente está escrito ao lado, e um leitor
                   de tela anunciando os dois leria a mesma informação duas vezes. */
                <img src={marca.logoBase64} alt="" className="block h-6 w-auto" />
              ) : null}
              <span className="font-sans text-[12px] font-semibold leading-tight text-white">
                {marca.nome}
              </span>
            </div>
            <div aria-hidden="true" className="my-1 h-px w-full bg-white/15" />
          </>
        ) : null}
        <span className="font-mono text-[9px] uppercase leading-none tracking-[0.12em] text-white/80">
          Powered by
        </span>
        <img
          src="/logo-cloudmountain.png"
          alt="CloudMountain"
          className="block h-8 w-auto opacity-85"
        />
      </div>
    </div>
  );
}

import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { EmailBodyHtml } from "./communications-shared.js";

/**
 * U-CRMA-15 (QA F2, 08/11/2026, CMCRM-015): a CSP (`img-src 'self' data:`, `40-cmcrm-nginx.sh`)
 * já bloqueava a imagem — o achado era o RUÍDO (12 erros de console por thread, uma tentativa
 * de rede por `<img>` remota) e a ausência de aviso visível. Este teste prova que o
 * componente troca a `<img>` remota por um placeholder ANTES do navegador tentar qualquer
 * requisição (não há mock de rede aqui de propósito: se o componente deixasse o `src`
 * remoto intacto, o jsdom tentaria resolvê-lo de verdade) e mostra o aviso "Imagens
 * bloqueadas" — sem tocar na CSP (não editada nesta unidade).
 */
describe("EmailBodyHtml — U-CRMA-15 (CMCRM-015)", () => {
  it("troca <img> remota por placeholder local e mostra o aviso de imagens bloqueadas", async () => {
    render(
      <EmailBodyHtml
        messageId="msg-1"
        html='<p>Atenciosamente,</p><img src="http://terceiro.example/assinatura.png" alt="assinatura" />'
        attachments={[]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("email-images-blocked-warning")).toHaveTextContent(
        /imagens bloqueadas/i,
      );
    });

    const img = document.querySelector(".email-html-body img");
    expect(img).not.toBeNull();
    const src = img?.getAttribute("src") ?? "";
    expect(src.startsWith("http://")).toBe(false);
    expect(src.startsWith("data:")).toBe(true);
  });

  it("não mostra aviso quando não há <img> remota (data:/sem imagem)", async () => {
    render(
      <EmailBodyHtml messageId="msg-2" html="<p>Corpo sem imagem remota.</p>" attachments={[]} />,
    );

    await waitFor(() => {
      expect(document.querySelector(".email-html-body")).not.toBeNull();
    });
    expect(screen.queryByTestId("email-images-blocked-warning")).toBeNull();
  });

  /**
   * Ressalva S3 da revisão de segurança (F2): o aviso acima só cobria `<img src>` remota.
   * `blockRemoteEmailImages` ganhou as mesmas três formas que o navegador aceita como pedido de
   * imagem — estes três testes provam cada uma.
   */
  it("U-CRMA-15 (S3): remove srcset de <picture><source> remoto e mostra o aviso", async () => {
    render(
      <EmailBodyHtml
        messageId="msg-3"
        html='<picture><source srcset="http://terceiro.example/img-2x.png 2x" /><img src="http://terceiro.example/img.png" alt="assinatura" /></picture>'
        attachments={[]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("email-images-blocked-warning")).toHaveTextContent(
        /imagens bloqueadas/i,
      );
    });

    const source = document.querySelector(".email-html-body source");
    expect(source).not.toBeNull();
    expect(source?.getAttribute("srcset")).toBeNull();
  });

  it("U-CRMA-15 (S3): remove srcset remoto de <img srcset>, mesmo com src local/data:", async () => {
    render(
      <EmailBodyHtml
        messageId="msg-4"
        html='<img src="data:image/png;base64,AAAA" srcset="http://terceiro.example/img-2x.png 2x" alt="logo" />'
        attachments={[]}
      />,
    );

    await waitFor(() => {
      expect(document.querySelector(".email-html-body img")).not.toBeNull();
    });

    const img = document.querySelector(".email-html-body img");
    expect(img?.getAttribute("srcset")).toBeNull();
  });

  it("U-CRMA-15 (S3): troca background-image:url() remoto inline por placeholder e mostra o aviso", async () => {
    render(
      <EmailBodyHtml
        messageId="msg-5"
        html='<div style="background-image:url(http://terceiro.example/banner.png); padding: 8px;">Promo</div>'
        attachments={[]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("email-images-blocked-warning")).toHaveTextContent(
        /imagens bloqueadas/i,
      );
    });

    const div = document.querySelector(".email-html-body div");
    const style = div?.getAttribute("style") ?? "";
    expect(style).not.toMatch(/http:\/\//);
    expect(style).toMatch(/data:image\/svg/);
  });
});

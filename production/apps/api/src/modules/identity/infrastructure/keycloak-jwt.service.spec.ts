import { describe, expect, it } from "vitest";
import { montarEmissoresAceitos } from "./keycloak-jwt.service.js";

/**
 * Fase 13 — o Keycloak passou a responder pelo IP da rede, pelo IP do Tailscale e pelo nome do
 * Tailscale, com hostname dinâmico. Cada rota emite tokens com o seu próprio `iss`, e a
 * verificação passou a aceitar uma allowlist em vez de um valor único.
 *
 * O que estes testes protegem é a fronteira dessa allowlist: ela precisa aceitar exatamente as
 * rotas configuradas e recusar tudo o mais. Um erro aqui não quebra nada visível — só afrouxa a
 * verificação de token em silêncio, que é a pior forma de um controle de segurança falhar.
 */
describe("montarEmissoresAceitos", () => {
  const REALM = "cloudmountain";

  it("monta um emissor por rota configurada", () => {
    const emissores = montarEmissoresAceitos(
      "https://192.168.3.197:8443,https://100.106.236.106:8443,https://cmcrm-dev-01.tail7af88b.ts.net:8443",
      REALM,
    );
    expect(emissores).toEqual([
      "https://192.168.3.197:8443/realms/cloudmountain",
      "https://100.106.236.106:8443/realms/cloudmountain",
      "https://cmcrm-dev-01.tail7af88b.ts.net:8443/realms/cloudmountain",
    ]);
  });

  it("aceita uma rota só, que é o caso da instalação dedicada", () => {
    expect(montarEmissoresAceitos("http://localhost:8380", REALM)).toEqual([
      "http://localhost:8380/realms/cloudmountain",
    ]);
  });

  it("tolera espaços e barra final, que é como uma lista escrita à mão costuma chegar", () => {
    expect(
      montarEmissoresAceitos(" https://a.exemplo:8443/ , https://b.exemplo:8443// ", REALM),
    ).toEqual([
      "https://a.exemplo:8443/realms/cloudmountain",
      "https://b.exemplo:8443/realms/cloudmountain",
    ]);
  });

  it("descarta entradas vazias em vez de gerar um emissor '/realms/...'", () => {
    // Uma vírgula sobrando produziria `"/realms/cloudmountain"` — um emissor que casaria com
    // qualquer token cujo `iss` fosse exatamente isso, e que não pertence a lista nenhuma.
    expect(montarEmissoresAceitos("https://a.exemplo:8443,,", REALM)).toEqual([
      "https://a.exemplo:8443/realms/cloudmountain",
    ]);
  });

  it("remove duplicatas, que escondem erro de digitação na lista", () => {
    expect(montarEmissoresAceitos("https://a.exemplo:8443,https://a.exemplo:8443/", REALM)).toEqual(
      ["https://a.exemplo:8443/realms/cloudmountain"],
    );
  });

  it("RECUSA lista vazia em vez de devolver allowlist vazia", () => {
    // `jose` trata `issuer: []`/ausente como "não verifique o emissor". Se esta função
    // devolvesse lista vazia, uma variável de ambiente mal preenchida desligaria a verificação
    // de emissor sem nenhum sinal — por isso o erro é explícito.
    expect(() => montarEmissoresAceitos("", REALM)).toThrow(/vazia/);
    expect(() => montarEmissoresAceitos("  ,  , ", REALM)).toThrow(/vazia/);
  });

  it("não aceita uma rota que não foi configurada", () => {
    const emissores = montarEmissoresAceitos("https://192.168.3.197:8443", REALM);
    expect(emissores).not.toContain("https://evil.exemplo:8443/realms/cloudmountain");
    expect(emissores).not.toContain("https://100.106.236.106:8443/realms/cloudmountain");
  });

  it("amarra o emissor ao realm: a mesma rota em outro realm é outro emissor", () => {
    const [aceito] = montarEmissoresAceitos("https://192.168.3.197:8443", REALM);
    const [outro] = montarEmissoresAceitos("https://192.168.3.197:8443", "cmcrm");
    expect(aceito).not.toEqual(outro);
  });
});

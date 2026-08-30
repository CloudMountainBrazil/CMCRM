import { Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { requireEnv } from "../../../config/require-env.js";
import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";

export interface CmcrmTokenClaims extends JWTPayload {
  org_id?: string[];
  preferred_username?: string;
  email?: string;
  /**
   * Fase 5 do doc 14 (D6): papéis de REALM do Keycloak — a única credencial deste sistema que não
   * pertence a organização nenhuma. É o que autoriza agir sobre o Sistema de Atualização, que é
   * ato da instalação inteira e não de um tenant (ver `PlatformOperatorGuard`). Chega no access
   * token pelo mapper `realm roles` do client-scope `roles`, default do client `cmcrm-web` —
   * conferido ao vivo no realm real antes de o guard passar a depender dele.
   */
  realm_access?: { roles?: string[] };
}

/**
 * Verificação real de assinatura via JWKS do realm Keycloak — mesmo mecanismo provado no
 * Gate E, Spike 3 (ADR 0004 §3.1.1/§3.2), copiado tal qual (doc 10 §2 item 5), não
 * reinventado. `createRemoteJWKSet` cacheia as chaves e resolve `kid` automaticamente,
 * inclusive rotação de chave do Keycloak sem reconfiguração manual.
 */
@Injectable()
export class KeycloakJwtService {
  private readonly jwks: JWTVerifyGetKey;
  /**
   * Fase 13 — allowlist de emissores aceitos, e não mais um valor único.
   *
   * O Keycloak passou a rodar com `hostname-strict=false` (infra/keycloak/docker-compose.yml),
   * porque ele precisa atender pelo IP da rede, pelo IP do Tailscale e pelo nome do Tailscale —
   * pedido do dono em 30/08/2026, "isso não pode ser um limitador". Nesse modo ele monta o
   * `iss` a partir do endereço por onde a requisição chegou, então quem entra pela LAN e quem
   * entra pelo Tailscale recebem tokens com emissores diferentes, ambos legítimos.
   *
   * Por que aceitar mais de um emissor NÃO enfraquece a verificação: o que prova que um token é
   * legítimo é a assinatura RS256 conferida contra o JWKS do realm, buscado de um endereço que
   * a API escolhe (`KEYCLOAK_BASE_URL`, interno) e que o token não influencia. O `iss` é um
   * campo a mais, e a lista é ESCRITA À MÃO no .env, fechada, sem curinga — um token forjado com
   * `iss` arbitrário continua sendo rejeitado, agora por não estar na lista e, antes disso, por
   * não ter assinatura válida.
   */
  private readonly issuers: string[];
  private readonly audience: string;

  constructor(@Inject(ConfigService) private readonly config: ConfigService) {
    // Achado real da Fase 14 ao validar a instalação dedicada do zero (doc 10 §3): em dev
    // (`apps/api` roda como processo nativo no host, não em container), `KEYCLOAK_BASE_URL`
    // serve para as DUAS coisas — buscar JWKS e validar o `iss` do token — porque tudo
    // compartilha o mesmo `127.0.0.1`/`localhost` (achado da Fase 0, doc 10 §6 item 1.1(5)).
    // Na instalação dedicada (Docker), a API roda DENTRO da rede do compose e só alcança o
    // Keycloak pelo hostname interno (`http://keycloak:8080`) — mas o navegador do
    // administrador só alcança o Keycloak pela porta publicada no host (`http://<hostname
    // público>:8380`), que é também o valor que o Keycloak (via `KC_HOSTNAME`) grava no
    // `iss` de todo token real que emite. Usar `KEYCLOAK_BASE_URL` (interno) para as DUAS
    // coisas faz `jwtVerify` rejeitar TODO token real com "unexpected iss claim value" — a
    // mesma classe de bug já documentada na Fase 0, reaparecendo aqui porque agora existem
    // DOIS observadores (browser externo + API interna) em vez de um só. `KEYCLOAK_ISSUER_URL`
    // é opcional e cai para `KEYCLOAK_BASE_URL` quando ausente — não muda nada no ambiente de
    // dev nem no `.env.example` existente, só precisa ser setada em `infra/dedicated/api.env`.
    const baseUrl = requireEnv(this.config, "KEYCLOAK_BASE_URL");
    const realm = requireEnv(this.config, "KEYCLOAK_REALM");
    this.audience = requireEnv(this.config, "KEYCLOAK_AUDIENCE");

    /**
     * `KEYCLOAK_ISSUER_URLS` (plural) é uma lista separada por vírgula com TODAS as rotas por
     * onde o Keycloak responde. `KEYCLOAK_ISSUER_URL` (singular) continua sendo lido como
     * fallback para não quebrar instalações que ainda tenham só ele — a dedicada, por exemplo,
     * serve o Keycloak por um endereço só e não precisa de lista.
     *
     * A ordem não importa: `jose` aceita `issuer` como array e trata a lista como "qualquer um
     * destes", cada um comparado por igualdade exata. O que não pode acontecer é a lista vir
     * vazia — aí a verificação passaria a aceitar qualquer emissor, que é exatamente o
     * contrário do que ela existe para fazer.
     */
    const listaBruta =
      this.config.get<string>("KEYCLOAK_ISSUER_URLS") ??
      this.config.get<string>("KEYCLOAK_ISSUER_URL") ??
      baseUrl;
    this.issuers = montarEmissoresAceitos(listaBruta, realm);

    /**
     * O JWKS continua vindo de UM endereço só, e deliberadamente do interno: as chaves são do
     * realm, não da rota, e deixar a busca de chave depender do que o token diz seria trocar a
     * âncora de confiança por um dado que o atacante controla.
     */
    this.jwks = createRemoteJWKSet(
      new URL(`${baseUrl}/realms/${realm}/protocol/openid-connect/certs`),
    );
  }

  async verify(accessToken: string): Promise<CmcrmTokenClaims> {
    // CMCRM-P3-017 (Fase 3, segurança — Baixo, defesa em profundidade): o JWKS remoto já
    // impede alg:none/confusão HS-RS por natureza (só contém chaves RSA), mas fixar o
    // algoritmo aceito é barato e protege contra rotação de configuração futura no
    // Keycloak que introduza um algoritmo simétrico no mesmo realm.
    const { payload } = await jwtVerify(accessToken, this.jwks, {
      issuer: this.issuers,
      audience: this.audience,
      algorithms: ["RS256"],
    });
    return payload as CmcrmTokenClaims;
  }

  /**
   * doc 06 §7.6: `organization_id` nunca vem de um valor confiado sem prova — a prova é a
   * assinatura RS256 verificada acima. `org_id` chega como array (um alias de Keycloak
   * Organization por vínculo de membership, ADR 0004 §3.1); CMCRM ainda não modela
   * multi-org por usuário, então exige exatamente um elemento.
   */
  extractOrganizationId(claims: CmcrmTokenClaims): string {
    const values = claims.org_id;
    if (!values || values.length === 0) {
      throw new Error("token não contém claim org_id — usuário sem organização Keycloak vinculada");
    }
    if (values.length > 1) {
      throw new Error(
        `token com múltiplas organizações (${values.join(", ")}) — CMCRM ainda não modela multi-org por usuário`,
      );
    }
    return values[0]!;
  }
}

/**
 * Remove barras do fim sem usar expressão regular.
 *
 * O `/\/+$/` que estava aqui foi barrado pelo lint (`sonarjs/super-linear-regex`): um
 * quantificador guloso ancorado no fim faz o motor de regex voltar atrás caractere a caractere
 * numa entrada com muitas barras, e o custo cresce mais que linearmente. É uma variável de
 * ambiente, não entrada de usuário, mas a correção é de uma linha e o gate estava certo.
 */
function semBarraFinal(valor: string): string {
  let fim = valor.length;
  while (fim > 0 && valor.charAt(fim - 1) === "/") fim -= 1;
  return valor.slice(0, fim);
}

/**
 * Fase 13 — transforma a lista configurada de rotas do Keycloak na allowlist de emissores que a
 * verificação de token aceita.
 *
 * Está fora da classe, exportada e pura, porque é a regra de segurança nova desta fase e
 * precisa ser testável sem instanciar o serviço (cujo construtor abre um JWKS remoto).
 *
 * A lista vazia é ERRO, e não uma lista vazia silenciosa: `jose` trata `issuer` ausente como
 * "não verifique o emissor", então uma variável mal preenchida transformaria a proteção em
 * nada — exatamente o tipo de falha que não aparece em teste feliz nenhum.
 */
export function montarEmissoresAceitos(listaBruta: string, realm: string): string[] {
  const bases = listaBruta
    .split(",")
    .map((u) => semBarraFinal(u.trim()))
    .filter((u) => u.length > 0);
  if (bases.length === 0) {
    throw new Error(
      "KEYCLOAK_ISSUER_URLS está vazia — sem pelo menos um emissor a verificação de token aceitaria qualquer origem",
    );
  }
  const emissores = bases.map((u) => `${u}/realms/${realm}`);
  // Duplicatas não quebram nada, mas escondem erro de digitação numa lista escrita à mão.
  return emissores.filter((e, i) => emissores.indexOf(e) === i);
}

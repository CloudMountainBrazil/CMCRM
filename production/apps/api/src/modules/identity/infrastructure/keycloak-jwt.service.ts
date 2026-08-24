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
  private readonly issuer: string;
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
    const issuerBaseUrl = this.config.get<string>("KEYCLOAK_ISSUER_URL") ?? baseUrl;
    const realm = requireEnv(this.config, "KEYCLOAK_REALM");
    this.audience = requireEnv(this.config, "KEYCLOAK_AUDIENCE");
    this.issuer = `${issuerBaseUrl}/realms/${realm}`;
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
      issuer: this.issuer,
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

import { Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SignJWT, jwtVerify } from "jose";
import type { CmcrmTokenClaims } from "./token-claims.js";

/**
 * F4 do doc 17 (01/09/2026) — QUEM EMITE E QUEM CONFERE O ACCESS TOKEN, agora que é este produto.
 *
 * Substitui `KeycloakJwtService` e ocupa exatamente o mesmo lugar na cadeia: `JwtAuthGuard` chama
 * `verify()`, recebe as claims, extrai a organização e monta o `TenantContext` que a RLS consome.
 * A forma do token, os nomes das claims e as regras de recusa continuam iguais — o que mudou é
 * quem assina.
 *
 * ## HS256, e por que isso não é um rebaixamento
 *
 * O Keycloak assinava com RS256 porque emissor e verificador eram processos DIFERENTES: ele
 * assinava com a chave privada e a API conferia pela pública, buscada no JWKS. Aqui os dois são o
 * mesmo processo. Um par de chaves assimétricas resolveria um problema de distribuição que deixou
 * de existir, ao custo de uma chave privada a mais para guardar e girar. HS256 sobre um segredo
 * de instalação é a escolha certa para emissor único — e `algorithms: ["HS256"]` fica FIXO na
 * verificação, que é o que impede a confusão de algoritmo (`alg: none`, ou um RS256 forjado com
 * chave pública conhecida) que o JWKS impedia por natureza.
 *
 * O segredo tem piso de 32 caracteres e é obrigatório: sem ele o processo não sobe. Um default
 * embutido aqui seria a mesma classe de erro que derrubou o Demo em 31/08 — código de produto
 * assumindo configuração de ambiente. Ver `feedback_padrao_embutido_aponta_para_servidor_alheio`.
 *
 * ## Curto de propósito
 *
 * O access token vale 15 minutos por padrão, e é o refresh (`user_sessions`, rotativo, revogável)
 * que sustenta a sessão longa. É o mesmo desenho de antes — só que agora "revogar" é um UPDATE
 * numa tabela deste produto, e não uma chamada ao realm.
 *
 * Um token já emitido continua sendo auto-contido: desligar alguém não o invalida sozinho, e é
 * por isso que `JwtAuthGuard` continua conferindo `users.status` a cada requisição. Essa
 * checagem, escrita na Fase 1 do doc 14 para fechar essa mesma janela, não muda nesta fase.
 */
const TTL_PADRAO_MINUTOS = 15;
const TTL_MINIMO_MINUTOS = 5;
const TTL_MAXIMO_MINUTOS = 60;
const TAMANHO_MINIMO_DO_SEGREDO = 32;

export interface ClaimsParaEmitir {
  /** `users.id` — vira o `sub`. */
  userId: string;
  organizationId: string;
  email: string;
  /** Papéis que atravessam organizações (`platform_operators`). Vazio é o caso normal. */
  papeisDeInstalacao: string[];
  /** `user_sessions.id` — vira o `sid`, e é o que o logout revoga. */
  sessionId: string;
}

@Injectable()
export class SessionTokenService {
  private readonly segredo: Uint8Array;
  private readonly emissor: string;
  private readonly audiencia: string;
  private readonly ttlMinutos: number;

  constructor(@Inject(ConfigService) private readonly config: ConfigService) {
    const segredoBruto = this.config.get<string>("AUTH_JWT_SECRET");
    if (!segredoBruto || segredoBruto.length < TAMANHO_MINIMO_DO_SEGREDO) {
      throw new Error(
        `AUTH_JWT_SECRET ausente ou curta demais — mínimo de ${TAMANHO_MINIMO_DO_SEGREDO} caracteres. Ver .env.example.`,
      );
    }
    this.segredo = new TextEncoder().encode(segredoBruto);

    /**
     * `iss` e `aud` continuam existindo e continuam sendo conferidos, com os MESMOS valores de
     * antes por padrão (`cmcrm-web` era o `KEYCLOAK_AUDIENCE`). Não é decoração: um token emitido
     * por outra instalação deste mesmo produto, com outro segredo, já falharia na assinatura —
     * mas `aud` é o que impede que um token emitido para outro público desta MESMA instalação
     * (um dia, uma integração com escopo próprio) sirva para entrar no produto.
     */
    this.emissor = this.config.get<string>("AUTH_TOKEN_ISSUER") ?? "cmcrm";
    this.audiencia = this.config.get<string>("AUTH_TOKEN_AUDIENCE") ?? "cmcrm-web";

    /**
     * Grampeado à faixa [5, 60] minutos, e não recusado fora dela — mesmo comportamento que a
     * política de senha adota para os próprios limites. Um valor absurdo configurado por engano
     * (`AUTH_ACCESS_TOKEN_TTL_MINUTES=10080`) transformaria o access token num refresh token sem
     * revogação, que é justamente o que o desenho evita.
     */
    const bruto = Number.parseInt(
      this.config.get<string>("AUTH_ACCESS_TOKEN_TTL_MINUTES") ?? "",
      10,
    );
    const minutos = Number.isFinite(bruto) ? bruto : TTL_PADRAO_MINUTOS;
    this.ttlMinutos = Math.min(TTL_MAXIMO_MINUTOS, Math.max(TTL_MINIMO_MINUTOS, minutos));
  }

  get validadeEmSegundos(): number {
    return this.ttlMinutos * 60;
  }

  async emitir(entrada: ClaimsParaEmitir): Promise<string> {
    const agora = Math.floor(Date.now() / 1000);
    return new SignJWT({
      org_id: [entrada.organizationId],
      email: entrada.email,
      preferred_username: entrada.email,
      realm_access: { roles: entrada.papeisDeInstalacao },
      sid: entrada.sessionId,
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(entrada.userId)
      .setIssuer(this.emissor)
      .setAudience(this.audiencia)
      .setIssuedAt(agora)
      .setExpirationTime(agora + this.validadeEmSegundos)
      .sign(this.segredo);
  }

  async verify(accessToken: string): Promise<CmcrmTokenClaims> {
    const { payload } = await jwtVerify(accessToken, this.segredo, {
      issuer: this.emissor,
      audience: this.audiencia,
      algorithms: ["HS256"],
    });
    return payload as CmcrmTokenClaims;
  }

  /**
   * Copiada de `KeycloakJwtService` sem mudança de regra (doc 06 §7.6): `organization_id` nunca
   * vem de valor confiado sem prova, e a prova é a assinatura conferida acima. O array com mais
   * de um elemento continua sendo recusado — o CMCRM segue sem modelar multi-org por usuário, e
   * escolher um silenciosamente seria decidir por conta própria em qual tenant a pessoa está.
   */
  extractOrganizationId(claims: CmcrmTokenClaims): string {
    const valores = claims.org_id;
    if (!valores || valores.length === 0) {
      throw new Error("token não contém claim org_id — sessão sem organização vinculada");
    }
    if (valores.length > 1) {
      throw new Error(
        `token com múltiplas organizações (${valores.join(", ")}) — CMCRM ainda não modela multi-org por usuário`,
      );
    }
    return valores[0]!;
  }
}

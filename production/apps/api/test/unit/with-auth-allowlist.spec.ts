import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
// apps/api/test/unit -> production/
const repoRoot = path.resolve(here, "../../../..");

/**
 * F4 do doc 17 (01/09/2026) — o controle compensatório de `withAuth()`.
 *
 * `withAuth()` (`packages/db/src/tenant-context.ts`, migration 0084) liga a policy
 * `users_select_auth`: dentro daquele bloco, `cmcrm_app` pode LER qualquer coluna de qualquer
 * organização em `users`. Ela existe porque o login recebe um e-mail e uma senha e não sabe a
 * organização — descobri-la É o trabalho —, e `users` tem RLS forçada por `current_org_id()`.
 *
 * É exatamente o mesmo formato de risco de CMCRM-P3-005 (as 5 policies `*_select_scheduler`), e
 * por isso ganha exatamente o mesmo controle: uma allowlist verificada pelo CI. Os call sites
 * revisados selecionam colunas nominalmente e devolvem só o necessário; nada no BANCO impede um
 * `select *` mais largo amanhã, e é isso que este teste barra.
 *
 * Se um uso novo for legítimo, ele entra AQUI — não só num comentário, que ninguém executa. E
 * antes de entrar, vale a pergunta que a policy não faz: este código precisa mesmo atravessar
 * organizações, ou já sabe qual é a organização e podia usar `withTenant()`?
 */
const CALL_SITES_REVISADOS = new Set([
  /**
   * `AuthService.candidatosPorEmail()` — o login. Seleciona 9 colunas nominais (id,
   * organization_id, email, name, role, status, password_hash, password_changed_at,
   * must_change_password) e nenhuma delas sai do serviço: `password_hash` só é comparado, e o
   * resto vira o `TenantContext` da sessão que está sendo aberta. `emailJaUsadoEmOutraOrganizacao`
   * reusa a mesma função e devolve apenas um booleano — de propósito, para quem pergunta não
   * receber a lista de organizações em que o e-mail existe. `emailEmUsoNaInstalacao` (F4 do CMIaM,
   * R02/R03/convite) lê UMA coluna (`id`) por `lower(email)` com `limit 1` e também só devolve
   * booleano; roda NA transação de quem chama e liga `app.is_authenticating` só em volta da consulta
   * (SEC-1), por isso o segundo teste abaixo vigia essa GUC também.
   */
  "apps/api/src/modules/auth/auth.service.ts",
  /**
   * `scripts/f4-senha-do-master.ts` — a única porta que não depende de outra pessoa já estar
   * autenticada (é o que resolve "o administrador master perdeu a senha"). Roda por linha de
   * comando, no servidor, e seleciona 6 colunas nominais; a credencial que o autoriza é o acesso
   * ao host, não uma sessão. Recusa e-mail com mais de uma conta em vez de escolher uma.
   */
  "apps/api/scripts/f4-senha-do-master.ts",
  /**
   * `services-check.ts` — o check `auth` do heartbeat (F5 do doc 17). Pergunta se a INSTALAÇÃO
   * tem administrador com credencial local, e essa pergunta não tem organização corrente: é
   * sobre todas elas. Lê uma coluna (`id`) com `limit 1` e devolve um booleano — nada sobre
   * nenhum tenant sai da janela. Usar `withTenant()` aqui exigiria escolher uma organização
   * arbitrária e reportaria a saúde dela como se fosse a do produto.
   */
  "infra/temporal/src/platform/services-check.ts",
  /**
   * `scripts/papel-de-operador.ts` — concede/revoga o papel de operador de plataforma (F5 do doc
   * 17, portado de `infra/keycloak/scripts/`). Antes de gravar em `platform_operators` confere que
   * o e-mail existe em `users`, e essa pergunta não tem organização: é sobre a instalação. Lê uma
   * coluna (`id`) com `limit 1`; a credencial que autoriza o script é o acesso ao servidor.
   */
  "apps/api/scripts/papel-de-operador.ts",
]);

const SKIP_DIR_NAMES = new Set(["node_modules", "dist", ".turbo"]);

function listTsFiles(dir: string): string[] {
  const entries = readdirSync(dir);
  const files: string[] = [];
  for (const entry of entries) {
    if (SKIP_DIR_NAMES.has(entry)) continue;
    const full = path.join(dir, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      files.push(...listTsFiles(full));
    } else if (entry.endsWith(".ts") && !entry.endsWith(".spec.ts") && !entry.endsWith(".d.ts")) {
      files.push(full);
    }
  }
  return files;
}

describe("withAuth(): allowlist de call sites (F4 do doc 17)", () => {
  it("nenhum arquivo fora dos já revisados chama withAuth()", () => {
    const roots = ["apps/api/src", "apps/api/scripts", "infra/temporal/src"];
    const offenders: string[] = [];
    for (const root of roots) {
      const files = listTsFiles(path.join(repoRoot, root));
      for (const file of files) {
        const relative = path.relative(repoRoot, file).split(path.sep).join("/");
        const content = readFileSync(file, "utf-8");
        if (/withAuth\(/.test(content) && !CALL_SITES_REVISADOS.has(relative)) {
          offenders.push(relative);
        }
      }
    }
    expect(
      offenders,
      `novo uso de withAuth() fora da allowlist revisada na F4 — dentro dele a RLS de \`users\` não recorta por organização. Avalie se o código não sabe mesmo qual é a organização (se souber, use withTenant): ${offenders.join(", ")}`,
    ).toEqual([]);
  });

  it("a allowlist não ficou desatualizada — todos os arquivos listados ainda chamam withAuth() de verdade", () => {
    const stale: string[] = [];
    for (const relative of CALL_SITES_REVISADOS) {
      const content = readFileSync(path.join(repoRoot, relative), "utf-8");
      if (!/withAuth\(/.test(content)) stale.push(relative);
    }
    expect(stale, `remova da allowlist (não usa mais withAuth): ${stale.join(", ")}`).toEqual([]);
  });

  it("a janela `app.is_authenticating` só é aberta por arquivo já revisado (inclui a do convite/R02/R03)", () => {
    const abertas = new Set([...CALL_SITES_REVISADOS]);
    const offenders: string[] = [];
    for (const root of ["apps/api/src", "apps/api/scripts", "infra/temporal/src"]) {
      for (const file of listTsFiles(path.join(repoRoot, root))) {
        const relative = path.relative(repoRoot, file).split(path.sep).join("/");
        if (/is_authenticating/.test(readFileSync(file, "utf-8")) && !abertas.has(relative)) {
          offenders.push(relative);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

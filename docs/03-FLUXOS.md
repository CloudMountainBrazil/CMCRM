# 03 — Fluxos

Três fluxos, lidos e traçados pessoalmente (não por agente de varredura), ponta a ponta, com `arquivo:linha`. Todo caminho abaixo foi lido em `production/`, host `cmcrm-dev-01`, commit `4f9d2c8`.

## Fluxo 1 — Login (autenticação própria)

Entrada: `POST /auth/login`, `apps/api/src/modules/auth/auth.controller.ts:33-42`. Guard `LoginRateLimitGuard` roda antes do handler (linha 35). O handler devolve direto `this.auth.login(dto.email, dto.senha, metadados(request))` — nenhuma lógica no controller.

1. **`AuthService.login`** (`apps/api/src/modules/auth/auth.service.ts:102-148`): normaliza e-mail (`trim().toLowerCase()`, linha 114), busca candidatos por e-mail em **todas as organizações** (linha 115) — porque a organização é justamente o que o login precisa descobrir, e ainda não há tenant conhecido.
2. Essa busca (`candidatosPorEmail`, linhas 157+) é o **único call site de `withAuth()`** em todo o sistema — uma janela deliberadamente estreita que não passa por `withTenant()` porque não há tenant ainda (comentário do arquivo, linhas 27-33). Um teste de allowlist (`test/unit/with-auth-allowlist.spec.ts`, citado no comentário) existe para impedir que um segundo call site apareça sem revisão.
3. Senha comparada com `comparePasswords` (scrypt) para cada candidato (linhas 128-134). Se não há candidato, a senha é comparada contra `null` mesmo assim (linha 126) — para que o tempo de resposta não distinga "e-mail não existe" de "e-mail existe, senha errada": os dois casos devolvem a mesma exceção `UnauthorizedException("e-mail ou senha inválidos")` (linha 139).
4. Login ambíguo (duas organizações com o mesmo e-mail e a mesma senha) é logado como erro e recusado com a mesma mensagem genérica (linhas 140-145) — nunca revela a ambiguidade a quem chama.
5. Conta em estado bloqueado é recusada só **depois** de confirmar que a senha estava certa (linhas 147-153) — dizer "acesso desativado" a quem não acertou a senha vazaria informação a um desconhecido.
6. **`abrirSessao`** (linhas 198-216): gera `refreshToken` aleatório (32 bytes), insere uma linha em `user_sessions` com o hash do refresh (nunca o valor em claro), IP e user-agent (linhas 201-213).
7. **`emitirResposta`** (linhas 218-249): chama `SessionTokenService.emitir()` (`session-token.service.ts:98-114`) para assinar o access token (JWT HS256, TTL padrão 15 min, claims `sub=users.id`, `org_id=[organizationId]`, `sid=sessionId` — linhas 100-113). Devolve `accessToken`, `refreshToken`, `expiresIn`, `mustChangePassword` e o objeto `user`.

**Por requisição autenticada seguinte**, `JwtAuthGuard` (`apps/api/src/modules/identity/infrastructure/jwt-auth.guard.ts:67-177`) repete o caminho de verificação: lê `Authorization: Bearer`, chama `SessionTokenService.verify()` (linha 82) e `extractOrganizationId()` (linha 83) — **fora** de qualquer parâmetro de URL ou corpo, o `organizationId` só existe se a assinatura do token for válida (comentário, linhas 20-23). Resolve o usuário via `withTenant()` (linha 115) já usando o `organizationId` extraído do token — é aqui que a RLS do Postgres passa a filtrar. Estado terminal (`inativo`/`removido`) barra o token já emitido (linha 135); senha pendente de troca devolve 403 com um código, não uma frase (linhas 142-157). Ao final, grava `request.tenantContext` (linhas 163-174), que todo controller downstream lê via `@TenantCtx()`.

**O que quebra no meio**: erro de banco durante a resolução do usuário (passo do guard) **não derruba a autenticação** — deliberadamente fora do `try/catch` da verificação do token (comentário, linhas 33-43) — para que uma instabilidade pontual de banco não derrube login em massa. O risco residual fica coberto pelos guards de capacidade downstream (`permissions/capability.ts`, citado no comentário, não lido nesta varredura).

**Nota de arquitetura**: até 01/09/2026 este mesmo caminho passava pelo Keycloak (RS256, JWKS remoto). O comentário do próprio `jwt-auth.guard.ts` (linhas 25-43) documenta o que mudou (emissor) e o que não mudou (toda a cadeia de decisão downstream) — ver `05-DECISOES.md`.

## Fluxo 2 — Criação de oportunidade

Entrada: `POST /opportunities`, `apps/api/src/modules/opportunities/opportunities.controller.ts:93-105`, atrás de `JwtAuthGuard` (herdado do fluxo 1). Handler devolve `this.opportunities.create(tenantContext, viewerEmail, dto)` — `tenantContext` já populado pelo guard.

1. **`OpportunitiesService.create`** (`apps/api/src/modules/opportunities/opportunities.service.ts:374+`): toda a operação roda dentro de `withTenant(this.db, tenantContext, trx => ...)` — abre uma transação com o contexto de tenant gravado nas GUCs de sessão, o que ativa as políticas de RLS lidas em `02-DOMINIO.md` §4.
2. Resolve o `users.id` real do ator a partir do e-mail do viewer (`resolveViewer`) — porque, historicamente, `tenantContext.userId` vinha do `sub` do Keycloak, um espaço de UUID diferente do gerado pelo Postgres; usar direto quebraria a FK de `opportunity_stage_history.changed_by_user_id` (comentário, linhas 375-380 — achado registrado no doc 10 §6 item 4).
3. Valida que a empresa (`assertCompanyInOrg`) e os usuários indicados como dono/pré-vendas pertencem à mesma organização do tenant — nunca confia em um ID vindo do corpo da requisição sem essa checagem.
4. Resolve pipeline e etapa: se o chamador não informou os dois, busca padrão por `dealType` (`resolvePipelineAndStageFor`); se informou pipeline explícito, valida que o `dealType` do pipeline é compatível (evita, por exemplo, uma renovação cair num pipeline que só atende venda nova — comentário, linhas 388-397); se informou etapa explícita, valida que ela está ativa e pertence ao pipeline resolvido (linhas 399-410).
5. `INSERT INTO opportunities` (linha ~415+) com `organization_id = tenantContext.organizationId` explícito nos valores — mesmo com RLS ativa, o valor de tenant é escrito, não inferido pela política na inserção (consistente com o padrão medido em `02-DOMINIO.md` §4: política de INSERT não filtra, confia no contexto já validado nos passos acima).
6. Grava uma linha de histórico de etapa na criação (comentário, linha 186 do mesmo arquivo) — todo `opportunities` nasce com pelo menos uma entrada em `opportunity_stage_history`.

**O que quebra no meio**: qualquer falha de validação (empresa fora da organização, pipeline incompatível, etapa inválida) lança `BadRequestException` antes do insert — a transação não chega a escrever nada.

## Fluxo 3 — Webhook de pré-vendas (integração entre produtos, via CMSaaS)

Entrada: `POST external/presales/v1/opportunities`, `apps/api/src/modules/presales-inbound/presales-inbound.controller.ts:146-158`. Este controller é `@ApiExcludeController()` (linha 52) e **não usa `JwtAuthGuard`** — quem chama é uma máquina (o produto PreSales) com uma chave de par, não uma pessoa com sessão OIDC (comentário, linhas 28-34).

1. **Autenticação por par**: todo handler chama `this.autenticar(request, reply)` primeiro (linha 154, método privado linhas 62-75), que lê o header `x-pair-key` e verifica via `PairKeyVerifierService.verificar()`. Falha aqui responde no formato do **contrato externo** (`{error, message}`), não no formato padrão de erro do NestJS — porque o outro lado só entende o schema da spec (comentário, linhas 32-34, referência: `docs/cdc/16-contratos/cmcrm-inbound.v1.yaml`, fora deste repositório).
2. Se autenticado, delega a `PresalesInboundService.criarOportunidade(par, organizacao, idempotencyKey, corpo)` (linha 156) — a lógica de negócio inteira vive no service, não no controller.
3. O header `Idempotency-Key` é obrigatório nesse caminho (lido em todos os `POST`/`PUT` deste controller, ex. linha 148) — retentativa de rede do lado do PreSales não duplica a oportunidade; a reserva de idempotência acontece via `withTenant()` antes do insert (padrão comum aos métodos de escrita do service, ex. linhas 267, 292, 314 de `presales-inbound.service.ts`).
4. O header `X-Crm-Organization-Id` só é lido pelos três caminhos que **não** endereçam uma demanda existente (busca de empresa, criação de empresa, criação de oportunidade) — os outros cinco caminhos do contrato resolvem a organização a partir da demanda já registrada, não de um header que o chamador poderia forjar sem uma demanda associada (comentário, linhas 45-50).
5. Qualquer caminho fora dos 8 declarados pela spec responde **404** com chave válida, e **401** sem chave — nessa ordem, para que quem não tem par não consiga mapear por tentativa e erro o que existe do outro lado (`@All("*")`, linhas 269-276).

**O que quebra no meio**: `criarOportunidade` do service não foi lido linha a linha nesta varredura além dos call sites de `withTenant`/`insertInto` localizados por grep (linhas 314-316 mostram um `insertInto("presales_demand_events")` correlato) — o corpo interno de `criarOportunidade` propriamente dito **`[não verificado]`** em detalhe; o que está confirmado é a fronteira de entrada (autenticação, idempotência, escopo do header de organização).

## O que não foi traçado nesta varredura

Outros fluxos citados nos módulos (aprovação hierárquica de oportunidade, execução de ação de IA, sincronização de calendário Google/Microsoft, ingestão de webhook Read.ai) existem no código (ver `01-ARQUITETURA.md` e `04-INTEGRACOES.md`) mas não foram lidos ponta a ponta aqui — marcar como **[não verificado]** até que alguém trace e adicione uma seção própria.

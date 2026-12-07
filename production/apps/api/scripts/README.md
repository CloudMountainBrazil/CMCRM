# apps/api/scripts

Scripts de operação e de prova rodados à mão (`pnpm --filter api exec tsx scripts/<nome>.ts`), sempre
com o `.env` do ambiente no lugar. Nenhum faz parte do build nem do servidor.

| Script                                                 | Para que serve                                                                                                                                                                              |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `f4-senha-do-master.ts`                                | Define a senha de um usuário existente (recuperação do administrador master). Senha sorteada vai para arquivo 600; só o caminho é impresso.                                                 |
| `purge-test-tenants.ts`                                | Purga tenants efêmeros da suíte e2e. Ensaio por padrão; só apaga com `--apply`, e exige `--preserve=<uuid,...>`. Envelope: `infra/data-cleanup/purge-e2e-tenants.sh`.                       |
| `export-tenant.ts`                                     | Exporta os dados de um tenant.                                                                                                                                                              |
| `papel-de-operador.ts`                                 | Concede ou revoga o papel de operador.                                                                                                                                                      |
| `medir-ip-do-cliente.ts`                               | Mede qual IP de cliente a API enxerga atrás do proxy.                                                                                                                                       |
| `cmiam-contingency.ts`, `cmiam-integration.ts`         | Operação da integração com o CMIaM (contingência e provisão).                                                                                                                               |
| `cmiam-f4-hook.ts`                                     | Gancho do roteiro F4 do CMIaM (só dev); chamado por `scripts/cmiam-f4-hook.sh`.                                                                                                             |
| `corrigir-origem-de-custo-de-ia-de-sistema.ts`         | Conserto de dados: `ai_runs.pricing_source` catalog para proxy. Ensaio por padrão.                                                                                                          |
| `refazer-resumo-de-proposta.ts`                        | Conserto de dados: refaz `latest_proposal_summary` legado.                                                                                                                                  |
| `cdc16-f2-prova-servico.ts`, `cdc16-f3-prova-email.ts` | Provas do doc 16 (envio ao PreSales e e-mail de marcos); citadas pelos e2e.                                                                                                                 |
| `seed-demo.ts`                                         | Semente fictícia de demonstração (`--org <id>`: usuários do IdP em organização existente; `--preparar-video`; `--criar-org-local`: modo antigo). Idempotente. Senhas das contas vão para arquivo 0600; só e-mail e perfil são impressos. Ver `docs/tecnico/semente-de-demonstracao.md`. |

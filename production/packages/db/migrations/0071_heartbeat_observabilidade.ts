import { sql, type Kysely } from "kysely";

/**
 * Fase 3 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md` (ADR 0013 §2.1): o heartbeat deixa de
 * levar três campos e passa a levar **logs, vulnerabilidades, saúde da máquina e configuração**.
 *
 * Três colunas novas em `platform_installation_status`, nenhuma tabela nova. Elas são estado do
 * COLETOR, não dado do CMSaaS — e é por isso que ficam aqui e não numa tabela própria: a 0014 já
 * definiu esta linha como "o que a instalação sabe sobre o próprio vínculo com o CMSaaS", sem
 * `organization_id` e sem RLS, porque o dado é da instalação inteira e não de um tenant.
 *
 * ## Por que o cursor de log vive no banco, e não em Redis
 *
 * O PreSales guarda o `since` da última coleta no Redis (`fleet:last_log_sync:<tenant>`). O CMCRM
 * **não tem Redis próprio** — o único que existe na topologia é o interno do GlitchTip, que é
 * dele. Inventar uma dependência de infraestrutura para guardar um timestamp seria pagar caro por
 * pouco; a linha singleton que o heartbeat já escreve a cada execução resolve o mesmo problema com
 * uma coluna.
 *
 * E há um ganho: no Redis o cursor some num flush e a instalação reenvia 24h de log sem ninguém
 * perceber. Aqui ele sobrevive a restart de worker, de container e de máquina.
 *
 * `last_log_sync_at` é gravado **depois** do heartbeat ter sido aceito, nunca antes: se o envio
 * falhar, a janela seguinte precisa cobrir os mesmos logs de novo. Avançar o cursor antes da
 * confirmação é como marcar uma mensagem como lida antes de abri-la.
 *
 * ## Por que o resultado do scan é cacheado, e por 24h
 *
 * `pnpm audit` é uma chamada de rede ao registro sobre a árvore inteira de dependências (1.398
 * pacotes nesta instalação, medido em 23/08/2026). Rodar isso a cada heartbeat — a cada 1800s —
 * seria uma chamada externa cara para responder uma pergunta cuja resposta só muda quando o
 * `pnpm-lock.yaml` muda, isto é, num deploy. O PreSales chegou à mesma conclusão e ao mesmo TTL,
 * por Redis; aqui o cache é a coluna.
 *
 * O cache é **invalidável**: `force_vulnerability_scan`, o comando que o CMSaaS pode mandar, zera
 * `vuln_scan_at` e obriga a próxima coleta a executar o comando de verdade. Sem isso o comando
 * seria decorativo — confirmaria ao CMSaaS ter feito algo enquanto devolvia um laudo de ontem.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("platform_installation_status")
    .addColumn("last_log_sync_at", "timestamptz")
    .addColumn("vuln_scan_json", "jsonb")
    .addColumn("vuln_scan_at", "timestamptz")
    .execute();

  // `cmcrm_app` já tem select/insert/update em `platform_installation_status` desde a 0014 —
  // grants são por tabela, não por coluna, então as três colunas acima não precisam de nada.
  //
  // `kysely_migration`, sim. O `config_snapshot` reporta ao CMSaaS em que versão de schema esta
  // instalação está, e essa é a pergunta que a Fase 5 (Sistema de Atualização) vai fazer o tempo
  // todo — "o banco desta instalação está na versão que eu acho que está?". O papel de aplicação
  // não tinha leitura ali, e a falta disso **não apareceu no typecheck nem no build**: apareceu no
  // primeiro heartbeat real, como `permission denied for table kysely_migration` engolido por um
  // try/catch, com `config_backups` ficando em zero enquanto tudo o mais chegava.
  //
  // Só `select`, e só nesta tabela: é metadado de schema, não dado de negócio. Escrever ali
  // continua sendo exclusividade do papel migrator, que é o ponto inteiro da separação.
  await sql`grant select on kysely_migration to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`revoke select on kysely_migration from cmcrm_app`.execute(db);
  await db.schema
    .alterTable("platform_installation_status")
    .dropColumn("vuln_scan_at")
    .dropColumn("vuln_scan_json")
    .dropColumn("last_log_sync_at")
    .execute();
}

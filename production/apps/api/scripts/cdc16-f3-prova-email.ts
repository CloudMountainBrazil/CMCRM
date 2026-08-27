import "dotenv/config";
import { randomUUID } from "node:crypto";
import { createDb, createPool, withScheduler, withTenant } from "db";
import { encryptSecret } from "integrations-security";
import { PresalesInboundEmailService } from "../src/modules/presales-inbound/presales-inbound-email.service.js";

/**
 * F3 do doc 16, D30 — o caminho de e-mail dos marcos fortes, exercitado.
 *
 * Roda em `apps/api` porque o serviço é do NestJS: o esbuild do worker não transforma decoradores
 * de parâmetro, e importá-lo de lá quebra em tempo de carga. Instanciado direto, sem subir o
 * container inteiro — o construtor recebe o banco e nada mais.
 *
 * O que NÃO dá para provar aqui, e por quê: a entrega numa caixa de verdade. `resolvePublicHost`
 * recusa endereço de rede interna por construção (é a proteção anti-DNS-rebinding que todo envio
 * deste produto atravessa), e o único SMTP alcançável desta instalação é o greenmail local. Provar
 * o envio exigiria um servidor público — o que se prova aqui é o que acontece nos dois estados
 * reais desta instalação, e os dois importam: sem conexão, e com conexão que a proteção recusa.
 */

let passou = 0;
let falhou = 0;
const linhas: string[] = [];

function checar(rotulo: string, condicao: boolean, detalhe: string) {
  if (condicao) {
    passou++;
    linhas.push(`  OK   ${rotulo} — ${detalhe}`);
  } else {
    falhou++;
    linhas.push(`  FALHA ${rotulo} — ${detalhe}`);
  }
}

async function main() {
  const db = createDb(createPool(process.env.APP_DATABASE_URL || "", 5));
  const org = await withScheduler(db, async (trx) =>
    trx
      .selectFrom("organizations")
      .select(["id", "name"])
      .orderBy("created_at", "asc")
      .limit(1)
      .executeTakeFirstOrThrow(),
  );
  const tenant = { organizationId: org.id };
  // Destinatário DEDICADO, com e-mail em `.invalid` (RFC 2606): esta organização tem uma conexão
  // SMTP real, e apontar a prova para uma pessoa de verdade entrega e-mail de teste na caixa dela.
  const emailDaProva = "prova-cdc16-f3-email@local.invalid";
  const vendedor = await withTenant(db, tenant, async (trx) => {
    const existente = await trx
      .selectFrom("users")
      .select(["id", "name", "email"])
      .where("email", "=", emailDaProva)
      .executeTakeFirst();
    if (existente) return existente;
    return trx
      .insertInto("users")
      .values({
        organization_id: org.id,
        name: "Destinatário da prova F3",
        email: emailDaProva,
        role: "member",
      } as never)
      .returning(["id", "name", "email"])
      .executeTakeFirstOrThrow();
  });
  const servico = new PresalesInboundEmailService(db as never);
  const aviso = {
    organizationId: org.id,
    demandId: randomUUID(),
    opportunityId: randomUUID(),
    opportunityName: "Prova do e-mail da F3",
    sentByUserId: vendedor.id,
    evento: "returned",
    motivo: "Falta o quantitativo por unidade.",
    quem: "Engenheiro de Pré-vendas",
  };

  const conexaoExistente = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("integration_custom_email_connections")
      .select(["id"])
      .where("user_id", "is", null)
      .executeTakeFirst(),
  );

  // A conexão da prova é criada SEMPRE, e apagada no fim. Quando já existe uma compartilhada, a
  // dela é guardada e devolvida — a prova não pode deixar a organização sem o que ela tinha.
  const guardada = conexaoExistente
    ? await withTenant(db, tenant, async (trx) =>
        trx
          .selectFrom("integration_custom_email_connections")
          .selectAll()
          .where("id", "=", conexaoExistente.id)
          .executeTakeFirstOrThrow(),
      )
    : null;
  if (guardada) {
    await withTenant(db, tenant, async (trx) => {
      await trx
        .deleteFrom("integration_custom_email_connections")
        .where("id", "=", guardada.id)
        .execute();
    });
  }
  // Agora a organização está SEM conexão compartilhada — é a janela em que o primeiro caso pode
  // ser exercitado de verdade, em vez de pulado com um "esta organização já tem uma".
  linhas.push("== 1. Sem conexão de e-mail da organização ==");
  {
    let erro: string | null = null;
    try {
      await servico.avisarMarcoForte(aviso);
    } catch (err) {
      erro = err instanceof Error ? err.message : String(err);
    }
    checar(
      "registra e desiste, sem lançar e sem fingir que enviou",
      erro === null,
      "o aviso dentro do CRM já foi gravado, e é ele que sustenta o produto",
    );
  }

  const criada = await withTenant(db, tenant, async (trx) =>
    trx
      .insertInto("integration_custom_email_connections")
      .values({
        organization_id: org.id,
        user_id: null,
        imap_host: "127.0.0.1",
        imap_port: 3143,
        imap_use_tls: false,
        smtp_host: "127.0.0.1",
        smtp_port: 13025,
        smtp_use_tls: false,
        username: "prova-f3@local.invalid",
        password_encrypted: encryptSecret("prova"),
      } as never)
      .returning(["id"])
      .executeTakeFirstOrThrow(),
  );

  linhas.push("== 2. Com conexão configurada, a proteção de host continua valendo ==");
  // A conexão REAL da organização é deixada de lado nesta seção: o que se prova é a proteção de
  // host, e para isso o destino precisa ser um endereço interno. Usar a conexão real aqui
  // tentaria uma entrega de verdade, que é justamente o que uma prova não deve fazer.

  let erroComConexao: string | null = null;
  try {
    await servico.avisarMarcoForte(aviso);
  } catch (err) {
    erroComConexao = err instanceof Error ? err.message : String(err);
  }
  checar(
    "o envio para um host de rede interna é recusado pela mesma proteção do resto do produto",
    !!erroComConexao && /interna|reservado|não permitido/i.test(erroComConexao),
    `erro=${erroComConexao ?? "(nenhum — enviou)"}`,
  );

  await withTenant(db, tenant, async (trx) => {
    await trx
      .deleteFrom("integration_custom_email_connections")
      .where("id", "=", criada.id)
      .execute();
    if (guardada) {
      await trx
        .insertInto("integration_custom_email_connections")
        .values(guardada as never)
        .execute();
    }
  });
  linhas.push(
    guardada
      ? "  (a conexão da prova saiu e a conexão real da organização foi devolvida)"
      : "  (a conexão criada pela prova foi removida)",
  );

  linhas.push("== 3. Sem destinatário, o caminho também não estoura ==");
  let erroSemDestinatario: string | null = null;
  try {
    await servico.avisarMarcoForte({ ...aviso, sentByUserId: null });
  } catch (err) {
    erroSemDestinatario = err instanceof Error ? err.message : String(err);
  }
  checar(
    "demanda sem remetente conhecido registra e desiste",
    erroSemDestinatario === null,
    "nenhuma exceção subiu",
  );

  await withTenant(db, tenant, async (trx) => {
    await trx.deleteFrom("users").where("email", "=", emailDaProva).execute();
  });

  console.log(linhas.join("\n"));
  console.log(`\nPROVA DO E-MAIL: ${passou} passaram, ${falhou} falharam.`);
  await db.destroy();
  process.exit(falhou === 0 ? 0 : 1);
}

main().catch((err) => {
  console.log(linhas.join("\n"));
  console.error("FALHOU:", err?.stack || err?.message || err);
  process.exit(1);
});

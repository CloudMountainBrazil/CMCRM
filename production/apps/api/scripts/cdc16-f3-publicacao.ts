import "dotenv/config";
import { createHash, randomUUID } from "node:crypto";
import { NestFactory } from "@nestjs/core";
import { createDb, createPool, withScheduler, withTenant } from "db";
import { putObject } from "../../../infra/temporal/src/storage/filesystem-storage.js";
import { AppModule } from "../src/app.module.js";
import { PresalesService, enderecoDeRetorno } from "../src/modules/presales/presales.service.js";

/**
 * F3, publicação — a prova de que a configuração pegou.
 *
 * Um envio REAL pelo `PresalesService` de produção, para o PreSales **publicado**, com o objetivo
 * de conferir uma coisa que só existe depois da configuração: o `crm_callback_base_url` viajando
 * no envelope. Sem ele o outro lado registra estado local e não tem para onde contar — era o item
 * que a F3 fechou e que só passa a VALER quando a instalação declara o próprio endereço.
 *
 * Deixa a demanda de pé no outro lado de propósito: a segunda metade da prova é assumi-la lá e
 * ver o marco voltar sozinho. A limpeza acontece no fim, dos dois lados.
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

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const db = createDb(createPool(process.env.APP_DATABASE_URL || "", 5));
  const storageRoot = process.env.FILESYSTEM_STORAGE_ROOT!;

  linhas.push(`(presales=${process.env.PRESALES_BASE_URL}, retorno=${enderecoDeRetorno()})`);
  checar(
    "a instalação declara o próprio endereço de retorno",
    enderecoDeRetorno().length > 0,
    enderecoDeRetorno() || "(vazio — CRM_PUBLIC_BASE_URL ausente)",
  );

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] });
  const presales = app.get(PresalesService);

  const estado = await presales.status();
  checar(
    "o par está integrado",
    estado.integrado,
    `motivo=${estado.motivo ?? "-"} fila=${estado.queueEnabled}`,
  );

  const org = await withScheduler(db, (t) =>
    t
      .selectFrom("organizations")
      .select(["id", "name"])
      .orderBy("created_at", "asc")
      .limit(1)
      .executeTakeFirstOrThrow(),
  );
  const tenant = { organizationId: org.id };
  const sufixo = randomUUID().slice(0, 8);
  const texto = `EDITAL ${sufixo}\n\nObjeto: prova da publicação da F3.\nPrazo: 30/09/2026.\n`;
  const conteudo = Buffer.from(texto, "utf-8");
  const sha256 = createHash("sha256").update(conteudo).digest("hex");
  const storageKey = `cdc16-f3-pub/${sufixo}.txt`;
  await putObject(storageRoot, {
    organizationId: org.id,
    key: storageKey,
    data: conteudo,
    declaredMimeType: "text/plain",
  });

  const criado = await withTenant(db, tenant, async (trx) => {
    const pipeline = await trx
      .selectFrom("pipelines")
      .select(["id"])
      .limit(1)
      .executeTakeFirstOrThrow();
    const stage = await trx
      .selectFrom("stages")
      .select(["id", "name"])
      .where("pipeline_id", "=", pipeline.id)
      .orderBy("stage_order", "asc")
      .limit(1)
      .executeTakeFirstOrThrow();
    const empresa = await trx
      .insertInto("companies")
      .values({
        organization_id: org.id,
        name: `Publicação F3 ${sufixo}`,
        tax_id: "11222333000144",
        sector: "Indústria",
        type: "prospect",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const oportunidade = await trx
      .insertInto("opportunities")
      .values({
        organization_id: org.id,
        name: `Publicação da F3 ${sufixo}`,
        company_id: empresa.id,
        pipeline_id: pipeline.id,
        stage_id: stage.id,
        value: "100000",
        currency: "BRL",
        origin: "edital",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const documento = await trx
      .insertInto("documents")
      .values({
        organization_id: org.id,
        company_id: empresa.id,
        opportunity_id: oportunidade.id,
        file_name: `edital-${sufixo}.txt`,
        storage_key: storageKey,
        declared_mime_type: "text/plain",
        detected_mime_type: "text/plain",
        size_bytes: conteudo.length,
        checksum_sha256: sha256,
        status: "processado",
        scan_verdict: "clean",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    await trx
      .insertInto("document_chunks")
      .values({
        organization_id: org.id,
        document_id: documento.id,
        chunk_index: 0,
        page: 1,
        start_offset: 0,
        end_offset: conteudo.length,
        text: texto,
        embedding_model: "prova",
        embedding: `[${new Array(1536).fill(0).join(",")}]` as never,
      })
      .execute();
    // Remetente dedicado, com endereço em `.invalid`: marco forte manda e-mail, e esta
    // organização tem servidor de correio real configurado.
    const email = "prova-cdc16-f3-pub@local.invalid";
    const existente = await trx
      .selectFrom("users")
      .select(["id", "name"])
      .where("email", "=", email)
      .executeTakeFirst();
    const vendedor =
      existente ??
      (await trx
        .insertInto("users")
        .values({
          organization_id: org.id,
          name: "Vendedor da publicação F3",
          email,
          role: "member",
        } as never)
        .returning(["id", "name"])
        .executeTakeFirstOrThrow());
    return {
      empresaId: empresa.id,
      oportunidadeId: oportunidade.id,
      documentoId: documento.id,
      vendedor,
    };
  });

  const criada = await presales.criarDemanda(
    tenant,
    "prova-cdc16-f3-pub@local.invalid",
    criado.oportunidadeId,
    {
      sheet: {
        title: `Publicação da F3 ${sufixo}`,
        vertical: "Indústria",
        description:
          "Demanda criada para provar que o endereço de retorno viaja depois da configuração.",
        deadline: "2026-09-30",
        proposal_validity_date: "2026-12-31",
        ai_orientation_mode: "Vendor-neutral",
      },
      objective: "Prova da publicação.",
      documentIds: [criado.documentoId],
    },
  );
  checar("a demanda foi criada pelo serviço real", !!criada.demandRef, `ref=${criada.demandRef}`);

  const envelope = await withTenant(db, tenant, async (trx) => {
    const d = await trx
      .selectFrom("presales_demands")
      .select("envelope")
      .where("id", "=", criada.id)
      .executeTakeFirstOrThrow();
    return d.envelope as { crm_callback_base_url?: string };
  });
  checar(
    "e o envelope leva o endereço de retorno (o campo que a F3 fez nascer)",
    envelope.crm_callback_base_url === enderecoDeRetorno(),
    `no envelope=${envelope.crm_callback_base_url ?? "(ausente)"}`,
  );

  // A entrega é em segundo plano (D10): o worker leva alguns segundos.
  let entregue = false;
  for (let i = 0; i < 40; i++) {
    const linha = await withTenant(db, tenant, (trx) =>
      trx
        .selectFrom("presales_demands")
        .select(["delivery_status", "delivery_error", "remote_status"])
        .where("id", "=", criada.id)
        .executeTakeFirst(),
    );
    if (linha?.delivery_status === "entregue") {
      entregue = true;
      break;
    }
    if (linha?.delivery_status === "falhou") {
      checar("a entrega ao PreSales publicado", false, `erro=${linha.delivery_error}`);
      break;
    }
    await espera(1500);
  }
  if (entregue)
    checar("a entrega ao PreSales publicado aconteceu", true, "delivery_status=entregue");

  console.log(linhas.join("\n"));
  console.log(`\nPUBLICAÇÃO — ENVIO: ${passou} passaram, ${falhou} falharam.`);
  console.log(
    `PONTE demand_ref=${criada.demandRef} demand_id=${criada.id} org=${org.id} empresa=${criado.empresaId} oportunidade=${criado.oportunidadeId} documento=${criado.documentoId}`,
  );
  await app.close();
  await db.destroy();
  process.exit(falhou === 0 ? 0 : 1);
}

main().catch((err) => {
  console.log(linhas.join("\n"));
  console.error("FALHOU:", err?.stack || err?.message || err);
  process.exit(1);
});

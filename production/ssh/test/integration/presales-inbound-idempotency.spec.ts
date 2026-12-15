import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { reservarIdempotencia } from "../../src/modules/presales-inbound/inbound-idempotency.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticPipelineStage,
} from "../helpers/test-db.js";

/**
 * AUD-CMCRM-005 (28/11/2026): `POST /external/presales/v1/opportunities` guardava como resposta
 * concluída o 404 `company_not_found`. Com a chave fixa `opp-<projectId>` o integrador ficava
 * preso: depois de criar a empresa, o mesmo corpo repetia o 404 guardado e o corpo corrigido
 * dava 409 `idempotency_key_reused`. O 404 não grava nada (pré-condição não atendida), então
 * LIBERA a reserva, como o 500 já fazia. Sucesso, hash do corpo, escopo e exclusão concorrente
 * continuam como eram, e os erros que o mapa não provou sem efeito continuam com replay estável.
 */
const par = {} as VerifiedPair;
const ESCOPO = "opportunity_create";

type Resposta = { status: number; corpo: unknown };
type Esperada = { status: number; code?: string };

/**
 * Classifica cada chamada de uma rodada simultânea. Só passam os pares (status, code) listados
 * em `esperadas`; REJEIÇÃO da promessa (exceção do service, que viraria 500 na rota) e resposta
 * fora da lista entram em `inesperadas` e reprovam o teste. Sem exceção: AUD-CMCRM-006.
 */
function classificar(resultados: PromiseSettledResult<Resposta>[], esperadas: Esperada[]) {
  const respostas: Resposta[] = [];
  const inesperadas: string[] = [];
  resultados.forEach((r, i) => {
    if (r.status === "rejected") {
      inesperadas.push(`chamada ${i}: REJEITADA (${String(r.reason)})`);
      return;
    }
    const code = codigoDe(r.value);
    if (esperadas.some((e) => e.status === r.value.status && e.code === code)) {
      respostas.push(r.value);
    } else {
      inesperadas.push(`chamada ${i}: ${r.value.status} ${code ?? "(sem code)"}`);
    }
  });
  return { respostas, inesperadas };
}
function codigoDe(r: Resposta): string | undefined {
  return (r.corpo as { error?: string } | null)?.error;
}

describe("AUD-CMCRM-005: idempotência de /opportunities com erro sem efeito", () => {
  let org: SyntheticOrg;
  let stage: SyntheticPipelineStage;
  let empresaSemente: string;
  let service: PresalesInboundService;
  let seq = 0;

  const novaChave = () => `idem-aud005-${++seq}-${randomUUID().slice(0, 8)}`;
  const linhasDaChave = (organizationId: string, chave: string, scope = ESCOPO) =>
    getMigratorDb()
      .selectFrom("presales_inbound_idempotency")
      .select(["state", "status_code"])
      .where("organization_id", "=", organizationId)
      .where("scope", "=", scope)
      .where("idempotency_key", "=", chave)
      .execute();
  const oportunidadesPeloNome = (nome: string) =>
    getMigratorDb().selectFrom("opportunities").select("id").where("name", "=", nome).execute();

  beforeAll(async () => {
    org = await createSyntheticOrg("aud005-idem");
    await createSyntheticUser(org, "admin@aud005.test", "org_admin");
    stage = await createSyntheticPipelineStage(org);
    empresaSemente = await createSyntheticCompany(org, "Empresa AUD-005");
    // Eligibilidade de organização exige ao menos uma demanda prévia (mesma semente do
    // presales-inbound-create-opportunity.spec).
    const opp = await createSyntheticOpportunity(org, empresaSemente, stage, "Semente AUD-005");
    await getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opp,
        company_id: empresaSemente,
        demand_ref: "semente-aud005",
        sequence: 1,
        idempotency_key: "idem-semente-aud005",
        sent_by_user_id: null,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "semente" } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesInboundModule,
        PresalesModule,
      ],
    }).compile();
    service = moduleRef.get(PresalesInboundService);
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("(a) 404 sem empresa -> cria a empresa -> a MESMA chave com o MESMO corpo dá 201", async () => {
    const chave = novaChave();
    const empresaId = randomUUID();
    const corpo = {
      crm_company_id: empresaId,
      name: `PROJ-A ${chave}`,
      presales_project_id: `p-${chave}`,
    };

    const primeira = await service.criarOportunidade(par, org.id, chave, corpo);
    expect(primeira.status).toBe(404);
    expect((primeira.corpo as { error: string }).error).toBe("company_not_found");
    // Nada guardado: a chave não foi queimada.
    expect(await linhasDaChave(org.id, chave)).toHaveLength(0);

    await getMigratorDb()
      .insertInto("companies")
      .values({ id: empresaId, organization_id: org.id, name: "Empresa criada depois" })
      .execute();

    const segunda = await service.criarOportunidade(par, org.id, chave, corpo);
    expect(segunda.status).toBe(201);
    expect(await oportunidadesPeloNome(corpo.name)).toHaveLength(1);
  });

  it("(b) o corpo corrigido depois da falha liberada passa (antes: 409 idempotency_key_reused)", async () => {
    const chave = novaChave();
    const nome = `PROJ-B ${chave}`;
    const projeto = `p-${chave}`;

    const falha = await service.criarOportunidade(par, org.id, chave, {
      crm_company_id: randomUUID(),
      name: nome,
      presales_project_id: projeto,
    });
    expect(falha.status).toBe(404);

    const corrigido = await service.criarOportunidade(par, org.id, chave, {
      crm_company_id: empresaSemente,
      name: nome,
      presales_project_id: projeto,
    });
    expect(corrigido.status).toBe(201);
    expect(await oportunidadesPeloNome(nome)).toHaveLength(1);
  });

  it("(c) sucesso repetido devolve o MESMO 201 e o MESMO id, sem duplicar", async () => {
    const chave = novaChave();
    const corpo = {
      crm_company_id: empresaSemente,
      name: `PROJ-C ${chave}`,
      presales_project_id: `p-${chave}`,
    };
    const primeira = await service.criarOportunidade(par, org.id, chave, corpo);
    const segunda = await service.criarOportunidade(par, org.id, chave, corpo);
    expect(primeira.status).toBe(201);
    expect(segunda).toEqual(primeira);
    expect(await oportunidadesPeloNome(corpo.name)).toHaveLength(1);
  });

  it("(c2) hash preservado: mesma chave com corpo diferente após sucesso = 409 idempotency_key_reused", async () => {
    const chave = novaChave();
    const nome = `PROJ-C2 ${chave}`;
    const ok = await service.criarOportunidade(par, org.id, chave, {
      crm_company_id: empresaSemente,
      name: nome,
      presales_project_id: `p-${chave}`,
    });
    expect(ok.status).toBe(201);
    const outroCorpo = await service.criarOportunidade(par, org.id, chave, {
      crm_company_id: empresaSemente,
      name: `${nome} outro`,
      presales_project_id: `p-${chave}`,
    });
    expect(outroCorpo.status).toBe(409);
    expect((outroCorpo.corpo as { error: string }).error).toBe("idempotency_key_reused");
    expect(await linhasDaChave(org.id, chave)).toHaveLength(1);
  });

  it("(d) chamadas SIMULTÂNEAS com a mesma chave não duplicam a oportunidade", async () => {
    const chave = novaChave();
    const corpo = {
      crm_company_id: empresaSemente,
      name: `PROJ-D ${chave}`,
      presales_project_id: `p-${chave}`,
    };
    const resultados = await Promise.allSettled(
      Array.from({ length: 12 }, () => service.criarOportunidade(par, org.id, chave, corpo)),
    );
    // Esperado por chamada: 201 (o vencedor e seus replays) ou 409 idempotency_in_progress
    // (exclusão concorrente). Qualquer outra coisa, inclusive rejeição, reprova.
    const { respostas, inesperadas } = classificar(resultados, [
      { status: 201 },
      { status: 409, code: "idempotency_in_progress" },
    ]);
    expect(inesperadas).toEqual([]);
    const criadas = respostas.filter((r) => r.status === 201);
    expect(criadas.length).toBeGreaterThanOrEqual(1);
    // Todo 201 devolvido é o mesmo registro. Comparação estrutural (toEqual): o replay vem de
    // `jsonb`, que reordena as chaves, então JSON.stringify do corpo original e do replay difere.
    for (const r of criadas) expect(r.corpo).toEqual(criadas[0]!.corpo);
    expect(await oportunidadesPeloNome(corpo.name)).toHaveLength(1);
  });

  it("(d2) simultâneas com a empresa ausente: nenhuma oportunidade, e a chave segue livre", async () => {
    const chave = novaChave();
    const corpo = {
      crm_company_id: randomUUID(),
      name: `PROJ-D2 ${chave}`,
      presales_project_id: `p-${chave}`,
    };
    const resultados = await Promise.allSettled(
      Array.from({ length: 12 }, () => service.criarOportunidade(par, org.id, chave, corpo)),
    );
    // Esperado por chamada: 404 company_not_found (quem reservou executou e liberou a chave) ou
    // 409 idempotency_in_progress (chegou com a reserva do outro ainda aberta). Rejeição ou
    // qualquer outro par reprova; e ao menos UM 404 company_not_found tem de ter acontecido.
    const { respostas, inesperadas } = classificar(resultados, [
      { status: 404, code: "company_not_found" },
      { status: 409, code: "idempotency_in_progress" },
    ]);
    expect(inesperadas).toEqual([]);
    expect(respostas.filter((r) => r.status === 404).length).toBeGreaterThanOrEqual(1);
    expect(await oportunidadesPeloNome(corpo.name)).toHaveLength(0);
    expect(await linhasDaChave(org.id, chave)).toHaveLength(0);
  });

  it("(f) simultâneas, mesma chave e CORPOS DIFERENTES: zero rejeição, uma só oportunidade", async () => {
    const chave = novaChave();
    const corpos = ["A", "B"].map((x) => ({
      crm_company_id: empresaSemente,
      name: `PROJ-F${x} ${chave}`,
      presales_project_id: `p-${chave}`,
    }));
    const resultados = await Promise.allSettled(
      Array.from({ length: 12 }, (_, i) =>
        service.criarOportunidade(par, org.id, chave, corpos[i % 2]!),
      ),
    );
    const { respostas, inesperadas } = classificar(resultados, [
      { status: 201 },
      { status: 409, code: "idempotency_in_progress" },
      { status: 409, code: "idempotency_key_reused" },
    ]);
    expect(inesperadas).toEqual([]);
    expect(respostas.some((r) => codigoDe(r) === "idempotency_key_reused")).toBe(true);
    const total =
      (await oportunidadesPeloNome(corpos[0]!.name)).length +
      (await oportunidadesPeloNome(corpos[1]!.name)).length;
    expect(total).toBe(1);
  });

  it("(g) tenants diferentes com a MESMA chave e o mesmo corpo não colidem", async () => {
    const outra = await createSyntheticOrg("aud006-idem");
    try {
      await createSyntheticUser(outra, "admin@aud006.test", "org_admin");
      const stage2 = await createSyntheticPipelineStage(outra);
      const empresa2 = await createSyntheticCompany(outra, "Empresa AUD-006");
      const opp = await createSyntheticOpportunity(outra, empresa2, stage2, "Semente AUD-006");
      await getMigratorDb()
        .insertInto("presales_demands")
        .values({
          organization_id: outra.id,
          opportunity_id: opp,
          company_id: empresa2,
          demand_ref: "semente-aud006",
          sequence: 1,
          idempotency_key: "idem-semente-aud006",
          sent_by_user_id: null,
          sent_at: new Date().toISOString(),
          envelope: JSON.stringify({ opportunity: { name: "semente" } }),
          sheet: JSON.stringify({}),
        } as never)
        .execute();
      const chave = novaChave();
      const corpoDe = (empresa: string) => ({
        crm_company_id: empresa,
        name: `PROJ-G ${chave}`,
        presales_project_id: `p-${chave}`,
      });
      const resultados = await Promise.allSettled([
        service.criarOportunidade(par, org.id, chave, corpoDe(empresaSemente)),
        service.criarOportunidade(par, outra.id, chave, corpoDe(empresa2)),
      ]);
      const { respostas, inesperadas } = classificar(resultados, [{ status: 201 }]);
      expect(inesperadas).toEqual([]);
      expect(respostas).toHaveLength(2);
      expect(await linhasDaChave(org.id, chave)).toHaveLength(1);
      expect(await linhasDaChave(outra.id, chave)).toHaveLength(1);
    } finally {
      await deleteSyntheticOrg(outra.id);
    }
  });

  it("(e) erro que NÃO é liberado (409 event_out_of_order) continua com replay estável", async () => {
    const ref = `ref-aud005-${randomUUID().slice(0, 8)}`;
    const opp = await createSyntheticOpportunity(org, empresaSemente, stage, `Opp ${ref}`);
    await getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opp,
        company_id: empresaSemente,
        demand_ref: ref,
        sequence: 1,
        idempotency_key: `idem-${ref}`,
        sent_by_user_id: null,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "x" } }),
        sheet: JSON.stringify({}),
        remote_status: "completed",
      } as never)
      .execute();

    const chave = novaChave();
    const evento = {
      event: "reassigned",
      occurred_at: new Date().toISOString(),
      actor: { name: "Fulano" },
    };
    const primeira = await service.registrarEvento(par, ref, chave, evento);
    expect(primeira.status).toBe(409);
    expect((primeira.corpo as { error: string }).error).toBe("event_out_of_order");

    // A demanda muda de estado; o replay segue sendo o MESMO 409 guardado.
    await getMigratorDb()
      .updateTable("presales_demands")
      .set({ remote_status: "assigned" } as never)
      .where("demand_ref", "=", ref)
      .execute();
    const replay = await service.registrarEvento(par, ref, chave, evento);
    expect(replay).toEqual(primeira);
    const linhas = await linhasDaChave(org.id, chave, "demand_event");
    expect(linhas).toEqual([{ state: "concluida", status_code: 409 }]);
  });
  it("(h) reserva abandonada: duas retentativas simultâneas, só uma reassume (piloto 15/12)", async () => {
    const chave = novaChave();
    const hash = "h".repeat(64);
    const db = getMigratorDb();
    await db
      .insertInto("presales_inbound_idempotency")
      .values({
        organization_id: org.id,
        scope: ESCOPO,
        idempotency_key: chave,
        request_hash: hash,
        state: "em_execucao",
        created_at: new Date(Date.now() - 10 * 60_000).toISOString(),
      } as never)
      .execute();
    const tentar = () =>
      db.transaction().execute((trx) => reservarIdempotencia(trx, org.id, ESCOPO, chave, hash));
    const resultados = await Promise.all([tentar(), tentar(), tentar()]);
    const tipos = resultados.map((r) => r.tipo).sort();
    expect(tipos).toEqual(["em_execucao", "em_execucao", "reservada"]);
  });
});

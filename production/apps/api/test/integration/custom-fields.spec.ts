import { BadRequestException, NotFoundException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CustomFieldDefinitionsService } from "../../src/modules/custom-fields/custom-field-definitions.service.js";
import { CustomFieldValuesService } from "../../src/modules/custom-fields/custom-field-values.service.js";
import { resolveCustomFieldListFilterIds } from "../../src/modules/custom-fields/custom-field-filter.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
  withTenant,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * U-CRMB-22 onda 1 (CMCRM-050, D-CAMPOS-CRM, dono 09/11/2026). Serviços instanciados direto
 * com `getAppDb()` (role `cmcrm_app`, RLS forçado) — mesmo caminho de produção de
 * `tenant-isolation.spec.ts`: provar isolamento por um filtro de `WHERE` na aplicação não
 * provaria nada sobre a RLS real das migrations 0110-0112.
 *
 * U-CRMB-22-VISIBILIDADE (09/11/2026): `CustomFieldValuesService` passou a depender de
 * `OpportunitiesService`/`LeadsService` para reusar o recorte de visibilidade deles — este
 * arquivo só exercita `entityType: "company"` (sem recorte, ver `custom-fields.module.ts`),
 * então as duas dependências entram como stub (`null as never`/`presalesMudo`), mesmo atalho
 * já usado por `opportunity-products.spec.ts`/`ai-actions-undo.spec.ts`: nenhum destes testes
 * toca `resolveScopeCondition`/`ValueTrailService`/`PresalesService`.
 */
describe("custom-fields (U-CRMB-22 onda 1)", () => {
  let orgA: SyntheticOrg;
  let orgB: SyntheticOrg;
  let userA: SyntheticUser;
  let userB: SyntheticUser;
  let companyA: string;
  let companyB: string;
  let definitions: CustomFieldDefinitionsService;
  let values: CustomFieldValuesService;

  beforeAll(async () => {
    orgA = await createSyntheticOrg("qaf3-cf-a");
    orgB = await createSyntheticOrg("qaf3-cf-b");
    userA = await createSyntheticUser(orgA, "admin@qaf3-cf-a.test", "org_admin");
    userB = await createSyntheticUser(orgB, "admin@qaf3-cf-b.test", "org_admin");
    companyA = await createSyntheticCompany(orgA, "Empresa A (QA F3 campo personalizado)");
    companyB = await createSyntheticCompany(orgB, "Empresa B (QA F3 campo personalizado)");

    const db = getAppDb();
    definitions = new CustomFieldDefinitionsService(db);
    const presalesMudo = { avisarMudancaDaOportunidade: async () => undefined } as never;
    const opportunities = new OpportunitiesService(db, null as never, presalesMudo);
    const leads = new LeadsService(db, opportunities, null as never);
    values = new CustomFieldValuesService(db, opportunities, leads);
  });

  afterAll(async () => {
    await deleteSyntheticOrg(orgA.id);
    await deleteSyntheticOrg(orgB.id);
    await closeTestDbConnections();
  });

  it("RLS: organização B não lê nem grava definição/valor da organização A", async () => {
    const def = await definitions.create(tenantOf(orgA, userA), {
      entityType: "company",
      key: "segmento_interno",
      label: "Segmento interno",
      fieldType: "text",
    });

    await expect(definitions.findById(tenantOf(orgB, userB), def.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const listB = await definitions.list(tenantOf(orgB, userB), "company");
    expect(listB.map((d) => d.id)).not.toContain(def.id);

    // organização B não consegue gravar valor nem no PRÓPRIO registro (definição não é dela).
    await expect(
      values.setValue(tenantOf(orgB, userB), userB.email, "company", companyB, def.id, "x"),
    ).rejects.toBeInstanceOf(NotFoundException);

    // organização A não consegue gravar valor num registro que não é dela, mesmo com a
    // definição certa (RLS escopa a checagem de existência do registro-alvo).
    await expect(
      values.setValue(tenantOf(orgA, userA), userA.email, "company", companyB, def.id, "x"),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it("valor de tipo errado é rejeitado com 400", async () => {
    const def = await definitions.create(tenantOf(orgA, userA), {
      entityType: "company",
      key: "headcount_estimado",
      label: "Headcount estimado",
      fieldType: "number",
    });

    await expect(
      values.setValue(tenantOf(orgA, userA), userA.email, "company", companyA, def.id, "quarenta"),
    ).rejects.toBeInstanceOf(BadRequestException);

    await values.setValue(tenantOf(orgA, userA), userA.email, "company", companyA, def.id, "42");
    const current = await values.listForEntity(
      tenantOf(orgA, userA),
      userA.email,
      "company",
      companyA,
    );
    expect(current.find((v) => v.fieldDefinitionId === def.id)?.value).toBe(42);
  });

  /**
   * U-CRMB-22-RESSALVAS-GANCHOS item (3) (dono 09/11/2026). Antes desta correção,
   * `coerceCustomFieldValue` para `fieldType = "text"` só fazia `String(rawValue)` — um
   * objeto/array (payload malformado; o DTO só confere `@IsObject()` no RECORD externo,
   * nunca em cada valor) virava `"[object Object]"`/`"1,2"` gravado como se fosse texto
   * real. Reverter o `typeof rawValue === "object"` em `custom-field-write.ts` faz este
   * teste falhar (o valor abaixo apareceria como `"[object Object]"`, nunca rejeitado).
   */
  it("U-CRMB-22-RESSALVAS-GANCHOS (3): valor objeto/array em campo de texto é 400, nunca '[object Object]'", async () => {
    const def = await definitions.create(tenantOf(orgA, userA), {
      entityType: "company",
      key: "observacao_texto",
      label: "Observação (texto)",
      fieldType: "text",
    });

    await expect(
      values.setValue(tenantOf(orgA, userA), userA.email, "company", companyA, def.id, {
        foo: "bar",
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      values.setValue(tenantOf(orgA, userA), userA.email, "company", companyA, def.id, [
        1, 2,
      ] as never),
    ).rejects.toBeInstanceOf(BadRequestException);

    const current = await values.listForEntity(
      tenantOf(orgA, userA),
      userA.email,
      "company",
      companyA,
    );
    expect(current.find((v) => v.fieldDefinitionId === def.id)?.value ?? null).not.toBe(
      "[object Object]",
    );
  });

  /**
   * U-CRMB-22-RESSALVA-NULL (dono agent-master, 09/11/2026). Ressalva sobre a correção acima:
   * `typeof null === "object"` em JS — se o guard de objeto/array do item (3) também recusasse
   * `null`, LIMPAR um campo de texto NÃO obrigatório (ação normal, não regressão) viraria 400.
   * Medido: nenhum chamador de `coerceCustomFieldValue` passa `null` adiante — `setValue`
   * (`custom-field-values.service.ts:246-263`) intercepta `rawValue === null` ANTES de chamar
   * `coerceValue`, apaga a linha e retorna; `setManyCustomFieldsOnCreate`
   * (`custom-field-write.ts:271-276`) intercepta `raw === null` do mesmo jeito; o import CSV
   * (`coerceMany`, chamado por `setManyFromImport`/`previewImportValues`) só itera chaves com
   * `rawValuesByKey[key]?.trim()` truthy, nunca `null` (tipo da coluna é `string`); o executor
   * da automação (`executePreencherCampo`, `infra/temporal/src/automations/actions.ts:162-194`)
   * nem chama `coerceCustomFieldValue` — grava direto as colunas já coagidas no payload salvo
   * em `validatePreencherCampoPayload`/`coercePreencherCampoValue`
   * (`automation-rules.service.ts:145-186`), que é uma implementação PRÓPRIA e separada, sem o
   * guard de objeto. Logo: sem regressão para corrigir em `coerceCustomFieldValue` — este teste
   * TRAVA o comportamento (limpar continua aceito), não reproduz um defeito.
   */
  it("U-CRMB-22-RESSALVA-NULL: limpar (null) campo de texto NÃO obrigatório é aceito e o valor some", async () => {
    const def = await definitions.create(tenantOf(orgA, userA), {
      entityType: "company",
      key: "observacao_opcional",
      label: "Observação (opcional)",
      fieldType: "text",
    });

    await values.setValue(
      tenantOf(orgA, userA),
      userA.email,
      "company",
      companyA,
      def.id,
      "valor temporário",
    );
    const beforeClear = await values.listForEntity(
      tenantOf(orgA, userA),
      userA.email,
      "company",
      companyA,
    );
    expect(beforeClear.find((v) => v.fieldDefinitionId === def.id)?.value).toBe("valor temporário");

    await values.setValue(tenantOf(orgA, userA), userA.email, "company", companyA, def.id, null);
    const afterClear = await values.listForEntity(
      tenantOf(orgA, userA),
      userA.email,
      "company",
      companyA,
    );
    expect(afterClear.find((v) => v.fieldDefinitionId === def.id)?.value ?? null).toBeNull();
  });

  /**
   * U-CRMB-22-RESSALVAS-GANCHOS item (2) (dono 09/11/2026). `customFieldId` chega de
   * `?customFieldId=` por HTTP sem validação de formato — um valor que não é UUID batia
   * direto em `.where("id", "=", customFieldId)`, o Postgres recusava o CAST
   * (`invalid input syntax for type uuid`) e isso virava 500 (`AllExceptionsFilter`, erro
   * de driver nunca é `HttpException`), não os 400 em pt-BR que o resto do módulo garante.
   * Reverter a validação de formato em `resolveCustomFieldListFilterIds` faz este teste
   * falhar (a chamada rejeitaria com um erro do driver, não `BadRequestException`).
   */
  it("U-CRMB-22-RESSALVAS-GANCHOS (2): customFieldId malformado no filtro de lista é 400, nunca 500", async () => {
    await expect(
      withTenant(getAppDb(), tenantOf(orgA, userA), (trx) =>
        resolveCustomFieldListFilterIds(trx, orgA.id, "company", "não-é-um-uuid", "qualquer valor"),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("campo obrigatório ausente é rejeitado com 400", async () => {
    const def = await definitions.create(tenantOf(orgA, userA), {
      entityType: "company",
      key: "responsavel_juridico",
      label: "Responsável jurídico",
      fieldType: "text",
      required: true,
    });

    await expect(
      values.setValue(tenantOf(orgA, userA), userA.email, "company", companyA, def.id, null),
    ).rejects.toBeInstanceOf(BadRequestException);

    await values.setValue(
      tenantOf(orgA, userA),
      userA.email,
      "company",
      companyA,
      def.id,
      "Dra. Souza",
    );
    // obrigatório também bloqueia LIMPAR um valor já gravado.
    await expect(
      values.setValue(tenantOf(orgA, userA), userA.email, "company", companyA, def.id, null),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("seleção única: opção inválida é rejeitada; soft delete da opção preserva o valor já escolhido", async () => {
    const def = await definitions.create(tenantOf(orgA, userA), {
      entityType: "company",
      key: "porte_interno",
      label: "Porte (classificação interna)",
      fieldType: "select",
      options: ["Pequeno", "Médio", "Grande"],
    });

    await expect(
      values.setValue(tenantOf(orgA, userA), userA.email, "company", companyA, def.id, "Gigante"),
    ).rejects.toBeInstanceOf(BadRequestException);

    await values.setValue(tenantOf(orgA, userA), userA.email, "company", companyA, def.id, "médio");
    const beforeRemoveOptions = await definitions.findById(tenantOf(orgA, userA), def.id);
    expect(beforeRemoveOptions.options.map((o) => o.label)).toEqual(["Pequeno", "Médio", "Grande"]);

    // remove a opção "Médio" do conjunto (update com options sem ela) — soft delete, não DELETE.
    await definitions.update(tenantOf(orgA, userA), def.id, { options: ["Pequeno", "Grande"] });
    const afterRemoveOptions = await definitions.findById(tenantOf(orgA, userA), def.id);
    expect(afterRemoveOptions.options.map((o) => o.label)).toEqual(["Pequeno", "Grande"]);

    // o valor já gravado (apontando para a opção soft-deleted) continua legível, com o
    // label ORIGINAL da opção (match na gravação foi case-insensitive, a leitura devolve
    // o label como cadastrado, não o que foi digitado).
    const current = await values.listForEntity(
      tenantOf(orgA, userA),
      userA.email,
      "company",
      companyA,
    );
    expect(current.find((v) => v.fieldDefinitionId === def.id)?.value).toBe("Médio");
  });

  it("soft delete da definição preserva o valor histórico e some da lista ativa", async () => {
    const def = await definitions.create(tenantOf(orgA, userA), {
      entityType: "company",
      key: "observacao_temporaria",
      label: "Observação temporária",
      fieldType: "text",
    });
    await values.setValue(
      tenantOf(orgA, userA),
      userA.email,
      "company",
      companyA,
      def.id,
      "revisar em 2027",
    );

    await definitions.remove(tenantOf(orgA, userA), def.id);

    const active = await definitions.list(tenantOf(orgA, userA), "company");
    expect(active.map((d) => d.id)).not.toContain(def.id);

    const current = await values.listForEntity(
      tenantOf(orgA, userA),
      userA.email,
      "company",
      companyA,
    );
    const historical = current.find((v) => v.fieldDefinitionId === def.id);
    expect(historical?.value).toBe("revisar em 2027");
    expect(historical?.definitionDeleted).toBe(true);
  });

  it("import CSV de Empresas (coluna custom:<key>) grava o valor no mesmo trx do insert", async () => {
    const def = await definitions.create(tenantOf(orgA, userA), {
      entityType: "company",
      key: "prioridade_importacao",
      label: "Prioridade de importação",
      fieldType: "number",
    });

    const db = getAppDb();
    const importedCompanyId = await withTenant(db, tenantOf(orgA, userA), async (trx) => {
      const inserted = await trx
        .insertInto("companies")
        .values({
          organization_id: orgA.id,
          name: "Empresa importada via CSV (QA F3)",
          origin: "import-csv",
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      // Mesma chamada que `CompaniesService.importCsv` faz depois do insert — é o ponto real
      // de integração que esta unidade acrescentou.
      const { errors } = await values.setManyFromImport(trx, orgA.id, "company", inserted.id, {
        prioridade_importacao: "7",
      });
      expect(errors).toEqual([]);
      return inserted.id;
    });

    const current = await values.listForEntity(
      tenantOf(orgA, userA),
      userA.email,
      "company",
      importedCompanyId,
    );
    expect(current.find((v) => v.fieldDefinitionId === def.id)?.value).toBe(7);
  });
});

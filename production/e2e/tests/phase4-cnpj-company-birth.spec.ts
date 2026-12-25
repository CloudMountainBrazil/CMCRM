import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { primeiroAcesso } from "./helpers/login.js";
import { obterAccessToken } from "./helpers/sessao.js";

/**
 * **Fase 4 do doc 19 — "Empresa por CNPJ"**, provada contra a Receita Federal de verdade
 * (BrasilAPI, gratuita) e contra o produto real: nada mockado, na mesma disciplina do resto
 * da suíte.
 *
 * ### Os onze CNPJs reais desta fase
 *
 * Todos consultados de verdade ao montar a fase, e escolhidos porque cada um prova uma
 * regra diferente do entregável 3 — não porque "são empresas conhecidas":
 *
 * | CNPJ | O que ele prova |
 * |---|---|
 * | `02.914.460/0001-50` SEARA ALIMENTOS | sócio pessoa jurídica NACIONAL → grupo pela holding |
 * | `46.294.688/0001-60` SEARA HOLDING | sócio no EXTERIOR (JBS Luxembourg) → **não** cria grupo |
 * | `02.914.460/0002-31` (BAIXADA) | mesma raiz → mesma empresa, e situação sinalizada |
 * | `02.914.460/0003-12` | mesma raiz |
 * | `02.914.460/0004-01` | mesma raiz |
 * | `02.914.460/0005-84` (BAIXADA) | mesma raiz + segunda situação sinalizada |
 * | `02.914.460/0006-65` | mesma raiz |
 * | `02.914.460/0007-46` | mesma raiz |
 * | `33.000.167/0001-01` PETROBRAS | razão social é o nome; fantasia "PETROBRAS - EDISE" é apelido |
 * | `47.960.950/0001-21` MAGAZINE LUIZA | enriquecimento de uma S.A. sem holding no QSA |
 * | `06.947.283/0001-60` GOOGLE INTERNATIONAL | pessoa jurídica estrangeira registrada aqui |
 *
 * Mais os **dois casos de erro** exigidos: dígito verificador inválido
 * (`33.000.167/0001-02`) e CNPJ inexistente com dígito VÁLIDO (`99.999.999/0001-91` — 404
 * real da Receita; um CNPJ com dígito errado nem chegaria a ser consultado, então os dois
 * casos precisam ser distintos para provarem coisas distintas).
 *
 * ### Por que a maior parte roda pela API e não pela tela
 * As regras são onze consultas reais à Receita. Levar cada uma pela interface seria onze
 * logins e onze formulários para provar a mesma coisa que uma chamada prova, com o tempo da
 * suíte pagando por isso. A tela é exercitada onde ela é o assunto: prévia, painel de
 * vínculo, nome/apelido, dígito inválido e o cartão CNPJ pelo `FileDropzone`.
 */

const DIR = path.dirname(fileURLToPath(import.meta.url));
const CARTAO_CNPJ_PDF = path.join(DIR, "..", "fixtures", "cartao-cnpj-seara.pdf");

const SEARA = "02.914.460/0001-50";
const SEARA_HOLDING = "46.294.688/0001-60";
const SEARA_FILIAIS = [
  { cnpj: "02.914.460/0002-31", situacao: "BAIXADA" },
  { cnpj: "02.914.460/0003-12", situacao: "ATIVA" },
  { cnpj: "02.914.460/0004-01", situacao: "ATIVA" },
  { cnpj: "02.914.460/0005-84", situacao: "BAIXADA" },
  { cnpj: "02.914.460/0006-65", situacao: "ATIVA" },
  { cnpj: "02.914.460/0007-46", situacao: "ATIVA" },
];
const PETROBRAS = "33.000.167/0001-01";
const MAGAZINE_LUIZA = "47.960.950/0001-21";
const GOOGLE_INTERNATIONAL = "06.947.283/0001-60";
const CNPJ_DIGITO_INVALIDO = "33.000.167/0001-02";
const CNPJ_INEXISTENTE = "99.999.999/0001-91";

const stamp = Date.now();
const adminEmail = `admin@fase4cnpj-e2e-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase4 CNPJ E2E ${stamp}`;
const apiBase = process.env.CMCRM_API_URL_BASE ?? "https://192.168.3.197:3000/api";

interface AnaliseDto {
  verdict: string;
  explanation: string;
  enrichment: {
    legalName: string | null;
    tradeName: string | null;
    registrationStatus: string | null;
    branchType: string | null;
    partners: { name: string; document: string | null; kind: string; country: string | null }[];
  };
  holding: { partnerRoot: string; cnpjMatriz: string; legalName: string | null } | null;
  sameRootCompanies: { name: string }[];
  foreignPartners: { name: string; country: string | null }[];
}

async function analisar(request: APIRequestContext, token: string, cnpj: string) {
  const response = await request.post(`${apiBase}/companies/cnpj-analysis`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { cnpj },
  });
  return { response, body: (await response.json()) as AnaliseDto };
}

async function tokenDaSessao(page: Page): Promise<string> {
  const token = await obterAccessToken(page);
  expect(token, "sessão real precisa ter token no sessionStorage").toBeTruthy();
  return token!;
}

test("empresa nasce completa a partir do CNPJ, e o grupo econômico só nasce quando o dado público prova", async ({
  page,
}) => {
  test.setTimeout(300_000);

  // --- instalação real, para a fase rodar num tenant limpo (as regras comparam com o que já
  // está cadastrado, então um tenant sujo tornaria o resultado dependente de execuções antigas)
  await page.goto("/setup/welcome");
  await page.getByRole("button", { name: "Começar" }).click();
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.locator("#admin-nome").fill("Admin Fase4 CNPJ");
  await page.locator("#admin-email").fill(adminEmail);
  await page.locator("#admin-senha").fill(adminPassword);
  await page.locator("#admin-confirmar").fill(adminPassword);
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.locator("#org-nome").fill(orgDisplayName);
  /**
   * A tela de organização exige razão social, e ela vem do enriquecimento real — este é o
   * mesmo campo (`CnpjEnrichmentField`) que a fase reformou, exercitado no wizard de Setup,
   * que é o outro cadastro real onde ele vive.
   */
  await page.locator("#org-cnpj").fill(MAGAZINE_LUIZA);
  await page.locator("#org-cnpj").blur();
  await expect(page.locator("#org-razao")).toHaveValue("MAGAZINE LUIZA S/A", {
    timeout: 20_000,
  });
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.locator('input[placeholder="Nome da equipe"]').fill("Equipe Fase4 CNPJ");
  await page.getByRole("button", { name: "Concluir instalação" }).click();
  await page.waitForURL(/\/login$/);

  // Login com UMA submissão (doc 19 §5.2.10): os dois campos ficam no mesmo formulário.
  await primeiroAcesso(page, adminEmail, adminPassword);

  const token = await tokenDaSessao(page);

  // ======================================================================================
  // 1. Erros: dígito inválido nunca chega a consultar; inexistente é 404 real da Receita
  // ======================================================================================
  const digitoInvalido = await page.request.post(`${apiBase}/companies/cnpj-analysis`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { cnpj: CNPJ_DIGITO_INVALIDO },
  });
  expect(digitoInvalido.status()).toBe(400);
  expect(JSON.stringify(await digitoInvalido.json())).toContain("dígito verificador");

  const inexistente = await page.request.post(`${apiBase}/companies/cnpj-analysis`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { cnpj: CNPJ_INEXISTENTE },
  });
  expect(inexistente.status()).toBe(404);

  // ======================================================================================
  // 2. Regra: sócio pessoa jurídica NACIONAL cria o grupo com a holding como cabeça
  // ======================================================================================
  const seara = await analisar(page.request, token, SEARA);
  expect(seara.response.ok()).toBeTruthy();
  expect(seara.body.enrichment.legalName).toBe("SEARA ALIMENTOS LTDA");
  expect(seara.body.verdict).toBe("grupo-por-holding");
  // O achado A03 inteiro numa asserção: o QSA entrega a RAIZ, e o CNPJ da matriz é montado.
  expect(seara.body.holding?.partnerRoot).toBe("46294688");
  expect(seara.body.holding?.cnpjMatriz).toBe("46294688000160");
  expect(seara.body.holding?.legalName).toBe("SEARA HOLDING LTDA");

  // ======================================================================================
  // 3. Regra: sócio no EXTERIOR não cria grupo (achado A04)
  // ======================================================================================
  const holding = await analisar(page.request, token, SEARA_HOLDING);
  expect(holding.body.enrichment.legalName).toBe("SEARA HOLDING LTDA");
  expect(holding.body.verdict).toBe("sem-grupo-socio-exterior");
  expect(holding.body.holding).toBeNull();
  expect(holding.body.foreignPartners.map((p) => p.country)).toContain("LUXEMBURGO");
  // A prova do A04: o sócio do exterior tem o MESMO formato de 8 dígitos de uma raiz nacional.
  const socioExterior = holding.body.enrichment.partners.find(
    (p) => p.kind === "pessoa-juridica-exterior",
  );
  expect(socioExterior?.document).toHaveLength(8);

  // ======================================================================================
  // 4. Regra: razão social é o nome, fantasia é o apelido (o caso Petrobras)
  // ======================================================================================
  const petrobras = await analisar(page.request, token, PETROBRAS);
  expect(petrobras.body.enrichment.legalName).toBe("PETROLEO BRASILEIRO S A PETROBRAS");
  expect(petrobras.body.enrichment.tradeName).toBe("PETROBRAS - EDISE");
  expect(petrobras.body.enrichment.branchType).toBe("matriz");

  // Duas S.A. sem holding no quadro público — o motivo de a Fase 9 existir (D04).
  const magalu = await analisar(page.request, token, MAGAZINE_LUIZA);
  expect(magalu.body.enrichment.legalName).toBe("MAGAZINE LUIZA S/A");
  expect(magalu.body.verdict).not.toBe("grupo-por-holding");

  const google = await analisar(page.request, token, GOOGLE_INTERNATIONAL);
  expect(google.body.enrichment.legalName).toBe("GOOGLE INTERNATIONAL LLC");

  // ======================================================================================
  // 5. A empresa nasce COM o grupo, e a holding entra como cabeça
  // ======================================================================================
  // Nome é obrigatório na API e na tela ("Informe o nome."): vazio é 400.
  const semNome = await page.request.post(`${apiBase}/economic-groups/from-cnpj`, {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      company: { name: "", taxId: SEARA, type: "prospect" },
      holdingCnpj: seara.body.holding!.cnpjMatriz,
      groupName: "Grupo sem nome de empresa",
    },
  });
  expect(semNome.status()).toBe(400);

  const nascimento = await page.request.post(`${apiBase}/economic-groups/from-cnpj`, {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      // como a tela envia: nome preenchido com a razão social do CNPJ
      company: { name: seara.body.enrichment.legalName!, taxId: SEARA, type: "prospect" },
      holdingCnpj: seara.body.holding!.cnpjMatriz,
      holdingName: seara.body.holding!.legalName,
      groupName: `Grupo ${seara.body.holding!.legalName}`,
    },
  });
  expect(nascimento.ok()).toBeTruthy();
  const criado = (await nascimento.json()) as {
    company: { id: string; name: string; legalName: string; economicGroupId: string | null };
    group: { id: string; name: string; controllingCompanyId: string | null };
    holdingCompanyId: string;
  };
  // A empresa nasce com a RAZÃO SOCIAL como nome (nome vazio → razão social é provado na tela, passo 10).
  expect(criado.company.name).toBe("SEARA ALIMENTOS LTDA");
  expect(criado.company.economicGroupId).toBe(criado.group.id);
  expect(criado.group.controllingCompanyId).toBe(criado.holdingCompanyId);

  // ======================================================================================
  // 6. Regra: raiz igual são filiais da MESMA empresa — nunca grupo, mesmo com holding no QSA
  // ======================================================================================
  const situacoesVistas: string[] = [];
  for (const filial of SEARA_FILIAIS) {
    const analise = await analisar(page.request, token, filial.cnpj);
    expect(analise.response.ok(), `filial ${filial.cnpj} precisa responder`).toBeTruthy();
    expect(analise.body.enrichment.registrationStatus).toBe(filial.situacao);
    situacoesVistas.push(analise.body.enrichment.registrationStatus!);
    // A empresa da mesma raiz já está cadastrada (passo 5), então o veredito é este:
    expect(analise.body.verdict, `filial ${filial.cnpj}`).toBe("mesma-empresa");
    expect(analise.body.holding, `filial ${filial.cnpj} não pode propor grupo`).toBeNull();
    expect(analise.body.sameRootCompanies.length).toBeGreaterThan(0);
  }
  // Duas das seis filiais estão BAIXADAS — o critério de aceite exige exatamente isso.
  expect(situacoesVistas.filter((s) => s === "BAIXADA")).toHaveLength(2);

  // ======================================================================================
  // 7. A TELA: dígito inválido reclama localmente, sem gastar consulta
  // ======================================================================================
  await page.goto("/app/companies");
  await page.getByRole("button", { name: "+ Empresa" }).click();
  await page.locator("#company-taxid").fill(CNPJ_DIGITO_INVALIDO);
  await expect(page.getByText("o dígito verificador não confere", { exact: false })).toBeVisible();

  // ======================================================================================
  // 8. A TELA: filial BAIXADA entra sinalizada, e o painel diz que é a mesma empresa
  // ======================================================================================
  const filialBaixada = SEARA_FILIAIS[0]!;
  await page.locator("#company-taxid").fill(filialBaixada.cnpj);
  await page.locator("#company-taxid").blur();
  await expect(page.getByTestId("company-taxid-previa")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("company-taxid-previa").getByText("BAIXADA")).toBeVisible();
  const painel = page.getByTestId("painel-vinculo-economico");
  await expect(painel).toHaveAttribute("data-verdict", "mesma-empresa", { timeout: 20_000 });
  await expect(painel.getByText("Mesma empresa", { exact: true })).toBeVisible();

  // ======================================================================================
  // 9. A TELA: o cartão CNPJ em PDF, pelo FileDropzone (entregável 1)
  // ======================================================================================
  await page.locator("#company-taxid").fill("");
  await page
    .getByTestId("company-taxid-cartao-cnpj")
    .locator('input[type="file"]')
    .setInputFiles(CARTAO_CNPJ_PDF);
  // O CNPJ sai do texto do PDF e preenche o campo — sem digitação nenhuma.
  await expect(page.locator("#company-taxid")).toHaveValue(SEARA, { timeout: 30_000 });
  await expect(page.getByTestId("company-taxid-previa").getByText("SEARA ALIMENTOS LTDA")).toBeVisible();

  // ======================================================================================
  // 10. A TELA: razão social vira o nome e o fantasia vira apelido (Petrobras)
  // ======================================================================================
  /**
   * Primeiro a regra que protege quem digita: o formulário ainda está preenchido com a Seara
   * (veio do cartão CNPJ, passo 9). Trocar o CNPJ para a Petrobras **não** pode reescrever o
   * nome que já está lá — só a razão social (campo que é, por definição, o dado da Receita).
   */
  await page.locator("#company-taxid").fill(PETROBRAS);
  await page.locator("#company-taxid").blur();
  await expect(page.locator("#company-legalname")).toHaveValue(
    "PETROLEO BRASILEIRO S A PETROBRAS",
    { timeout: 20_000 },
  );
  await expect(page.locator("#company-name")).toHaveValue("SEARA ALIMENTOS LTDA");

  // Agora com os campos vazios — que é o cadastro que começa pelo CNPJ.
  await page.locator("#company-name").fill("");
  await page.locator("#company-tradename").fill("");
  await page.locator("#company-taxid").fill("");
  await page.locator("#company-taxid").fill(PETROBRAS);
  await page.locator("#company-taxid").blur();
  await expect(page.locator("#company-name")).toHaveValue("PETROLEO BRASILEIRO S A PETROBRAS", {
    timeout: 20_000,
  });
  await expect(page.locator("#company-tradename")).toHaveValue("PETROBRAS - EDISE");
  // O apelido aparece rotulado como apelido, e não como se fosse o nome da empresa.
  await expect(page.getByTestId("company-taxid-previa").getByText("Apelido: PETROBRAS - EDISE")).toBeVisible();

  await page.getByRole("button", { name: "Criar empresa" }).click();
  await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/);
});

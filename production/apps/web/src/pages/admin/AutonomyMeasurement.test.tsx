import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { collectRenderedText, findRawIdentifiers } from "../../shared/assertNoRawIdentifiers.js";
import type { EligibilityRowDto, PromotionProposalDto } from "../../api/ai-autonomy.js";

const { listPromotionProposalsMock, getEligibilityMock } = vi.hoisted(() => ({
  listPromotionProposalsMock: vi.fn(),
  getEligibilityMock: vi.fn(),
}));

vi.mock("../../api/ai-autonomy.js", () => ({
  listPromotionProposals: listPromotionProposalsMock,
  getEligibility: getEligibilityMock,
  decidePromotion: vi.fn(),
}));

const { AutonomyMeasurement } = await import("./AutonomyMeasurement.js");

/**
 * CMCRM-009 (QA F4, reteste R4, quinta rodada) — `label`/`undoReason` de TODO `actionType` do
 * catálogo (`autonomy-catalog.ts`, apps/api) são o texto que esta tela mostra direto ao dono.
 * O achado real desta rodada foi em `sync_meeting_to_crm` ("é um actionType COMPOSTO" —
 * `apps/api/test/unit/autonomy-catalog.spec.ts` prende a FONTE contra regressão; este arquivo
 * prende a RENDERIZAÇÃO, com os 8 `actionType` reais de hoje, copiados do catálogo — não um
 * recorte dos que algum teste já tinha visto, que é precisamente o padrão que fez o mesmo
 * defeito voltar cinco vezes).
 */
const ACTION_TYPES: { actionType: string; label: string; undoReason: string }[] = [
  {
    actionType: "create_task",
    label: "Tarefa criada",
    undoReason:
      "apaga a tarefa criada, depois de confirmar que ninguém a editou (data de criação e de atualização ainda praticamente iguais) e reaplicando o mesmo recorte de perfil usado na criação — recusar tarefa já tocada por humano é o comportamento correto, não falta de cobertura",
  },
  {
    actionType: "create_meeting_action_items",
    label: "Item de ação de reunião",
    undoReason:
      "cada item vira uma tarefa real com entrada própria de desfazer, gravada do mesmo jeito que uma tarefa criada diretamente — reverte pelo mesmo caminho de 'Tarefa criada'",
  },
  {
    actionType: "mark_opportunity_at_risk",
    label: "Risco marcado na oportunidade",
    undoReason:
      "remove da lista de riscos da oportunidade exatamente o risco que a IA acrescentou, e só se ele ainda estiver lá — nunca sobrescreve a lista inteira",
  },
  {
    actionType: "sync_meeting_to_crm",
    label: "Sincronização de reunião com o CRM",
    undoReason:
      "é um tipo de ação composto por sub-ações: cada sub-ação real (tarefa, contato novo, objeção, mudança de etapa) grava a própria entrada de desfazer e é revertida isoladamente — não existe um 'desfazer o pacote', e é assim que a falha parcial de uma sub-ação nunca derruba as demais",
  },
  {
    actionType: "update_lead_field",
    label: "Campo do lead atualizado",
    undoReason:
      'volta o nome do contato para o valor anterior, inclusive quando esse valor era vazio — o caso de uso real deste tipo de ação é PREENCHER um nome de contato em branco, e antes desta correção o desfazer recusava (409) as 39 de 39 entradas reais medidas em 21/08/2026, porque o sistema não tinha como limpar o campo explicitamente. Passou a ter essa capacidade, e o tipo de ação de maior taxa de aceite do inventário deixou de ser o que não se desfaz. Limitação que permanece, e é declarada: sem checagem de "ninguém mexeu depois", porque o registro de desfazer guarda o valor anterior e não o que a IA gravou',
  },
  {
    actionType: "merge_duplicate_company",
    label: "Duplicata de empresa resolvida",
    undoReason:
      "o merge guarda a cópia completa do registro perdedor e a lista exata das referências reatribuídas, e o desfazer RECRIA o perdedor com o mesmo identificador e reverte só aquelas referências — é um desfazer que reconstrói, não um que apaga. Só o critério OBJETIVO executa: os dois CNPJs normalizados precisam ser idênticos, conferido no banco pelo executor e não no que o modelo disse; semelhança de nome nunca resolve sozinha",
  },
  {
    actionType: "draft_communication_reply",
    label: "Resposta/ação de comunicação",
    undoReason:
      "cada sub-ação reverte isoladamente: a nota interna do rascunho nunca sai para o cliente, contato novo e objeção são apagados, tarefa idem, e o merge de campo de contato — que antes desta correção recusava por não guardar o valor anterior — passou a restaurar o estado real de antes (o array INTEIRO de telefones, porque merge não é substituição; ou o cargo anterior, que pode ser null). Continua permanentemente FORA da promoção: a IA nunca fala com o cliente sem revisão humana, qualquer que seja a taxa de aceite — reversível e promovível são eixos diferentes, e este é o caso que mostra por quê. Entradas gravadas antes daquela correção não têm o valor anterior e seguem recusando",
  },
  {
    actionType: "create_lead",
    label: "Lead criado a partir de e-mail sem empresa",
    undoReason:
      "Correção do descarte silencioso (23/09/2026): o sistema não grava entrada de desfazer porque este tipo de criação não tem como ser revertida automaticamente — gravar aqui só produziria um botão 'desfazer' que a tela mostraria e que sempre recusaria (409). O lead pode ser excluído manualmente pela tela, como qualquer outro",
  },
];

function eligibilityFixture(): EligibilityRowDto[] {
  return ACTION_TYPES.map(({ actionType, label, undoReason }) => ({
    actionType,
    label,
    agentKeys: [],
    entityTables: [],
    undoVerdict: "reverte",
    undoBranch: "n/a",
    undoReason,
    blockedByD02: false,
    eligible: true,
    undoEntries: 3,
    undoneEntries: 1,
    entriesMissingPreviousValue: 0,
  }));
}

function proposalsFixture(): PromotionProposalDto[] {
  return ACTION_TYPES.map(({ actionType, label }) => ({
    actionType,
    label,
    agentKeys: [],
    acceptance: {
      actionType,
      label,
      approved: 1,
      rejected: 0,
      acceptanceRate: 1,
      humanDecisions: 1,
      distinctDeciders: 1,
      firstDecisionAt: null,
      lastDecisionAt: null,
      pending: 0,
      oldestPendingAt: null,
      rejectionUpperBound: 0.95,
    },
    eligible: true,
    undoVerdict: "reverte",
    blockedByD02: false,
    automatic: false,
    meetsThreshold: false,
    blockers: ["1 de 3 decisões humanas necessárias"],
    lastDecision: null,
  }));
}

describe("Autonomia — nenhuma ação do catálogo expõe identificador técnico cru (CMCRM-009, reteste R4)", () => {
  it("GUARDA: renderiza as 8 ações reais do catálogo e falha se sobrar snake_case ou camelCase", async () => {
    listPromotionProposalsMock.mockResolvedValue({
      threshold: {
        minAcceptanceRate: 0.95,
        minHumanDecisions: 3,
        minDistinctDeciders: 2,
        windowDays: 90,
      },
      proposals: proposalsFixture(),
    });
    getEligibilityMock.mockResolvedValue(eligibilityFixture());

    const { container } = render(<AutonomyMeasurement />);

    await waitFor(() =>
      expect(screen.getAllByText("Sincronização de reunião com o CRM").length).toBeGreaterThan(0),
    );

    const raw = findRawIdentifiers(collectRenderedText(container));
    expect(
      raw,
      `identificador(es) técnico(s) cru(s) na tela de Autonomia: ${JSON.stringify(raw)}`,
    ).toEqual([]);
  });

  /**
   * Prova que a guarda falha de verdade (ordem do contrato): reintroduz o texto real que
   * vazou nesta rodada numa cópia local do fixture — mesma função usada no teste acima —, e
   * confirma que ela aponta o identificador. Não toca em `autonomy-catalog.ts`: prova a
   * função, que é o que o teste de cima reaproveita.
   */
  it("a guarda realmente pegaria 'actionType COMPOSTO' se ele voltasse", () => {
    const comRegressao =
      "é um actionType COMPOSTO: cada sub-ação real grava a própria entrada de desfazer";
    expect(findRawIdentifiers(comRegressao)).toEqual(["actionType"]);
  });
});

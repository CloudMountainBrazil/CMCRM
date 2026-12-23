import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AUTOMATION_ACTION_TYPES, AUTOMATION_TRIGGER_TYPES } from "../../../api/automations.js";
import type { AutomationRuleDto } from "../../../api/automations.js";

const { criar, atualizar } = vi.hoisted(() => ({
  criar: vi.fn((_payload: unknown) => Promise.resolve({})),
  atualizar: vi.fn((_id: string, _payload: unknown) => Promise.resolve({})),
}));
vi.mock("../../../api/automations.js", async (original) => ({
  ...(await original<typeof import("../../../api/automations.js")>()),
  createAutomationRule: criar,
  updateAutomationRule: atualizar,
}));
vi.mock("../../../api/users-teams.js", () => ({
  listUsers: () => Promise.resolve([{ id: "u1", name: "Vítor Fictício" }]),
}));
vi.mock("../../../api/pipelines.js", async (original) => ({
  ...(await original<typeof import("../../../api/pipelines.js")>()),
  listPipelines: () =>
    Promise.resolve([{ id: "p1", name: "Vendas", stages: [{ id: "e1", name: "Proposta" }] }]),
}));
vi.mock("../../../api/verticals.js", () => ({
  listVerticals: () =>
    Promise.resolve([{ id: "v1", name: "Saúde", subverticals: [{ id: "s1", name: "Clínicas" }] }]),
}));
vi.mock("../../../api/opportunities.js", async (original) => ({
  ...(await original<typeof import("../../../api/opportunities.js")>()),
  listOpportunities: () => Promise.resolve([]),
}));
vi.mock("../../../shared/CustomFieldsSection.js", () => {
  const definicoes = [
    { id: "d1", label: "Porte", fieldType: "number", required: false, options: [] },
  ];
  return { useCustomFieldDefinitions: () => definicoes };
});

const { DialogoDaRegra } = await import("./DialogoDaRegra.js");

const ACOES: Record<string, Record<string, unknown>> = {
  criar_tarefa: { title: "Visitar", description: null, priority: "alta" },
  notificar: {
    target: "fixed",
    userId: "u1",
    kind: "automacao",
    title: "Olhe",
    body: null,
    route: "/app/opportunities",
  },
  preencher_campo: { fieldDefinitionId: "d1", valueNumber: "7", valueText: null },
  enviar_email: { to: "a@exemplo.test", subject: "Assunto", body: "Corpo" },
  chamar_webhook: { url: "https://exemplo.test/x", secretConfigured: true },
};
/** O que a tela manda para cada ação: o mesmo conteúdo gravado, no formato de entrada da API. */
const ENVIADO: Record<string, Record<string, unknown>> = {
  ...ACOES,
  preencher_campo: { fieldDefinitionId: "d1", value: 7 },
  chamar_webhook: { url: "https://exemplo.test/x" },
};

const CONDICAO = {
  all: [
    { field: "vertical_id", op: "eq", value: "v1" },
    {
      any: [
        { field: "probability", op: "gte", value: 60 },
        { field: "value", op: "gt", value: 1000.5 },
      ],
    },
  ],
};

const regra = (parte: Partial<AutomationRuleDto>): AutomationRuleDto => ({
  id: "r1",
  name: "Regra",
  entityType: "opportunity",
  triggerType: "registro_criado",
  triggerField: null,
  condition: CONDICAO,
  actionType: "criar_tarefa",
  actionPayload: ACOES.criar_tarefa!,
  enabled: true,
  ...parte,
});

const montar = (editando: AutomationRuleDto | null) =>
  render(
    <DialogoDaRegra
      open
      onOpenChange={() => undefined}
      editando={editando}
      entidadeInicial="opportunity"
      onSalvo={() => undefined}
    />,
  );
const salvar = () => fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("diálogo da regra em blocos", () => {
  it.each(
    AUTOMATION_TRIGGER_TYPES.flatMap((t) => AUTOMATION_ACTION_TYPES.map((a) => [t, a] as const)),
  )("reabrir e salvar mantém %s → %s", async (triggerType, actionType) => {
    const triggerField = triggerType === "mudanca_campo" ? "custom:d1" : null;
    montar(regra({ triggerType, triggerField, actionType, actionPayload: ACOES[actionType]! }));
    await screen.findByTestId("auto-frase");
    // troca "e" por "ou" e volta: a condição é reenviada pelos blocos, não copiada
    fireEvent.click(screen.getByRole("button", { name: /Ligação "e"/ }));
    fireEvent.click(screen.getAllByRole("button", { name: /Trocar para "e"/ })[0]!);
    salvar();
    await waitFor(() => expect(atualizar).toHaveBeenCalled());
    expect(atualizar.mock.calls[0]![1]).toEqual({
      name: "Regra",
      triggerField: triggerField ?? undefined,
      condition: CONDICAO,
      actionPayload: ENVIADO[actionType],
      enabled: true,
    });
  });

  it("condição intocada não é reenviada", async () => {
    montar(regra({}));
    await screen.findByTestId("auto-frase");
    salvar();
    await waitFor(() => expect(atualizar).toHaveBeenCalled());
    expect(atualizar.mock.calls[0]![1]).not.toHaveProperty("condition");
  });

  it("modelo abre nos blocos, com a frase, e cria a regra", async () => {
    montar(null);
    fireEvent.click(await screen.findByRole("button", { name: /Negócio avançou e está provável/ }));
    expect((await screen.findByTestId("auto-frase")).textContent).toBe(
      "Quando um negócio mudar de etapa, se a probabilidade for 60% ou mais, criar a tarefa Preparar a visita técnica.",
    );
    salvar();
    await waitFor(() => expect(criar).toHaveBeenCalled());
    expect(criar).toHaveBeenCalledWith({
      name: "Negócio avançou e está provável: preparar a visita",
      entityType: "opportunity",
      triggerType: "mudanca_etapa",
      triggerField: undefined,
      condition: { field: "probability", op: "gte", value: 60 },
      actionType: "criar_tarefa",
      actionPayload: { title: "Preparar a visita técnica", description: null, priority: "alta" },
      enabled: true,
    });
  });

  it("monta pela lista de campos; bloco incompleto é marcado e impede salvar", async () => {
    montar(null);
    fireEvent.change(await screen.findByLabelText("Nome da regra"), { target: { value: "N" } });
    fireEvent.change(screen.getByLabelText("Título da tarefa"), { target: { value: "T" } });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar condição" }));
    fireEvent.change(screen.getByLabelText("Buscar campo"), { target: { value: "valor" } });
    fireEvent.click(screen.getByRole("button", { name: "Valor" }));
    expect(screen.getByRole("button", { name: "Salvar" })).toBeDisabled();
    expect(screen.getByText("Preencha o valor.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Valor da condição 1"), { target: { value: "250000" } });
    salvar();
    await waitFor(() => expect(criar).toHaveBeenCalled());
    expect(criar).toHaveBeenCalledWith(
      expect.objectContaining({ condition: { field: "value", op: "eq", value: 2500 } }),
    );
  });

  it("o que não cabe nos blocos aparece por extenso, sem JSON, e só muda a pedido", async () => {
    montar(regra({ condition: { field: "stage_id", op: "eq", value: "e1" } }));
    const texto = await screen.findByTestId("auto-condition-frase");
    expect(texto.textContent).not.toMatch(/[{}]/);
    fireEvent.click(screen.getByRole("button", { name: "Substituir por blocos" }));
    salvar();
    await waitFor(() => expect(atualizar).toHaveBeenCalled());
    expect(atualizar.mock.calls[0]![1]).toHaveProperty("condition", null);
  });
});

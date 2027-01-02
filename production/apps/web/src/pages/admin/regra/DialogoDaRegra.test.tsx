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
    { id: "d2", label: "Renovação do contrato", fieldType: "date", required: false, options: [] },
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

// o primeiro teste a frio passa de 5 s com o servidor carregado
describe("diálogo da regra em blocos", { timeout: 20_000 }, () => {
  it.each(
    AUTOMATION_TRIGGER_TYPES.flatMap((t) => AUTOMATION_ACTION_TYPES.map((a) => [t, a] as const)),
  )("reabrir e salvar mantém %s → %s", async (triggerType, actionType) => {
    const triggerField =
      { mudanca_campo: "custom:d1", chegar_data: "custom:d2" }[triggerType as string] ?? null;
    const triggerDays = triggerType === "chegar_data" ? -7 : null;
    montar(
      regra({
        triggerType,
        triggerField,
        triggerDays,
        actionType,
        actionPayload: ACOES[actionType]!,
      }),
    );
    await screen.findByTestId("auto-frase");
    // troca "e" por "ou" e volta: a condição é reenviada pelos blocos, não copiada
    fireEvent.click(screen.getByRole("button", { name: /Ligação "e"/ }));
    fireEvent.click(screen.getAllByRole("button", { name: /Trocar para "e"/ })[0]!);
    salvar();
    await waitFor(() => expect(atualizar).toHaveBeenCalled());
    expect(atualizar.mock.calls[0]![1]).toEqual({
      name: "Regra",
      triggerField: triggerField ?? undefined,
      triggerDays: triggerDays ?? undefined,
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
    expect(criar).toHaveBeenCalledWith(
      {
        name: "Negócio avançou e está provável: preparar a visita",
        entityType: "opportunity",
        triggerType: "mudanca_etapa",
        triggerField: undefined,
        condition: { field: "probability", op: "gte", value: 60 },
        actionType: "criar_tarefa",
        actionPayload: { title: "Preparar a visita técnica", description: null, priority: "alta" },
        enabled: true,
      },
      expect.any(String),
    );
  });

  it("monta pela lista de campos; bloco incompleto é marcado e impede salvar", async () => {
    montar(null);
    fireEvent.change(await screen.findByLabelText("Nome da regra"), { target: { value: "N" } });
    const titulo = screen.getByRole("textbox", { name: "Título da tarefa" });
    titulo.textContent = "T";
    fireEvent.input(titulo);
    fireEvent.click(screen.getByRole("button", { name: "Adicionar condição" }));
    fireEvent.change(screen.getByLabelText("Buscar campo"), { target: { value: "valor" } });
    fireEvent.click(screen.getByRole("button", { name: "Valor" }));
    // nada em vermelho antes de sair do bloco ou tentar salvar
    expect(screen.queryByText("Preencha o valor.")).toBeNull();
    salvar();
    expect(criar).not.toHaveBeenCalled();
    expect(screen.getByText("Preencha o valor.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Valor da condição 1"), {
      target: { value: "2.500,00" },
    });
    salvar();
    await waitFor(() => expect(criar).toHaveBeenCalled());
    expect(criar).toHaveBeenCalledWith(
      expect.objectContaining({ condition: { field: "value", op: "eq", value: 2500 } }),
      expect.any(String),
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

  it("modelos se recolhem ao começar e reabrem; o aviso aparece ao sair do campo", async () => {
    montar(null);
    const nome = await screen.findByLabelText("Nome da regra");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.blur(nome);
    expect(screen.getByRole("alert").textContent).toBe("Dê um nome à regra.");
    fireEvent.change(nome, { target: { value: "N" } });
    expect(screen.queryByRole("button", { name: /Lead novo/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ver modelos prontos" }));
    expect(screen.getByRole("button", { name: /Lead novo/ })).toBeInTheDocument();
  });

  it("dado do registro entra como peça, por botão, e pode ser removido", async () => {
    montar(null);
    const titulo = await screen.findByRole("textbox", { name: "Título da tarefa" });
    titulo.textContent = "Ligar para ";
    fireEvent.input(titulo);
    fireEvent.click(screen.getByRole("button", { name: "Inserir Empresa em Título da tarefa" }));
    expect(titulo.textContent).toBe("Ligar para Empresa");
    expect(screen.getByTestId("auto-frase").textContent).toContain("Ligar para [Empresa]");
    fireEvent.change(screen.getByLabelText("Nome da regra"), { target: { value: "N" } });
    salvar();
    await waitFor(() => expect(criar).toHaveBeenCalled());
    expect(criar.mock.calls[0]![0]).toHaveProperty(
      "actionPayload.title",
      "Ligar para \uE000empresa\uE001",
    );
    fireEvent.click(screen.getByRole("button", { name: "Remover peça Empresa" }));
    expect(titulo.textContent).toBe("Ligar para ");
  });

  it("'chegar a data': o modelo acha o campo, a frase diz o prazo e grava dias negativos", async () => {
    montar(null);
    fireEvent.click(await screen.findByRole("button", { name: "Renovação chegando" }));
    const frase = await screen.findByTestId("auto-frase");
    expect(frase.textContent).toContain(
      "Quando faltarem 30 dias para a Renovação do contrato, criar a tarefa Tratar a renovação",
    );
    fireEvent.change(screen.getByLabelText("Quantos dias"), { target: { value: "1" } });
    expect(frase.textContent).toContain("Quando faltar 1 dia para a Renovação do contrato");
    salvar();
    await waitFor(() => expect(criar).toHaveBeenCalled());
    expect(criar.mock.calls[0]![0]).toMatchObject({
      triggerType: "chegar_data",
      triggerField: "custom:d2",
      triggerDays: -1,
    });
  });

  it("'chegar a data' gravada: no dia e depois; sem número não salva", async () => {
    montar(
      regra({
        triggerType: "chegar_data",
        triggerField: "expected_close_date",
        triggerDays: 0,
        condition: null,
      }),
    );
    const frase = await screen.findByTestId("auto-frase");
    expect(frase.textContent).toContain("Quando chegar o dia do fechamento previsto");
    cleanup();
    montar(
      regra({
        triggerType: "chegar_data",
        triggerField: "deadline",
        triggerDays: 3,
        condition: null,
      }),
    );
    expect((await screen.findByTestId("auto-frase")).textContent).toContain(
      "Quando passarem 3 dias do prazo final",
    );
    fireEvent.change(screen.getByLabelText("Quantos dias"), { target: { value: "" } });
    salvar();
    expect(screen.getByText(/Para salvar, falta:/).textContent).toContain("Informe quantos dias.");
    expect(atualizar).not.toHaveBeenCalled();
  });
});

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TrocaDeTextoDto } from "../../api/privacy.js";
import { TrocasDeTexto } from "./TrocasDeTexto.js";
import { ApiError } from "../../api/client.js";

const api = vi.hoisted(() => ({
  listarTrocasDeTexto: vi.fn(),
  listarDemandasRetidas: vi.fn().mockResolvedValue([]),
  descartarDemandaRetida: vi.fn(),
  continuarTrocaDeTexto: vi.fn().mockResolvedValue({}),
  encerrarTrocaDeTexto: vi.fn().mockResolvedValue({}),
  getConfirmacao: vi.fn().mockResolvedValue({ modo: "senha" }),
}));
vi.mock("../../api/privacy.js", () => api);

// Mesmo formato de GET /privacy/erasure-jobs (ver esquecimento-2612.spec.ts, bloco 5).
const base: TrocaDeTextoDto = {
  id: "j1",
  subjectKind: "pessoa",
  status: "andando",
  passo: 3,
  total: 100,
  trocas: [],
  restam: [],
  duvidas: [],
  aguardandoEntrega: 0,
  feitos: 600,
  registros: 1500,
  parado: false,
  pedidoId: "abcdef12-0000-0000-0000-000000000000",
  avisos: [],
  criadoEm: "2026-12-26T05:00:00.000Z",
  concluidoEm: null,
};

const mostrar = (troca: Partial<TrocaDeTextoDto>) => {
  api.listarTrocasDeTexto.mockResolvedValue([{ ...base, ...troca }]);
  render(<TrocasDeTexto versao={0} onMudou={() => {}} />);
};

const escolher = async (u: ReturnType<typeof userEvent.setup>, motivo: string) => {
  await u.click(screen.getByRole("combobox", { name: "Motivo" }));
  await u.click(await screen.findByRole("option", { name: motivo }));
};

describe("andamento do esquecimento", () => {
  beforeAll(() => {
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.scrollIntoView ??= () => {};
  });
  beforeEach(() => vi.clearAllMocks());

  it("1. em andamento: etapa, quantos de quantos e que pode sair", async () => {
    mostrar({});
    expect(await screen.findByText("1 de 4 etapas")).toBeInTheDocument();
    expect(screen.getByText("600 de 1.500 registros trocados.")).toBeInTheDocument();
    expect(screen.getByText(/pode sair desta tela e voltar depois/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continuar a troca" })).not.toBeInTheDocument();
  });

  it("parada só por registro ilegível: encerra com motivo e senha", async () => {
    mostrar({
      status: "incompleto",
      parado: true,
      ilegiveis: [{ lugar: "Mensagens da equipe", vezes: 1 }],
    });
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: "Encerrar sem conferir" }));
    const botao = await screen.findByRole("button", { name: "Encerrar (irreversível)" });
    await u.type(screen.getByLabelText(/Sua senha/), "senha-de-teste");
    expect(botao).toBeDisabled();
    await escolher(u, "A chave de cifra se perdeu");
    // Chave perdida sempre pede a confirmação, mesmo sem o servidor acusar falta.
    expect(botao).toBeDisabled();
    await u.click(screen.getByRole("checkbox"));
    await u.click(botao);
    expect(api.encerrarTrocaDeTexto).toHaveBeenCalledWith("j1", {
      motivo: "chave_perdida",
      senha: "senha-de-teste",
      confirmaPerdaDaChave: true,
    });
  });

  it("chave fora do servidor: pede a confirmação de perda antes de encerrar", async () => {
    api.encerrarTrocaDeTexto.mockRejectedValueOnce(
      new ApiError(409, "Falta no servidor uma chave.", { code: "CHAVE_AUSENTE" }),
    );
    mostrar({
      status: "incompleto",
      parado: true,
      ilegiveis: [{ lugar: "Mensagens da equipe", vezes: 1 }],
    });
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: "Encerrar sem conferir" }));
    const botao = await screen.findByRole("button", { name: "Encerrar (irreversível)" });
    await u.type(screen.getByLabelText(/Sua senha/), "senha-de-teste");
    await escolher(u, "O registro está danificado");
    await u.click(botao);
    expect(await screen.findByText("Falta no servidor uma chave.")).toBeInTheDocument();
    expect(botao).toBeDisabled();
    await u.click(screen.getByRole("checkbox"));
    await u.click(botao);
    expect(api.encerrarTrocaDeTexto).toHaveBeenLastCalledWith("j1", {
      motivo: "registro_danificado",
      senha: "senha-de-teste",
      confirmaPerdaDaChave: true,
    });
  });

  it("encerrada: mostra a ressalva pronta e copia", async () => {
    const u = userEvent.setup();
    mostrar({
      status: "concluido",
      encerrado: { em: "2026-12-31T12:00:00.000Z", motivo: "chave_perdida" },
      ressalva: "Sobre o seu pedido: 1 registro(s) não puderam ser abertos.",
    });
    await u.click(await screen.findByRole("button", { name: "Copiar ressalva" }));
    expect(await screen.findByRole("button", { name: "Copiado" })).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toContain("não puderam ser abertos");
  });

  it("com citação sobrando não oferece encerrar", async () => {
    mostrar({
      status: "incompleto",
      parado: true,
      restam: [{ lugar: "Tarefas", vezes: 1 }],
      ilegiveis: [{ lugar: "Mensagens da equipe", vezes: 1 }],
    });
    await screen.findByRole("button", { name: "Continuar a troca" });
    expect(screen.queryByRole("button", { name: "Encerrar sem conferir" })).not.toBeInTheDocument();
  });

  it("2. fim: o trocado, o não trocado, o motivo e o caminho", async () => {
    mostrar({
      status: "concluido",
      passo: 100,
      feitos: 1500,
      trocas: [{ lugar: "Tarefas", vezes: 1500 }],
      duvidas: [{ lugar: "Tarefas", vezes: 1 }],
      aguardandoEntrega: 2,
    });
    expect(await screen.findByText("4 de 4 etapas")).toBeInTheDocument();
    expect(screen.getByText("Tarefas: 1.500")).toBeInTheDocument();
    expect(screen.getByText(/pode ser de outra pessoa/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Abrir Tarefas" })).toHaveAttribute(
      "href",
      "/app/tasks",
    );
    expect(screen.getByText(/se não for entregue, o nome permanece/)).toBeInTheDocument();
  });

  it("3. falha no meio: diz o que falta, continua e nunca fica verde", async () => {
    mostrar({ status: "falhou", parado: true });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A troca não acabou. Falta: troca do nome nos textos, conferência, concluído.",
    );
    expect(screen.queryByText("O que foi trocado e conferido")).not.toBeInTheDocument();
    expect(document.querySelector('[class*="success"]')).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Continuar a troca" }));
    expect(api.continuarTrocaDeTexto).toHaveBeenCalledWith("j1");
  });

  it("demanda que falhou: avisa que o nome permanece e só descarta depois de confirmar", async () => {
    api.listarDemandasRetidas.mockResolvedValue([
      { id: "d1", demandRef: "D-1", status: "falhou", opportunityId: "o1", podeDescartar: true },
    ]);
    api.descartarDemandaRetida.mockResolvedValue({ descartada: true });
    mostrar({ status: "concluido" });
    expect(await screen.findByText(/Se não for entregue, o nome permanece/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Descartar demanda" }));
    expect(api.descartarDemandaRetida).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Descartar de vez" }));
    expect(api.descartarDemandaRetida).toHaveBeenCalledWith("d1");
  });

  it("teclado: Esc devolve o foco a quem abriu o popup", async () => {
    mostrar({
      status: "incompleto",
      parado: true,
      ilegiveis: [{ lugar: "Mensagens da equipe", vezes: 1 }],
    });
    const u = userEvent.setup();
    const abrir = await screen.findByRole("button", { name: "Encerrar sem conferir" });
    abrir.focus();
    await u.keyboard("{Enter}");
    await screen.findByRole("dialog");
    await u.keyboard("{Escape}");
    await waitFor(() => expect(abrir).toHaveFocus());
  });

  it("teclado: confirmar o descarte e desistir não perde o foco", async () => {
    api.listarDemandasRetidas.mockResolvedValue([
      { id: "d1", demandRef: "PAR-1", podeDescartar: true, opportunityId: "o1" },
    ]);
    mostrar({});
    const u = userEvent.setup();
    (await screen.findByRole("button", { name: "Descartar demanda" })).focus();
    await u.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Cancelar" })).toHaveFocus();
    await u.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Descartar demanda" })).toHaveFocus();
  });
});

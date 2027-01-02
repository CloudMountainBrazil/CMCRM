import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DemandaDto, DemandaEventoDto } from "../../api/presales.js";
import { PresalesFunilStepper } from "./PresalesFunilStepper.js";

let seq = 0;
function ev(
  event: string,
  occurredAt: string,
  extra: Partial<DemandaEventoDto> = {},
): DemandaEventoDto {
  seq += 1;
  return {
    id: `x${seq}`,
    demandId: "d1",
    event,
    occurredAt,
    receivedAt: occurredAt,
    isMilestone: false,
    actorName: null,
    note: null,
    reason: null,
    elapsedSinceSentSeconds: null,
    elapsedSinceAssignedSeconds: null,
    ...extra,
  };
}

function demanda(eventos: DemandaEventoDto[], remoteStatus: string | null = null): DemandaDto {
  return {
    id: "d1",
    sentAt: "2026-11-01T12:00:00.000Z",
    sentByName: "Ana Vendedora",
    deliveredAt: null,
    remoteStatus,
    eventos,
  } as unknown as DemandaDto;
}

const passo = (chave: string) => document.querySelector(`[data-passo="${chave}"]`) as HTMLElement;

describe("PresalesFunilStepper", () => {
  it("LOTE23: sem entrega, 'Enviada' é o passo atual; entregue, conclui", () => {
    const entregando = { ...demanda([]), deliveryStatus: "entregando" } as DemandaDto;
    const { rerender } = render(<PresalesFunilStepper demanda={entregando} />);
    expect(passo("enviada")).toHaveAttribute("aria-current", "step");
    rerender(<PresalesFunilStepper demanda={{ ...entregando, deliveryStatus: "entregue" }} />);
    expect(passo("enviada")).not.toHaveAttribute("aria-current");
    expect(passo("assumida")).toHaveAttribute("aria-current", "step");
  });

  it("é uma lista nomeada, com um item por passo e o atual marcado com aria-current", () => {
    render(<PresalesFunilStepper demanda={demanda([], "queued")} />);
    const lista = screen.getByRole("list", { name: "Etapas da pré-venda" });
    expect(within(lista).getAllByRole("listitem").length).toBeGreaterThanOrEqual(9);
    const atuais = lista.querySelectorAll('[aria-current="step"]');
    expect(atuais).toHaveLength(1);
    expect(atuais[0]).toBe(passo("assumida"));
    expect(passo("enviada")).toHaveAttribute("data-status", "complete");
    expect(passo("assumida")).toHaveAttribute("data-status", "current");
    expect(passo("em_analise")).toHaveAttribute("data-status", "upcoming");
  });

  it("diz o estado por extenso só para leitor de tela", () => {
    render(
      <PresalesFunilStepper demanda={demanda([ev("proposal_sent", "2026-11-09T12:00:00.000Z")])} />,
    );
    const falado = (chave: string) =>
      within(passo(chave)).getByText(/Concluído|Etapa atual|Não iniciado|Sem registro|Encerrado/);
    expect(falado("enviada")).toHaveTextContent("Concluído");
    expect(falado("enviada")).toHaveClass("sr-only");
    expect(falado("assumida")).toHaveTextContent("Sem registro");
    expect(falado("decisao_do_cliente")).toHaveTextContent("Etapa atual");
    expect(falado("concluida")).toHaveTextContent("Não iniciado");
  });

  it("mostra data, ator e chips; ×N só com N ≥ 2 e expande cada ocorrência", async () => {
    const u = userEvent.setup();
    render(
      <PresalesFunilStepper
        demanda={demanda([
          ev("analysis_completed", "2026-11-03T12:00:00.000Z", {
            actorName: "Bia",
            details: { conformity_pct: 61, review_points: 9 },
          }),
          ev("analysis_completed", "2026-11-06T12:00:00.000Z", {
            actorName: "Caio",
            details: { conformity_pct: 82, review_points: 3 },
          }),
          ev("in_analysis", "2026-11-02T12:00:00.000Z", { actorName: "Dani" }),
        ])}
      />,
    );
    const ia = passo("analise_ia");
    expect(within(ia).getByText("Conformidade 82%")).toBeInTheDocument();
    expect(within(ia).getByText("3 pontos a confirmar")).toBeInTheDocument();
    expect(within(ia).getByText(/por Caio/)).toBeInTheDocument();
    expect(within(passo("em_analise")).queryByRole("button")).not.toBeInTheDocument();

    const botao = within(ia).getByRole("button", { name: /2 ocorrências de Análise por IA/ });
    expect(botao).toHaveTextContent("×2");
    expect(botao).toHaveAttribute("aria-expanded", "false");
    expect(within(ia).queryByTestId("presales-passo-ocorrencias")).not.toBeInTheDocument();

    await u.click(botao);
    expect(botao).toHaveAttribute("aria-expanded", "true");
    const ocorrencias = within(ia).getByTestId("presales-passo-ocorrencias");
    expect(
      within(ocorrencias)
        .getAllByRole("listitem")
        .filter((li) => li.textContent?.includes("Análise por IA concluída")),
    ).toHaveLength(2);
    expect(within(ocorrencias).getByText("Conformidade 61%")).toBeInTheDocument();
    expect(botao.getAttribute("aria-controls")).toBe(ocorrencias.id);

    await u.click(botao);
    expect(within(ia).queryByTestId("presales-passo-ocorrencias")).not.toBeInTheDocument();
  });

  it("eventos sem details renderizam sem chips e sem 'undefined'", () => {
    render(
      <PresalesFunilStepper
        demanda={demanda([
          ev("assigned", "2026-11-02T12:00:00.000Z", { actorName: "Bia" }),
          ev("analysis_completed", "2026-11-03T12:00:00.000Z"),
        ])}
      />,
    );
    const lista = screen.getByRole("list", { name: "Etapas da pré-venda" });
    expect(lista.textContent).not.toMatch(/undefined|null|NaN/);
    expect(within(passo("analise_ia")).queryAllByRole("listitem")).toHaveLength(0);
    expect(within(passo("assumida")).getByText(/por Bia/)).toBeInTheDocument();
  });

  it("terminal vermelho (Devolvida): data-status error, sem passo atual", () => {
    render(
      <PresalesFunilStepper
        demanda={demanda([ev("returned", "2026-11-03T12:00:00.000Z")], "returned")}
      />,
    );
    expect(passo("devolvida")).toHaveAttribute("data-status", "error");
    expect(within(passo("devolvida")).getByText("Encerrado")).toHaveClass("sr-only");
    expect(document.querySelector('[aria-current="step"]')).toBeNull();
  });

  it("terminal cinza (Cancelada): data-status cancelled", () => {
    render(
      <PresalesFunilStepper
        demanda={demanda([ev("cancellation_ack", "2026-11-03T12:00:00.000Z")], "cancelled")}
      />,
    );
    expect(passo("cancelada")).toHaveAttribute("data-status", "cancelled");
    expect(screen.getByText("Cancelada")).toBeInTheDocument();
  });

  it("POC aparece só com evento dela e mostra o resultado", () => {
    const { rerender } = render(<PresalesFunilStepper demanda={demanda([])} />);
    expect(passo("poc")).toBeNull();
    rerender(
      <PresalesFunilStepper
        demanda={demanda([
          ev("poc_started", "2026-11-03T12:00:00.000Z"),
          ev("poc_lost", "2026-11-05T12:00:00.000Z"),
        ])}
      />,
    );
    expect(within(passo("poc")).getByText("Perdida")).toBeInTheDocument();
    expect(passo("poc")).toHaveAttribute("data-status", "complete");
  });

  it("mantém o testid que o roteiro e2e do manual procura", () => {
    render(<PresalesFunilStepper demanda={demanda([])} />);
    expect(screen.getByTestId("presales-barra-de-fase")).toBeInTheDocument();
  });
});

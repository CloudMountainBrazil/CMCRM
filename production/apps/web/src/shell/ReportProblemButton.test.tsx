import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReportProblemButton } from "./ReportProblemButton.js";
import { reportProblem } from "../api/report-problem.js";

/**
 * B4b — o front do "Reportar problema". `reportProblem` (o cliente HTTP) é mockado aqui do
 * mesmo jeito que `JobsFooter.test.tsx` mocka `listActiveJobs`: o comportamento do CORPO
 * multipart em si já é provado em `report-problem.test.ts`, este arquivo prova o que a TELA faz
 * com a resposta (e com a falha).
 */
vi.mock("../api/report-problem.js", () => ({
  reportProblem: vi.fn(),
}));

const reportProblemMock = vi.mocked(reportProblem);

describe("ReportProblemButton", () => {
  afterEach(() => {
    reportProblemMock.mockReset();
  });

  /** Item AFIRMATIVO do aceite: enviar preenchido mostra o código de confirmação devolvido. */
  it("enviar preenchido chama reportProblem e mostra o código de confirmação", async () => {
    reportProblemMock.mockResolvedValue({ confirmationCode: "XPTO-9" });
    const user = userEvent.setup();
    render(<ReportProblemButton />);

    await user.click(screen.getByRole("button", { name: "Reportar problema" }));
    await user.type(screen.getByLabelText("O que aconteceu?"), "a tela trava ao salvar");
    await user.click(screen.getByRole("button", { name: "Enviar relato" }));

    expect(await screen.findByText("XPTO-9")).toBeInTheDocument();
    expect(reportProblemMock).toHaveBeenCalledWith(
      expect.objectContaining({ description: "a tela trava ao salvar" }),
    );
  });

  it("descrição vazia não envia e o usuário recebe aviso", async () => {
    const user = userEvent.setup();
    render(<ReportProblemButton />);

    await user.click(screen.getByRole("button", { name: "Reportar problema" }));
    await user.click(screen.getByRole("button", { name: "Enviar relato" }));

    expect(reportProblemMock).not.toHaveBeenCalled();
    expect(screen.getByText("descreva o problema antes de enviar")).toBeInTheDocument();
  });

  /**
   * Defeito 2 da revisão a11y: a confirmação precisa de `role="status"` (leitor de tela anuncia
   * sozinho, sem precisar de foco) E de foco movido para ela (o código é o dado que a pessoa
   * precisa anotar). As duas provas, não uma só — um `role="status"` sem foco ainda deixaria
   * quem navega por Tab sem saber que o conteúdo trocou.
   */
  it("ao enviar com sucesso, a confirmação é anunciada e recebe o foco", async () => {
    reportProblemMock.mockResolvedValue({ confirmationCode: "XPTO-9" });
    const user = userEvent.setup();
    render(<ReportProblemButton />);

    await user.click(screen.getByRole("button", { name: "Reportar problema" }));
    await user.type(screen.getByLabelText("O que aconteceu?"), "a tela trava ao salvar");
    await user.click(screen.getByRole("button", { name: "Enviar relato" }));

    const confirmacao = await screen.findByRole("status");
    expect(confirmacao).toHaveTextContent("XPTO-9");
    expect(confirmacao).toHaveFocus();
  });

  it("falha do backend não trava o modal — mostra o erro e permite tentar de novo", async () => {
    reportProblemMock.mockRejectedValueOnce(new Error("falha de rede"));
    reportProblemMock.mockResolvedValueOnce({ confirmationCode: "OK-1" });
    const user = userEvent.setup();
    render(<ReportProblemButton />);

    await user.click(screen.getByRole("button", { name: "Reportar problema" }));
    await user.type(screen.getByLabelText("O que aconteceu?"), "erro ao carregar");
    await user.click(screen.getByRole("button", { name: "Enviar relato" }));

    expect(await screen.findByText("não foi possível enviar o relato")).toBeInTheDocument();
    // o modal continua aberto e o formulário continua utilizável — tenta de novo e funciona.
    await user.click(screen.getByRole("button", { name: "Enviar relato" }));
    expect(await screen.findByText("OK-1")).toBeInTheDocument();
  });

  it("LOTE11: o endereço sai sem parâmetros, o texto tem limite e o anexo é avisado", async () => {
    reportProblemMock.mockResolvedValue({ confirmationCode: "XPTO-10" });
    window.history.pushState({}, "", "/app/contatos?email=fulano%40exemplo.com#aba");
    const user = userEvent.setup();
    render(<ReportProblemButton />);

    await user.click(screen.getByRole("button", { name: "Reportar problema" }));
    expect(screen.getByText(/a imagem vai como está/i)).toBeInTheDocument();
    expect(screen.getByLabelText("O que aconteceu?")).toHaveAttribute("maxlength", "5000");
    await user.type(screen.getByLabelText("O que aconteceu?"), "erro");
    await user.click(screen.getByRole("button", { name: "Enviar relato" }));

    expect(reportProblemMock).toHaveBeenCalledWith(
      expect.objectContaining({ pageUrl: `${window.location.origin}/app/contatos` }),
    );
    window.history.pushState({}, "", "/");
  });
});

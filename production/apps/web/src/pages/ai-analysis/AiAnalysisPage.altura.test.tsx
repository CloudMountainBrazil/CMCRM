import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const chrome = vi.hoisted(() => vi.fn());
vi.mock("../../shell/PageChromeContext.js", async (original) => ({
  ...(await original<object>()),
  usePageChrome: chrome,
}));
vi.mock("../../shell/useSession.js", async (original) => ({
  ...(await original<object>()),
  useShellData: () => ({ user: { id: "u1", role: "org_admin", capabilities: [] } }),
}));

const { AiAnalysisPage } = await import("./AiAnalysisPage.js");

describe("Análise de IA cabe na janela", () => {
  it("pede a altura inteira, para o botão Analisar ficar à vista", () => {
    render(<AiAnalysisPage />);
    expect(chrome).toHaveBeenCalledWith(expect.objectContaining({ fills: true }));
  });
});

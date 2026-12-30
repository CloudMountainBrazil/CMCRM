import { afterEach, describe, expect, it, vi } from "vitest";
import { sendOpportunityMessage } from "./opportunity-messaging.js";

vi.mock("../auth/sessao.js", async (original) => ({
  ...(await original<object>()),
  getActiveUser: vi.fn().mockResolvedValue({ access_token: "t" }),
}));

/** R11-07: o texto não pode aparecer no endereço. */
describe("sendOpportunityMessage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("texto, demanda e identificador no corpo, endereço sem query", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const payload = { body: "MARCA segredo", demandId: "dem-1", messageId: "msg-1" };

    await sendOpportunityMessage("opp-1", payload);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).not.toMatch(/\?|MARCA/);
    expect(JSON.parse(init.body as string)).toEqual(payload);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { sendOpportunityMessage } from "./opportunity-messaging.js";

vi.mock("../auth/sessao.js", async (original) => ({
  ...(await original<object>()),
  getActiveUser: vi.fn().mockResolvedValue({ access_token: "t" }),
}));

/** R11-07: o texto não pode aparecer no endereço, em nenhum dos dois caminhos de envio. */
describe("sendOpportunityMessage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sem progresso: texto no corpo, endereço sem query", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    await sendOpportunityMessage("opp-1", { body: "MARCA segredo" });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).not.toMatch(/\?|MARCA/);
    expect((init.body as FormData).get("body")).toBe("MARCA segredo");
  });

  it("com progresso e anexo: texto no corpo, antes do arquivo", async () => {
    const enviados: { url: string; form: FormData }[] = [];
    class XhrFalso {
      upload = {};
      status = 201;
      responseText = "{}";
      onload: () => void = () => undefined;
      url = "";
      open(_metodo: string, url: string) {
        this.url = url;
      }
      setRequestHeader() {}
      send(form: FormData) {
        enviados.push({ url: this.url, form });
        this.onload();
      }
    }
    vi.stubGlobal("XMLHttpRequest", XhrFalso);

    await sendOpportunityMessage(
      "opp-1",
      { body: "MARCA segredo", file: new File(["x"], "a.txt", { type: "text/plain" }) },
      () => undefined,
    );

    expect(enviados[0]!.url).not.toMatch(/\?|MARCA/);
    expect([...enviados[0]!.form.keys()]).toEqual(["body", "file"]);
  });
});

import type { ModelProvider, TextGenerationRequest, TextGenerationResult, StructuredGenerationRequest, StructuredGenerationResult } from "../ports.js";

// Adapter para o gateway CloudMountain (doc 06 §11.2, candidato "CloudMountain" do Spike 08) -
// o CMSaaS já expõe esse gateway de verdade para o PreSales Compliance Platform
// (fleet-manager/server/routes/aiProxy.ts: POST /api/ai-proxy/generate-text|generate-json|
// search-web, autenticado por Installation API key, com billing/markup por tenant já
// implementado - ver ADR 0005 §3.6). A classe abaixo implementa a forma HTTP desse contrato para
// texto/JSON, mas **decisão explícita deste spike (não um esquecimento)**: a integração real
// (registrar uma Installation do CMCRM no CMSaaS, obter uma API key e testar chamada + fallback
// fim a fim através do gateway) fica para depois - o proprietário do produto pediu para tratar a
// integração CMSaaS por último e usar chaves diretas (BYO) para provar o runtime agora. Por isso
// esta classe nunca é instanciada por nenhum script `scripts/prove-*.ts` deste spike.
//
// Gap real já encontrado (registrado no ADR, não escondido): o contrato atual do gateway não tem
// modo de tool-calling nativo (só generate-text/generate-json/search-web) - portanto mesmo
// depois de integrado, um agente rodando via CloudMountain não pode chamar tools nativas sem que
// o gateway ganhe um novo modo (`agent-step` ou equivalente). Ver ADR 0005 §7 (trabalho futuro).
export class CloudMountainModelProvider implements ModelProvider {
  readonly providerName = "cloudmountain" as const;

  constructor(
    private readonly baseUrl: string,
    private readonly installationApiKey: string,
    private readonly upstreamProvider: "openai" | "anthropic" | "gemini",
    public readonly modelId: string
  ) {}

  get id(): string {
    return `cloudmountain:${this.upstreamProvider}:${this.modelId}`;
  }

  async generateText(req: TextGenerationRequest): Promise<TextGenerationResult> {
    if (req.tools?.length) {
      throw new Error("Gateway CloudMountain ainda não suporta tool-calling nativo (gap documentado no ADR 0005 §7) - use um ModelProvider direto (BYO) para agentes com tools.");
    }
    const prompt = req.messages.map((m) => m.content).join("\n\n");
    const res = await fetch(`${this.baseUrl}/api/ai-proxy/generate-text`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.installationApiKey}` },
      body: JSON.stringify({ task_type: "agent-text", provider: this.upstreamProvider, model: this.modelId, prompt }),
    });
    const data = (await res.json()) as any;
    if (!res.ok || !data.success) throw new Error(data?.message || `Gateway CloudMountain retornou HTTP ${res.status}`);
    return {
      text: data.text || "",
      toolCalls: [],
      usage: { inputTokens: data.input_tokens || 0, outputTokens: data.output_tokens || 0, costUsd: data.billed_cost_usd || 0 },
      finishReason: "stop",
    };
  }

  async generateObject<T>(req: StructuredGenerationRequest): Promise<StructuredGenerationResult<T>> {
    const res = await fetch(`${this.baseUrl}/api/ai-proxy/generate-json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.installationApiKey}` },
      body: JSON.stringify({ task_type: "agent-structured", provider: this.upstreamProvider, model: this.modelId, prompt: req.prompt }),
    });
    const data = (await res.json()) as any;
    if (!res.ok || !data.success) throw new Error(data?.message || `Gateway CloudMountain retornou HTTP ${res.status}`);
    return {
      object: JSON.parse(data.text) as T,
      usage: { inputTokens: data.input_tokens || 0, outputTokens: data.output_tokens || 0, costUsd: data.billed_cost_usd || 0 },
    };
  }
}

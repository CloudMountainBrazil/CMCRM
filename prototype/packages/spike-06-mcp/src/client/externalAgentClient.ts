import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

// Cliente MCP real (SDK oficial, mesma classe que qualquer agente externo de terceiro usaria) -
// simula um parceiro/integração autorizada consumindo o servidor do CMCRM (doc06 §22 "external
// agent"). Nunca importa nada de `spike-05-ai-runtime` nem de `../server/*` - do ponto de vista
// deste módulo, o servidor é uma URL HTTP qualquer, exatamente como seria para um terceiro real.
export interface ExternalMcpClientHandle {
  client: Client;
  close: () => Promise<void>;
}

export async function connectExternalMcpClient(serverUrl: string, apiKey: string, clientName = "cmcrm-external-partner-client"): Promise<ExternalMcpClientHandle> {
  const client = new Client({ name: clientName, version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(serverUrl), {
    requestInit: { headers: { Authorization: `Bearer ${apiKey}` } },
  });
  await client.connect(transport);
  return {
    client,
    close: async () => {
      await client.close();
    },
  };
}

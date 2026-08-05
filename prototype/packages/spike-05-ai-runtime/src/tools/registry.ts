import type { ToolDefinition, ToolRegistry } from "../ports.js";

// Implementação simples em memória do ToolRegistry (doc 06 §11.2/§11.3) - tools são funções
// TypeScript tipadas registradas uma vez no boot do processo, nunca descobertas dinamicamente em
// runtime (isso é o que diferencia "tools internas nativas" de MCP, doc 06 §11.4: sem
// round-trip de rede, sem schema vindo de fora, versionadas junto do código da aplicação).
export function createToolRegistry(): ToolRegistry {
  const tools = new Map<string, ToolDefinition>();

  return {
    register(tool: ToolDefinition): void {
      if (tools.has(tool.name)) {
        throw new Error(`Tool "${tool.name}" já registrada - nomes de tool são únicos no registry.`);
      }
      tools.set(tool.name, tool);
    },
    get(name: string): ToolDefinition | undefined {
      return tools.get(name);
    },
    // Allowlist é decidida por agente (AgentDefinition.toolAllowlist), nunca "todas as tools
    // registradas" - um agente de conversa não deve nem SABER que `deleteAllOpportunities`
    // existe, para reduzir a superfície de prompt injection (doc 06 §11.8).
    listAllowed(allowlist: string[]): ToolDefinition[] {
      return allowlist.map((name) => tools.get(name)).filter((t): t is ToolDefinition => t !== undefined);
    },
  };
}

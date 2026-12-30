import { API_BASE_URL } from "./base-url.js";

/**
 * Rotas públicas de recuperação e convite (R1-06). `fetch` direto: quem chega aqui não tem sessão,
 * e o cliente autenticado trataria a recusa como sessão vencida.
 */
async function enviar(caminho: string, corpo: unknown): Promise<void> {
  const resposta = await fetch(`${API_BASE_URL}${caminho}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  });
  if (resposta.ok) return;
  const dados = (await resposta.json().catch(() => null)) as { message?: string } | null;
  if (resposta.status === 429) {
    throw new Error("Muitas tentativas. Espere alguns minutos e tente de novo.");
  }
  throw new Error(dados?.message ?? "Não foi possível concluir. Tente de novo.");
}

/** Falha na consulta cai no caminho administrativo, que vale sempre. */
export async function consultarRecuperacao(): Promise<boolean> {
  try {
    const resposta = await fetch(`${API_BASE_URL}/auth/recuperacao`);
    if (!resposta.ok) return false;
    return ((await resposta.json()) as { porEmail?: boolean }).porEmail === true;
  } catch {
    return false;
  }
}

export const pedirRecuperacao = (email: string) => enviar("/auth/recuperar-senha", { email });

export const redefinirPorLink = (token: string, senhaNova: string) =>
  enviar("/auth/redefinir-senha", { token, senhaNova });

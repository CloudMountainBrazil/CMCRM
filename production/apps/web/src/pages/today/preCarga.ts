import { getTodayOverview, type TodayOverviewDto } from "../../api/today.js";

/**
 * O retorno do login único gasta 1 a 2 s no `POST /auth/cmiam/callback`. O código do Meu Dia vem
 * junto com essa espera, e os dados são pedidos assim que o token chega, antes de a tela montar.
 */
export function preCarregarCodigoDoMeuDia(): void {
  // Falha aqui não é erro: a rota importa de novo quando abrir.
  void import("./TodayPage.js").catch(() => undefined);
}

/** Além disso o pedido antecipado está velho e a tela busca de novo. */
const VALIDADE_MS = 10_000;

let antecipado: { pedido: Promise<TodayOverviewDto>; feitoEm: number } | null = null;

export function anteciparMeuDia(): void {
  const pedido = getTodayOverview();
  // Quem consome trata o erro; isto só evita "rejeição não tratada" enquanto ninguém consumiu.
  pedido.catch(() => undefined);
  antecipado = { pedido, feitoEm: Date.now() };
}

/** Entrega o pedido antecipado UMA vez; depois (ou sem ele) busca normalmente. */
export function buscarMeuDia(): Promise<TodayOverviewDto> {
  const guardado = antecipado;
  antecipado = null;
  if (guardado && Date.now() - guardado.feitoEm < VALIDADE_MS) return guardado.pedido;
  return getTodayOverview();
}

export function esquecerMeuDiaAntecipado(): void {
  antecipado = null;
}

import { SetMetadata } from "@nestjs/common";
import { HEAVY_ROUTE_METADATA } from "./global-rate-limit.guard.js";

/**
 * Fase 3 (doc 14 §2, escopo 5 / A10) — marca uma rota como **pesada**, sujeita à cota apertada do
 * `GlobalRateLimitGuard` em vez da cota generosa da interface.
 *
 * Critério para marcar: a requisição custa caro por si só — carrega muito em memória, faz varredura
 * ampla no banco, ou dispara trabalho externo. Não é "rota importante"; é "rota que algumas
 * chamadas simultâneas derrubam".
 *
 * O primeiro caso é a exportação de tenant, e o §4.3 item 7 descreve exatamente por quê: ela é
 * síncrona, lê o tenant inteiro numa transação e serializa duas vezes (checksum + resposta), então
 * alguns pedidos simultâneos derrubam o processo por memória. Até ela virar job assíncrono, esta
 * cota é a contenção real.
 */
export const HeavyRoute = () => SetMetadata(HEAVY_ROUTE_METADATA, true);

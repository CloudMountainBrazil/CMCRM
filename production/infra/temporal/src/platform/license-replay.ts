/**
 * Anti-replay da licença do CMSaaS. A assinatura Ed25519 prova a origem, não a atualidade: uma
 * resposta antiga e autêntica verificaria igual. Recusa a licença mais velha que a gravada E a
 * igual: o CMSaaS assina um `issued_at` novo a cada pedido (medido no DEV em 31/12/2026), então o
 * mesmo instante de novo é a mesma resposta reapresentada.
 *
 * - nada gravado (primeiro boot) ou gravado ilegível: aceita — não há o que comparar;
 * - `issued_at` novo ilegível com algo gravado: recusa — não dá para provar que é mais novo.
 */
export function licencaEhReplay(emitidaAgora: string, gravada: Date | string | null | undefined): boolean {
  if (gravada === null || gravada === undefined) return false;
  const gravadaMs = new Date(gravada).getTime();
  if (Number.isNaN(gravadaMs)) return false;
  const agoraMs = Date.parse(emitidaAgora);
  if (Number.isNaN(agoraMs)) return true;
  return agoraMs <= gravadaMs;
}

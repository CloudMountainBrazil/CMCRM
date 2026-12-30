/**
 * R2-08 (dono, 30/12/2026): antes do clique a tela só avisa que a ação usa IA e gera custo;
 * não há segundo aceite.
 */
export const TEXTO_DO_AVISO_DE_CUSTO = "Usa IA e gera custo no saldo do ciclo.";

export function AvisoDeCustoDeIa({ children }: { children?: string }) {
  return (
    <p className="font-sans type-aux text-text-muted">{children ?? TEXTO_DO_AVISO_DE_CUSTO}</p>
  );
}

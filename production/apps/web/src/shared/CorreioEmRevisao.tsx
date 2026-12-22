/** Aviso único das telas de e-mail enquanto a leitura de caixas está desligada (22/12/2026). */
export function CorreioEmRevisao() {
  return (
    <p
      role="note"
      data-testid="correio-em-revisao"
      className="rounded-lg border border-border bg-warning-bg px-3 py-2 font-sans type-aux text-text"
    >
      A integração de e-mail está em revisão: o CMCRM não lê nem sincroniza caixas. O envio continua
      funcionando, e as conversas já guardadas seguem como estão.
    </p>
  );
}

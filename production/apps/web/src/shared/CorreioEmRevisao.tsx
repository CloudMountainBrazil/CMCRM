/** Aviso único das telas de e-mail: o CMCRM não é mais um programa de e-mail (R1-02). */
export function CorreioEmRevisao() {
  return (
    <p
      role="note"
      data-testid="correio-em-revisao"
      className="rounded-lg border border-border bg-warning-bg px-3 py-2 font-sans type-aux text-text"
    >
      O CMCRM não lê, não escreve e não responde e-mail. As conversas já guardadas ficam para
      consulta e aceitam nota interna; o contato novo se registra como atividade.
    </p>
  );
}

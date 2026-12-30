/** Qualificação do quadro societário: dado da consulta, separado do cargo (R4-8.2). */
export function QualificacaoSocietaria({
  qualificacao,
  fonte,
  em,
}: {
  qualificacao?: string | null;
  fonte?: string | null;
  em?: string | null;
}) {
  if (!qualificacao) return null;
  const origem = fonte === "brasilapi" ? "Receita Federal (BrasilAPI)" : (fonte ?? "consulta");
  const data = em ? `, consulta de ${new Date(em).toLocaleDateString("pt-BR")}` : "";
  return (
    <span className="block font-sans type-aux text-text-muted">
      Qualificação societária: {qualificacao} · {origem}
      {data}
    </span>
  );
}

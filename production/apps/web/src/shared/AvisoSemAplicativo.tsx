/** "Conectar" sem o aplicativo do fornecedor cadastrado não tem o que iniciar: a tela diz isso. */
export function AvisoSemAplicativo({
  fornecedor,
  connection,
}: {
  fornecedor: string;
  connection: { appConfigured?: boolean; status: string };
}) {
  if (connection.appConfigured !== false || connection.status === "conectado") return null;
  return (
    <p className="font-sans type-aux text-text-muted">
      A conexão com {fornecedor} ainda não está configurada nesta instalação: falta o cadastro do
      aplicativo. Peça a quem instalou o sistema.
    </p>
  );
}

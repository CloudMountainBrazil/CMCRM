import cmiamLogo from "../../assets/cmiam-logo-light.svg";

/**
 * "Abrir o CMIaM" — o único botão que leva do produto ao console. O endereço chega pronto em
 * `cmiamAdminUrl` (`GET /session`): é lá, em `IdentityController`, o ponto único que o monta.
 */
export function AbrirCmiam({
  url,
  compacto,
  nome,
  testId,
}: {
  url: string;
  /** Linha de tabela: sem a logo. */
  compacto?: boolean;
  /** Conta da linha, para o leitor de tela distinguir os botões. */
  nome?: string;
  testId?: string;
}) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={nome ? `Abrir o CMIaM: ${nome}` : "Abrir o CMIaM"}
      data-testid={testId}
      className="inline-flex flex-shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-border bg-white px-3 py-1.5 font-sans type-button text-accent hover:bg-mist focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
    >
      {compacto ? null : <img src={cmiamLogo} alt="Logo do CMIaM" className="h-6 w-auto" />}
      <span>Abrir o CMIaM</span>
    </a>
  );
}

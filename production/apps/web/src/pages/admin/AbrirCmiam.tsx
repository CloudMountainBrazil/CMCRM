import cmiamLogo from "../../assets/cmiam-logo-light.svg";

export type PaginaDoCmiam = "pessoas" | "perfis" | "equipes" | "geral";

/**
 * `cmiamAdminUrl` é a entrada geral do console (`…/admin?look=cmcrm`); aqui sai o endereço da
 * página certa. Com `externalId`, a ficha da pessoa. Endereço que não se deixa interpretar volta
 * como veio.
 */
export function paginaDoCmiam(url: string, pagina: PaginaDoCmiam, externalId?: string | null) {
  if (pagina === "geral") return url;
  try {
    const destino = new URL(url);
    destino.pathname = `${destino.pathname.replace(/\/$/, "")}/${pagina}`;
    if (pagina === "pessoas") {
      if (externalId) destino.pathname += `/${encodeURIComponent(externalId)}`;
    } else {
      destino.searchParams.set("produto", "cmcrm");
    }
    return destino.toString();
  } catch {
    return url;
  }
}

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
      className="inline-flex max-w-full items-center justify-center gap-2 rounded-lg text-center sm:flex-shrink-0 sm:whitespace-nowrap border border-border bg-white px-3 py-1.5 font-sans type-button text-accent hover:bg-mist focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
    >
      {compacto ? null : <img src={cmiamLogo} alt="Logo do CMIaM" className="h-6 w-auto" />}
      <span>Abrir o CMIaM</span>
      <span aria-hidden="true">↗</span>
    </a>
  );
}

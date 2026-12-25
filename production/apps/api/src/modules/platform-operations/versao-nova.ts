/**
 * Dono, 25/12/2026: só se oferece versão nova que existe e é mais nova que a que está no ar. Sem
 * git dentro da imagem, a régua é a data: publicada depois de a imagem em execução ser construída.
 * Sem uma das duas datas não há como afirmar, e nada é oferecido.
 */
export function ehVersaoNova(
  release: { codeRef: string | null; publicadaEm: Date | string | null },
  noAr: { sha: string | undefined; construidaEm: string | undefined },
): boolean {
  if (!release.codeRef || !release.publicadaEm) return false;
  if (noAr.sha && noAr.sha.startsWith(release.codeRef)) return false;
  const publicada = new Date(release.publicadaEm).getTime();
  const construida = noAr.construidaEm ? new Date(noAr.construidaEm).getTime() : Number.NaN;
  return publicada > construida;
}

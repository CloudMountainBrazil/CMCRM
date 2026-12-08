/**
 * PDF de uma página, escrito à mão, para os documentos da semente de demonstração. O conteúdo é
 * sempre declarado como fictício; nada aqui vem de documento de cliente.
 */
export function gerarPdfFicticio(titulo: string): Buffer {
  // Fontes padrão do PDF não têm acento no WinAnsi simples deste gerador: só ASCII no fluxo.
  const ascii = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[()\\]/g, " ");
  const linhas = [
    ascii(titulo),
    "DOCUMENTO FICTICIO - SEMENTE DE DEMONSTRACAO DO CMCRM",
    "Sem valor comercial ou juridico.",
  ];
  const fluxo = [
    "BT",
    "/F1 14 Tf",
    "72 760 Td",
    ...linhas.flatMap((linha, i) => (i === 0 ? [`(${linha}) Tj`] : ["0 -24 Td", `(${linha}) Tj`])),
    "ET",
  ].join("\n");
  const objetos = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(fluxo)} >>\nstream\n${fluxo}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let corpo = "%PDF-1.4\n";
  const posicoes: number[] = [];
  objetos.forEach((conteudo, i) => {
    posicoes.push(Buffer.byteLength(corpo));
    corpo += `${i + 1} 0 obj\n${conteudo}\nendobj\n`;
  });
  const inicioXref = Buffer.byteLength(corpo);
  corpo += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
  for (const p of posicoes) corpo += `${String(p).padStart(10, "0")} 00000 n \n`;
  corpo += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${inicioXref}\n%%EOF\n`;
  return Buffer.from(corpo, "latin1");
}

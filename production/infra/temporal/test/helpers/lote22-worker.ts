/**
 * LOTE22: um processo worker de verdade, só com o entregador. A leitura de disco de um arquivo
 * `EIO-…`, `ENOMEM-…`, `EMFILE-…` ou `SEMCODIGO-…` falha, depois de avisar o teste.
 */
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const real = fs.promises.readFile.bind(fs.promises) as (...a: unknown[]) => Promise<unknown>;
fs.promises.readFile = (async (caminho: unknown, ...resto: unknown[]) => {
  const codigo = /(EIO|ENOMEM|EMFILE|SEMCODIGO)-/.exec(String(caminho))?.[1];
  if (!codigo) return real(caminho, ...resto);
  await fetch(`${process.env.PRESALES_BASE_URL}/leitura`);
  throw Object.assign(new Error(codigo), codigo === "SEMCODIGO" ? {} : { code: codigo });
}) as typeof fs.promises.readFile;
syncBuiltinESMExports();

const { getDb } = await import("../../src/shared/db.js");
const { iniciarEntregador } = await import("../../src/presales/entregador.js");
iniciarEntregador(getDb(), (erro) => console.log(erro));
setInterval(() => {}, 1000);

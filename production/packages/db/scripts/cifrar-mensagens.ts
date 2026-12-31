import "dotenv/config";
import { createDb, createPool } from "../src/db.js";
import {
  cifrarMensagensAntigas,
  conferirChaveDeMensagens,
  contarEmClaro,
} from "../src/message-crypto.js";

/**
 * Cifra as conversas gravadas antes da cifra (R11-03). Uso, com a chave já configurada:
 *   APP_DATABASE_URL=… MESSAGE_ENCRYPTION_KEYS=… tsx scripts/cifrar-mensagens.ts <organização>…
 * Uma organização por argumento. Idempotente e retomável; não apaga nada. Sai com erro se a chave
 * não abrir o que já está cifrado ou se sobrar texto em claro. Roteiro: infra/dedicated/INSTALACAO.md.
 */
async function main() {
  const organizacoes = process.argv.slice(2);
  const url = process.env.APP_DATABASE_URL;
  if (!url || organizacoes.length === 0) {
    throw new Error("informe APP_DATABASE_URL e ao menos um id de organização");
  }
  const db = createDb(createPool(url, 1));
  try {
    for (const id of organizacoes) {
      const chave = await conferirChaveDeMensagens(db, id);
      console.log(
        chave
          ? `${id}: chave conferida contra ${chave} amostra(s) já cifrada(s)`
          : `${id}: nada cifrado ainda; a chave é a do ambiente deste contêiner`,
      );
      console.log(`${id}: em claro antes ${JSON.stringify(await contarEmClaro(db, id))}`);
      console.log(`${id}: ${await cifrarMensagensAntigas(db, id)} registro(s) cifrado(s)`);
      console.log(`${id}: em claro depois ${JSON.stringify(await contarEmClaro(db, id))}`);
    }
  } finally {
    await db.destroy();
  }
}

await main();

import "dotenv/config";
import { createDb, createPool } from "../src/db.js";
import { cifrarMensagensAntigas } from "../src/message-crypto.js";

/**
 * Cifra as conversas gravadas antes da cifra (R11-03). Uso, com a chave já configurada:
 *   APP_DATABASE_URL=… MESSAGE_ENCRYPTION_KEYS=… tsx scripts/cifrar-mensagens.ts <organização>…
 * Uma organização por argumento. Idempotente; não apaga nada.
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
      console.log(`${id}: ${await cifrarMensagensAntigas(db, id)} registro(s) cifrado(s)`);
    }
  } finally {
    await db.destroy();
  }
}

await main();

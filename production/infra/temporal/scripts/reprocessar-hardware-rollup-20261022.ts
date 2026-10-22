import "dotenv/config";
import { runHardwareRollup } from "../src/activities.js";

async function main() {
  let total = { buckets: 0, amostrasApagadas: 0, bucketsComErro: 0 };
  for (let i = 0; i < 1000; i++) {
    const r = await runHardwareRollup();
    total.buckets += r.buckets;
    total.amostrasApagadas += r.amostrasApagadas;
    total.bucketsComErro += r.bucketsComErro;
    if (r.buckets === 0 && r.bucketsComErro === 0) break;
    console.log(`[reprocessar] rodada ${i + 1}:`, r);
  }
  console.log("[reprocessar] total:", total);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });

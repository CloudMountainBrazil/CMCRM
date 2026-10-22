import "dotenv/config";
import { createDb, createPool } from "db";
import { SystemHealthService } from "../src/modules/system-health/system-health.service.js";
import { SystemHealthController } from "../src/modules/system-health/system-health.controller.js";

async function main() {
  const url = process.env.APP_DATABASE_URL;
  if (!url) throw new Error("APP_DATABASE_URL ausente");
  const db = createDb(createPool(url, 2));
  const controller = new SystemHealthController(new SystemHealthService(db));

  const agora = new Date();
  const trintaDias = new Date(agora.getTime() - 30 * 24 * 60 * 60 * 1000);

  const corpo = await controller.getHardware(trintaDias.toISOString(), agora.toISOString(), "day");
  console.log(JSON.stringify(corpo, null, 2));

  await db.destroy();
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });

import "dotenv/config";
import { makeClient } from "../src/client-helper.js";

async function main() {
  const client = await makeClient();
  for (const tag of ["old", "new"]) {
    const handle = client.workflow.getHandle(`upgrade-demo-${tag}`);
    const result = await handle.result();
    console.log(`[check-upgrade-demo] upgrade-demo-${tag} => ${result}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

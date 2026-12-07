import { runVerifyErasureLedger } from "../src/erasure-ledger-cli.js";

runVerifyErasureLedger(process.env, (l) => console.log(l))
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : "erro");
    process.exit(1);
  });

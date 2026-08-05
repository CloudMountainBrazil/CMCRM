import "dotenv/config";
import { eicarBuffer } from "../src/scan/eicar.js";
import { createClamavDockerScan } from "../src/scan/clamavDockerScan.js";

// Tenta uma prova REAL contra um container ClamAV via Docker. Ver ADR 0010 SS4 para o resultado
// real desta tentativa (pode ficar adiado por tempo de download da base de assinaturas via
// freshclam, nao por credencial - ClamAV nao precisa de nenhuma).
async function main() {
  const containerName = process.env.CLAMAV_DOCKER_CONTAINER ?? "cmcrm-spike10-clamav";
  const scanner = createClamavDockerScan(containerName);

  console.log("[prove-scan] testando arquivo limpo...");
  const cleanResult = await scanner.scan(Buffer.from("documento comercial legitimo, sem malware"));
  console.log("[prove-scan] resultado (limpo):", cleanResult);

  console.log("[prove-scan] testando string EICAR (padrao publico de teste de antivirus)...");
  const infectedResult = await scanner.scan(eicarBuffer());
  console.log("[prove-scan] resultado (EICAR):", infectedResult);
}

main().catch((err) => {
  console.error("[prove-scan] falhou:", err.message ?? err);
  process.exit(1);
});

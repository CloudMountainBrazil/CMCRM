import { writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";

const execFileAsync = promisify(execFile);

export type ScanVerdict = "clean" | "infected" | "error";

export interface ScanResult {
  verdict: ScanVerdict;
  signature?: string;
  raw?: string;
}

/**
 * Porta literal de `prototype/packages/spike-10-documents-meetings/src/scan/
 * clamavDockerScan.ts` (ADR 0010 §4.3) — `docker cp` + `docker exec clamdscan`, container
 * REAL (`cmcrm-prod-clamav`, subido nesta fase, mesmo padrão de infraestrutura em container
 * isolado dos demais serviços `cmcrm-prod-*`), nunca uma simulação de resposta. Diferente do
 * spike (cuja activity de scan usava um atalho de checagem de string EICAR embutida "sem
 * depender do container ClamAV estar de pé durante o worker de longa duração", ADR 0010 §4.3
 * comentário original): em produção o container `cmcrm-prod-clamav` é um serviço persistente
 * de mesma disciplina de uptime que `cmcrm-prod-postgres`/`cmcrm-prod-temporal` — chamando o
 * adapter real de verdade dentro da activity, não o atalho do spike (doc 00 §5 regra 7,
 * "nenhuma integração externa conta como concluída só por mock").
 */
function execErrorStdout(err: unknown): string {
  return typeof err === "object" && err !== null && "stdout" in err && typeof (err as { stdout?: unknown }).stdout === "string"
    ? (err as { stdout: string }).stdout
    : "";
}

// CMCRM-P1-007 (corrigido): o caminho DENTRO do container era fixo (`/tmp/sample`) — duas
// activities concorrentes (upload de documento + sync de anexo IMAP chamam a mesma função,
// achado real em `activities.ts`/`imap-sync.ts`) escrevendo ao mesmo tempo faziam a
// `docker cp` de uma sobrescrever o arquivo da outra antes do respectivo `clamdscan` rodar —
// veredito de malware podia sair trocado entre dois arquivos concorrentes. Nome único por
// chamada (mesmo `randomUUID` já usado em outros pontos do backend) elimina a colisão; a
// limpeza do arquivo no container evita também acumular amostras (potencialmente sensíveis)
// indefinidamente em `/tmp` do container.
export async function scanWithClamav(containerName: string, data: Buffer): Promise<ScanResult> {
  const tmpDir = await mkdtemp(join(tmpdir(), "cmcrm-clamav-scan-"));
  const filePath = join(tmpDir, "sample");
  const containerPath = `/tmp/cmcrm-scan-${randomUUID()}`;
  try {
    await writeFile(filePath, data);
    await execFileAsync("docker", ["cp", filePath, `${containerName}:${containerPath}`]);
    try {
      const { stdout } = await execFileAsync("docker", ["exec", containerName, "clamdscan", "--no-summary", containerPath]);
      return { verdict: "clean", raw: stdout.trim() };
    } catch (err) {
      const stdout = execErrorStdout(err);
      // clamdscan sai com código 1 quando encontra vírus — não é um erro de execução.
      // eslint-disable-next-line sonarjs/super-linear-regex -- saída de processo local (clamdscan), tamanho e formato controlados, sem entrada de rede.
      const match = /:\s*(.+?)\s+FOUND/.exec(stdout);
      if (match) return { verdict: "infected", signature: match[1], raw: stdout.trim() };
      return { verdict: "error", raw: stdout || String(err instanceof Error ? err.message : err) };
    } finally {
      await execFileAsync("docker", ["exec", containerName, "rm", "-f", containerPath]).catch(() => undefined);
    }
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

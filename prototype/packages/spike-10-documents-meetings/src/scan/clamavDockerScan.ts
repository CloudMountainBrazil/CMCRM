import { writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ScanProvider, ScanResult } from "./types.js";

const execFileAsync = promisify(execFile);

// Adapter real de ScanProvider — container ClamAV rodando via Docker (mesmo padrão de
// infraestrutura em container isolado já usado pelos Spikes 2/3/4, nenhuma credencial
// necessária, só recurso local). `clamdscan` é executado DENTRO do container contra um arquivo
// montado, não uma chamada simulada.
export function createClamavDockerScan(containerName: string): ScanProvider {
  return {
    id: "clamav-docker",

    async scan(data: Buffer): Promise<ScanResult> {
      const tmpDir = await mkdtemp(join(tmpdir(), "cmcrm-spike10-scan-"));
      const filePath = join(tmpDir, "sample");
      try {
        await writeFile(filePath, data);
        await execFileAsync("docker", ["cp", filePath, `${containerName}:/tmp/sample`]);
        try {
          const { stdout } = await execFileAsync("docker", [
            "exec",
            containerName,
            "clamdscan",
            "--no-summary",
            "/tmp/sample",
          ]);
          return { verdict: "clean", raw: stdout.trim() };
        } catch (err: any) {
          const stdout: string = err.stdout ?? "";
          // clamdscan sai com código 1 quando encontra vírus — não é um erro de execução.
          const match = /\/tmp\/sample:\s*(.+?)\s+FOUND/.exec(stdout);
          if (match) {
            return { verdict: "infected", signature: match[1], raw: stdout.trim() };
          }
          return { verdict: "error", raw: stdout || String(err.message ?? err) };
        }
      } finally {
        await rm(tmpDir, { recursive: true, force: true });
      }
    },
  };
}

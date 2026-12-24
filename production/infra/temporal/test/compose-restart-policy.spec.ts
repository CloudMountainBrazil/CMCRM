import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * C-CRM-OPS-02 (07/12/2026): depois do reinício do host da demo, o `proxy` voltou `Exited (0)` e
 * precisou de `docker start`. Todo serviço de longa duração dos compose de instalação, de
 * desenvolvimento e de observabilidade declara `restart: unless-stopped` (ou `always`); o único
 * que roda e sai (`glitchtip-migrate`) declara `"no"` de propósito. Fragmentos que só estendem
 * outro arquivo (sem `image:`/`build:`) não são serviços completos e ficam de fora.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "../..");
const COMPOSES = [
  "dedicated/docker-compose.install.yml",
  "dedicated/docker-compose.yml",
  "temporal/docker-compose.yml",
  "observability/docker-compose.yml",
];
const ONE_SHOT = new Set(["glitchtip-migrate"]);

interface Service {
  name: string;
  restart: string | null;
  complete: boolean;
}

export function parseServices(text: string): Service[] {
  const lines = text.split("\n");
  const out: Service[] = [];
  let inServices = false;
  let cur: Service | null = null;
  for (const line of lines) {
    if (/^services:\s*$/.test(line)) {
      inServices = true;
      continue;
    }
    if (inServices && /^\S/.test(line) && !line.startsWith("#")) inServices = false;
    if (!inServices) continue;
    const head = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (head) {
      cur = { name: head[1]!, restart: null, complete: false };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    const r = /^ {4}restart:\s*"?([a-z-]+)"?\s*(#.*)?$/.exec(line);
    if (r) cur.restart = r[1]!;
    if (/^ {4}(image|build):/.test(line)) cur.complete = true;
  }
  return out;
}

describe("política de restart dos serviços de longa duração", () => {
  it("o parser enxerga um serviço sem restart (prova que o teste pega o defeito)", () => {
    const s = parseServices("services:\n  proxy:\n    image: nginx\n  web:\n    image: x\n    restart: unless-stopped\n");
    expect(s.find((x) => x.name === "proxy")?.restart).toBeNull();
    expect(s.find((x) => x.name === "web")?.restart).toBe("unless-stopped");
  });

  for (const rel of COMPOSES) {
    it(`${rel}: todo serviço tem restart unless-stopped/always`, () => {
      const services = parseServices(readFileSync(path.join(ROOT, rel), "utf8")).filter((s) => s.complete);
      expect(services.length).toBeGreaterThan(0);
      const sem = services
        .filter((s) => !ONE_SHOT.has(s.name) && !["unless-stopped", "always"].includes(s.restart ?? ""))
        .map((s) => s.name);
      expect(sem).toEqual([]);
    });
  }

  it("o logrotate do proxy não usa docker kill/stop (anula o unless-stopped na partida)", () => {
    const commands = readFileSync(path.join(ROOT, "dedicated/logrotate-cmcrm-proxy"), "utf8")
      .split("\n")
      .filter((l) => !l.trim().startsWith("#"))
      .join("\n");
    expect(commands).not.toMatch(/docker\s+(compose\s+)?(kill|stop)\b/);
    expect(commands).toContain("docker exec cmcrm-dedicated-proxy nginx -s reopen");
  });

  it("o proxy da instalação por imagem está coberto", () => {
    const s = parseServices(readFileSync(path.join(ROOT, COMPOSES[0]!), "utf8"));
    expect(s.find((x) => x.name === "proxy")?.restart).toBe("unless-stopped");
  });
});

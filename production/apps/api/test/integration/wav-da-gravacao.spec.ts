import fastifyMultipart from "@fastify/multipart";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readSingleUpload } from "../../src/modules/shared/multipart-upload.js";
import { detectMimeType } from "../../src/modules/documents/storage/mime.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/** L6/L7: a gravação em WAV entra com os tipos que os navegadores mandam, pelo multipart real. */
describe("gravação WAV pelo multipart", () => {
  const app = Fastify();
  let org: SyntheticOrg;
  let url: string;
  const wav = Buffer.concat([
    Buffer.from("RIFF"),
    Buffer.from([36, 0, 0, 0]),
    Buffer.from("WAVEfmt "),
    Buffer.alloc(28),
  ]);

  beforeAll(async () => {
    org = await createSyntheticOrg("l7-wav");
    await app.register(fastifyMultipart);
    app.post("/gravacao", async (request, reply) => {
      try {
        const file = await readSingleUpload(request, getAppDb(), tenantOf(org), "gravacao");
        return {
          mime: file.declaredMimeType,
          detectado: detectMimeType(file.data),
          bytes: file.data.length,
        };
      } catch (err) {
        return reply.code(400).send({ message: (err as Error).message });
      }
    });
    url = await app.listen({ port: 0, host: "127.0.0.1" });
  });

  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function enviar(tipo: string, data: Buffer) {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(data)], { type: tipo }), "reuniao.wav");
    const res = await fetch(`${url}/gravacao`, { method: "POST", body: form });
    return { status: res.status, corpo: (await res.json()) as Record<string, unknown> };
  }

  it.each(["audio/wav", "audio/x-wav", "audio/vnd.wave"])("aceita %s como audio/wav", async (t) => {
    const r = await enviar(t, wav);
    expect(r.status).toBe(200);
    expect(r.corpo).toEqual({ mime: "audio/wav", detectado: "audio/wav", bytes: wav.length });
  });

  it("recusa o que se diz WAV e não é", async () => {
    const r = await enviar(
      "audio/vnd.wave",
      Buffer.from("MZ isto não é áudio nenhum, é outra coisa"),
    );
    expect(r.status).toBe(400);
  });
});

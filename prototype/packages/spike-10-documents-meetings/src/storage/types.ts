// Abstração S3-compatible (doc 06 §12.2) + regras de doc 06 §12.3: URLs assinadas, bucket
// privado, checksum, MIME real, limites, lifecycle, retenção, criptografia, isolamento, scan,
// nenhuma URL externa permanente do provedor.

export interface StoredObjectMeta {
  key: string;
  organizationId: string;
  sizeBytes: number;
  checksumSha256: string;
  detectedMimeType: string;
  declaredMimeType: string;
  createdAt: string;
}

export interface SignedUrl {
  url: string;
  expiresAt: string;
}

export interface StorageProvider {
  readonly id: string;
  /** Grava o objeto e devolve os metadados reais (checksum e MIME detectados, não confiados do chamador). */
  putObject(input: {
    organizationId: string;
    key: string;
    data: Buffer;
    declaredMimeType: string;
  }): Promise<StoredObjectMeta>;
  /** URL assinada com expiração — nunca uma URL pública permanente do provedor (doc 06 §12.3). */
  getSignedUrl(input: { organizationId: string; key: string; expiresInSeconds: number }): Promise<SignedUrl>;
  deleteObject(input: { organizationId: string; key: string }): Promise<void>;
}

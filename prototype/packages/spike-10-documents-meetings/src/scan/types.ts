export type ScanVerdict = "clean" | "infected" | "error";

export interface ScanResult {
  verdict: ScanVerdict;
  signature?: string; // nome da assinatura detectada, quando infected
  raw?: string;
}

export interface ScanProvider {
  readonly id: string;
  scan(data: Buffer): Promise<ScanResult>;
}

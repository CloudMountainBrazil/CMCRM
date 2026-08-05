// String de teste EICAR (European Institute for Computer Antivirus Research) — padrão público
// e seguro da indústria, reconhecido por QUALQUER antivírus real como "vírus de teste", nunca
// executável nem malicioso de fato. Usar isto em vez de uma amostra de malware real é a forma
// correta e segura de testar um scanner de verdade (documentado pelo próprio ClamAV).
export const EICAR_TEST_STRING =
  "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

export function eicarBuffer(): Buffer {
  return Buffer.from(EICAR_TEST_STRING, "ascii");
}

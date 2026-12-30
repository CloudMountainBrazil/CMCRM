import { useState } from "react";
import { conferirFoto, enviarFoto, type TipoComFoto } from "../api/photos.js";

/**
 * Foto escolhida ao CRIAR o cadastro: conferida antes de criar (arquivo ruim mantém o formulário)
 * e enviada depois que o cadastro existe.
 */
export function useFotoNaCriacao() {
  const [arquivo, setArquivo] = useState<File | null>(null);
  /** O cadastro saiu e a foto não: o formulário não pode criar outro. */
  const [criadoSemFoto, setCriadoSemFoto] = useState(false);
  return {
    setArquivo,
    criadoSemFoto,
    limpar() {
      setArquivo(null);
      setCriadoSemFoto(false);
    },
    async conferir() {
      if (arquivo) await conferirFoto(arquivo);
    },
    /** `null` quando deu certo (ou não havia foto); senão a frase para a tela. */
    async enviar(tipo: TipoComFoto, id: string): Promise<string | null> {
      if (!arquivo) return null;
      try {
        await enviarFoto(tipo, id, arquivo);
        return null;
      } catch {
        setCriadoSemFoto(true);
        return "O cadastro foi criado, mas a foto não foi enviada. Feche e envie a foto em Editar.";
      }
    },
  };
}

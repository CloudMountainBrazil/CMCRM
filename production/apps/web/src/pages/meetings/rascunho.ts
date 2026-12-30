import type { MeetingSituation } from "../../api/meeting-record.js";

export interface Escolha {
  marcada: boolean;
  titulo: string;
  responsavel: string;
  prazo: string;
}

export interface Rascunho {
  registro: { situation: MeetingSituation; outcome: string; notesText: string } | null;
  escolhas: Record<string, Escolha>;
}

/**
 * O que a pessoa digitou e ainda não salvou sobrevive à troca de tela. Fica só na memória da
 * aba: recarregar ou sair descarta, e nada de reunião vai para o armazenamento do navegador.
 */
const porReuniao = new Map<string, Rascunho>();

export function rascunhoDa(meetingId: string): Rascunho {
  let atual = porReuniao.get(meetingId);
  if (!atual) {
    atual = { registro: null, escolhas: {} };
    porReuniao.set(meetingId, atual);
  }
  return atual;
}

export function guardarRascunho(meetingId: string, parte: Partial<Rascunho>): void {
  porReuniao.set(meetingId, { ...rascunhoDa(meetingId), ...parte });
}

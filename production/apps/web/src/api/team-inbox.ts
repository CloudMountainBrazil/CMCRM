import { apiGet, apiPost } from "./client.js";

export interface TeamPersonDto {
  id: string;
  name: string;
  active: boolean;
  last: string | null;
}
export interface TeamGroupDto {
  id: string;
  name: string;
  last: string | null;
  canManage: boolean;
  members: Array<{ id: string; name: string; active: boolean }>;
}
export interface TeamLetterDto {
  id: string;
  mine: boolean;
  author: string;
  sentAt: string;
  text: string;
}
export interface TeamHistoryDto {
  rows: TeamLetterDto[];
  before: string | null;
}
export type TeamTarget = { peer: string } | { group: string };

export const teamOverview = () =>
  apiGet<{ people: TeamPersonDto[]; groups: TeamGroupDto[] }>("/team-inbox");
export const findTeamLetters = (target: TeamTarget, query: string, before?: string) =>
  apiPost<TeamHistoryDto>("/team-inbox/find", { ...target, query, before });
export const sendTeamLetter = (target: TeamTarget, text: string, requestId: string) =>
  apiPost<{ id: string }>("/team-inbox/send", { ...target, text, requestId });
export const createTeamGroup = (name: string, members: string[], chave?: string) =>
  apiPost<{ id: string }>("/team-inbox/groups", { name, members }, chave);
export const changeTeamMembers = (id: string, change: { add?: string[]; remove?: string[] }) =>
  apiPost<void>(`/team-inbox/groups/${id}/members`, change);

import type { PersonDetailDto } from "../../api/people.js";

/** R4-3-007: nascimento (dia e mês, ano só se souber), lembrete e redes, tudo opcional. */
export interface CamposPessoaisValor {
  dia: string;
  mes: string;
  ano: string;
  lembrete: boolean;
  linkedin: string;
  redes: string;
}

export const CAMPOS_PESSOAIS_VAZIOS: CamposPessoaisValor = {
  dia: "",
  mes: "",
  ano: "",
  lembrete: false,
  linkedin: "",
  redes: "",
};

export const MESES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

export function valorDaPessoa(person: PersonDetailDto): CamposPessoaisValor {
  return {
    dia: person.birthDay ? String(person.birthDay) : "",
    mes: person.birthMonth ? String(person.birthMonth) : "",
    ano: person.birthYear ? String(person.birthYear) : "",
    lembrete: person.birthdayReminder ?? false,
    linkedin: person.linkedinUrl ?? "",
    redes: (person.socialLinks ?? []).join("\n"),
  };
}

const ehLink = (texto: string) => /^https?:\/\/[^\s]+$/i.test(texto) && texto.includes(".");

/** O que vai para a API, ou a frase do que está errado. */
export function lerCamposPessoais(v: CamposPessoaisValor) {
  const dia = v.dia.trim();
  const ano = v.ano.trim();
  if ((dia === "") !== (v.mes === "") || (ano !== "" && dia === "")) {
    return { erro: "Para o nascimento, informe dia e mês (o ano é opcional)." } as const;
  }
  const redes = v.redes
    .split("\n")
    .map((linha) => linha.trim())
    .filter(Boolean);
  const linkedin = v.linkedin.trim();
  if ([...redes, ...(linkedin ? [linkedin] : [])].some((link) => !ehLink(link))) {
    return { erro: "Os links começam com http:// ou https://." } as const;
  }
  return {
    erro: null,
    birth: dia
      ? { day: Number(dia), month: Number(v.mes), ...(ano ? { year: Number(ano) } : {}) }
      : null,
    birthdayReminder: dia ? v.lembrete : false,
    linkedinUrl: linkedin || null,
    socialLinks: redes,
  } as const;
}

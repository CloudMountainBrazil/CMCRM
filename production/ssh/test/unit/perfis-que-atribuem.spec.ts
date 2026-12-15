import { describe, expect, it } from "vitest";
import {
  perfilComercialPodeAtribuir,
  perfilComercialPodeSerDono,
} from "../../src/modules/opportunities/perfis-que-atribuem.js";

describe("CRM-VIDEO5b: quem pode ser dono de oportunidade", () => {
  it("Administrador só técnico não é dono; com perfil comercial é", () => {
    expect(perfilComercialPodeSerDono("org_admin", null)).toBe(false);
    expect(perfilComercialPodeSerDono("org_admin", "pre-vendas")).toBe(false);
    expect(perfilComercialPodeSerDono("org_admin", "diretor-comercial")).toBe(true);
    expect(perfilComercialPodeSerDono("org_admin", "gestor-comercial")).toBe(true);
    expect(perfilComercialPodeSerDono("org_admin", "executivo-comercial")).toBe(true);
  });
  it("Executivo e Gestor seguem; Diretor sem Administrador continua fora", () => {
    expect(perfilComercialPodeSerDono("member", "executivo-comercial")).toBe(true);
    expect(perfilComercialPodeSerDono("member", "gestor-comercial")).toBe(true);
    expect(perfilComercialPodeSerDono("member", "diretor-comercial")).toBe(false);
  });
  it("a regra de QUEM ATRIBUI não mudou: org_admin sempre pode", () => {
    expect(perfilComercialPodeAtribuir("org_admin", null)).toBe(true);
  });
});

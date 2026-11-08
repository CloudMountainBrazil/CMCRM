import { BadRequestException, type ValidationError } from "@nestjs/common";

/**
 * CMCRM-024 (QA E2E 08/11/2026): o `ValidationPipe` global (`main.ts`) sem `exceptionFactory`
 * devolve a mensagem padrão do `class-validator`, sempre em inglês e sempre com o nome TÉCNICO
 * do campo ("value must not be less than 0") — vaza pra qualquer tela que exiba erro de 400
 * (oportunidade, evento, produto, empresa, tarefa...) e pro Swagger. Esta fábrica substitui o
 * texto de cada `ValidationError` por uma frase em pt-BR, usando um rótulo de negócio quando
 * cadastrado em `ROTULOS_DE_CAMPO` e, senão, o nome do campo convertido de camelCase pra
 * palavras (nunca tão bom quanto um rótulo revisado, mas nunca o identificador cru também).
 */
const ROTULOS_DE_CAMPO: Record<string, string> = {
  value: "o valor",
  name: "o nome",
  title: "o título",
  companyId: "a empresa",
  opportunityId: "a oportunidade",
  ownerUserId: "o responsável",
  presalesUserId: "o responsável de pré-vendas",
  startsAt: "a data de início",
  endsAt: "a data de término",
  expectedCloseDate: "a previsão de fechamento",
  nextActionDate: "a data da próxima ação",
  dealType: "o tipo de negócio",
  pipelineId: "o pipeline",
  stageId: "a etapa",
  currency: "a moeda",
  taxId: "o CNPJ",
};

function rotuloDoCampo(campo: string): string {
  const rotulo = ROTULOS_DE_CAMPO[campo];
  if (rotulo) return rotulo;
  const palavras = campo.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return `o campo "${palavras}"`;
}

function traduzirConstraint(
  campo: string,
  nomeConstraint: string,
  mensagemOriginal: string,
): string {
  const rotulo = rotuloDoCampo(campo);
  switch (nomeConstraint) {
    case "min": {
      const m = /must not be less than ([\d.]+)/.exec(mensagemOriginal);
      return m ? `${rotulo} não pode ser menor que ${m[1]}` : `${rotulo} é inválido`;
    }
    case "max": {
      const m = /must not be greater than ([\d.]+)/.exec(mensagemOriginal);
      return m ? `${rotulo} não pode ser maior que ${m[1]}` : `${rotulo} é inválido`;
    }
    case "minLength": {
      const m = /longer than or equal to (\d+)/.exec(mensagemOriginal);
      return m
        ? `${rotulo} precisa ter pelo menos ${m[1]} caractere(s)`
        : `${rotulo} é muito curto`;
    }
    case "maxLength": {
      const m = /shorter than or equal to (\d+)/.exec(mensagemOriginal);
      return m ? `${rotulo} precisa ter no máximo ${m[1]} caractere(s)` : `${rotulo} é muito longo`;
    }
    case "isNotEmpty":
      return `${rotulo} é obrigatório`;
    case "isString":
      return `${rotulo} precisa ser um texto`;
    case "isNumber":
      return `${rotulo} precisa ser um número`;
    case "isBoolean":
      return `${rotulo} precisa ser verdadeiro ou falso`;
    case "isArray":
      return `${rotulo} precisa ser uma lista`;
    case "isUuid":
      return `${rotulo} precisa ser um identificador válido`;
    case "isEmail":
      return `${rotulo} precisa ser um e-mail válido`;
    case "isISO8601":
      return `${rotulo} precisa ser uma data válida`;
    case "isIn":
      return `${rotulo} tem um valor não permitido`;
    default:
      // Validador CUSTOMIZADO (nome de constraint fora da lista acima, ex.
      // "isValidCnpjIfPresent") -- por convenção deste repositório, um `@ValidatorConstraint`
      // próprio já escreve `defaultMessage()` em pt-BR (ver
      // `companies/dto/is-valid-cnpj-if-present.decorator.ts`); reescrevê-la aqui jogaria
      // fora o texto específico que o próprio decorator já produziu.
      return mensagemOriginal;
  }
}

function montarMensagensDeErro(erros: ValidationError[], prefixo = ""): string[] {
  const mensagens: string[] = [];
  for (const erro of erros) {
    const campo = prefixo ? `${prefixo}.${erro.property}` : erro.property;
    if (erro.constraints) {
      for (const [nomeConstraint, mensagemOriginal] of Object.entries(erro.constraints)) {
        mensagens.push(traduzirConstraint(campo, nomeConstraint, mensagemOriginal));
      }
    }
    if (erro.children && erro.children.length > 0) {
      mensagens.push(...montarMensagensDeErro(erro.children, campo));
    }
  }
  return mensagens;
}

export function exceptionFactoryEmPortugues(erros: ValidationError[]): BadRequestException {
  return new BadRequestException(montarMensagensDeErro(erros));
}

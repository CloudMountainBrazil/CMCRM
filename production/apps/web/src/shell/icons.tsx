import type { SVGProps } from "react";
import logoIcon from "../assets/logo-icon.png";

/**
 * Ícones do App Shell, portados 1:1 dos paths SVG de `design/app-shell-meu-dia-v1.html`
 * para manter paridade visual com o wireframe aprovado no Gate C.
 */
function Icon({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      className={className ? `icon ${className}` : "icon"}
      viewBox="0 0 16 16"
      aria-hidden="true"
      {...props}
    />
  );
}

export function TodayIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <circle cx="8" cy="8" r="3.2" />
      <path d="M8 1.2v1.6M8 13.2v1.6M1.2 8h1.6M13.2 8h1.6M3.3 3.3l1.1 1.1M11.6 11.6l1.1 1.1M12.7 3.3l-1.1 1.1M4.4 11.6l-1.1 1.1" />
    </Icon>
  );
}

export function CommunicationsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M2 3.5h12v7H6.5L3 13.5v-3H2z" />
    </Icon>
  );
}

export function TasksIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
      <path d="M5 8.2l2 2 4-4.4" />
    </Icon>
  );
}

export function MeetingsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <rect x="2.5" y="3" width="11" height="10.5" rx="1.5" />
      <path d="M2.5 6.2h11M5.3 2v2.4M10.7 2v2.4" />
    </Icon>
  );
}

/** Item novo (Fase 11.2, doc 12) — não existia no wireframe original (Gate C), mesma família visual dos demais (grade de calendário do `MeetingsIcon`, com um dia marcado para diferenciar de "Reuniões"). */
export function CalendarIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <rect x="2.5" y="3" width="11" height="10.5" rx="1.5" />
      <path d="M2.5 6.2h11M5.3 2v2.4M10.7 2v2.4" />
      <rect x="9.4" y="8.1" width="2.6" height="2.6" rx="0.5" />
    </Icon>
  );
}

export function ApprovalsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M4 8.4l2.6 2.6L12 5.6" />
      <rect x="2" y="2" width="12" height="12" rx="3" />
    </Icon>
  );
}

export function GroupsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <circle cx="6" cy="6.5" r="2.6" />
      <circle cx="11" cy="9.5" r="2.6" />
    </Icon>
  );
}

export function CompaniesIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <rect x="2.5" y="2.5" width="7" height="11" rx="0.6" />
      <path d="M5 5.3h2M5 7.6h2M5 9.9h2" />
      <path d="M9.5 6.2h4v7.3h-4z" />
    </Icon>
  );
}

export function PeopleIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <circle cx="8" cy="5.5" r="2.4" />
      <path d="M3 13.4c0-2.6 2.2-4 5-4s5 1.4 5 4" />
    </Icon>
  );
}

export function LeadsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M2.5 3h11l-4 5.4v4l-3 1.4v-5.4z" />
    </Icon>
  );
}

export function OpportunitiesIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <polygon points="8,2 14,8 8,14 2,8" />
    </Icon>
  );
}

export function PipelineIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M3 13V6M8 13V3M13 13V9" />
    </Icon>
  );
}

export function ProductsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M8 2l5.2 3v6L8 14 2.8 11V5z" />
      <path d="M2.8 5L8 8l5.2-3M8 8v6" />
    </Icon>
  );
}

export function ProposalsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M4 2.2h6l2 2v9.6H4z" />
      <path d="M6 6.4h4M6 8.8h4M6 11.2h2.5" />
    </Icon>
  );
}

export function ReportsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M3 13V8.5M8 13V4M13 13v-6" />
    </Icon>
  );
}

/** Fase 19 (doc 12 §3, Parte B) — "Inteligência - Análise de IA": estrela/faísca simples, mesmo desenho de traço fino já usado pelos outros ícones desta paleta. */
export function AiAnalysisIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M8 1.5l1.4 4.1L13.5 7l-4.1 1.4L8 12.5l-1.4-4.1L2.5 7l4.1-1.4L8 1.5z" />
    </Icon>
  );
}

export function PipelineRiskIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M8 2.5l6 10.4H2z" />
      <path d="M8 6.6v3M8 11h.01" />
    </Icon>
  );
}

export function DataQualityIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M4 3.4l4-1.4 4 1.4v4.4c0 3-1.7 5-4 5.8-2.3-.8-4-2.8-4-5.8z" />
      <path d="M6 8l1.4 1.4L10.2 6.6" />
    </Icon>
  );
}

/** Doc 14 Fase 7 — dois cartões sobrepostos, para a tela de deduplicação assistida (Administração). */
export function DuplicatesIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <rect x="2.5" y="2.5" width="8" height="8" rx="1.4" />
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.4" />
    </Icon>
  );
}

export function AdminIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M2 5.5h7M11.5 5.5h2.5M2 10.5h2.5M7 10.5h7" />
      <circle cx="9" cy="5.5" r="1.6" />
      <circle cx="5" cy="10.5" r="1.6" />
    </Icon>
  );
}

export function SearchIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M13 13l-2.7-2.7" />
    </Icon>
  );
}

export function PlusIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M8 3v10M3 8h10" />
    </Icon>
  );
}

export function BellIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M4 7c0-2.2 1.8-4 4-4s4 1.8 4 4v3l1.3 2H2.7L4 10z" />
      <path d="M6.6 13.4a1.6 1.6 0 0 0 2.8 0" />
    </Icon>
  );
}

export function SunIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <circle cx="8" cy="8" r="3" />
      <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" />
    </Icon>
  );
}

export function MoonIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M13 9.3A5.3 5.3 0 1 1 6.7 3a4.2 4.2 0 0 0 6.3 6.3z" />
    </Icon>
  );
}

export function HelpIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <circle cx="8" cy="8" r="6" />
      <path d="M6.2 6.2c0-1.2 1-1.8 1.9-1.8 1 0 1.8.6 1.8 1.6 0 1.3-1.7 1.4-1.7 2.8" />
      <path d="M8 12h.01" />
    </Icon>
  );
}

export function ChevronDownIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M4 6l4 4 4-4" />
    </Icon>
  );
}

export function CollapseIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M10 3L5 8l5 5" />
    </Icon>
  );
}

export function MoreIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <circle cx="8" cy="3.4" r="1" />
      <circle cx="8" cy="8" r="1" />
      <circle cx="8" cy="12.6" r="1" />
    </Icon>
  );
}

/**
 * Ícone real da marca CMCRM (fundo transparente, recortado da fonte
 * `docs/assets/logo_cmcrm_notext.png` — correção de branding, 2026-08-04:
 * a logo da CloudMountain havia sido usada como placeholder na Fase 12
 * por falta de uma logo própria do CMCRM na época).
 */
export function OrgMark({ className }: { className?: string }) {
  return (
    <img
      src={logoIcon}
      alt="CMCRM"
      className={className ? `h-8 w-auto ${className}` : "h-8 w-auto"}
    />
  );
}

/**
 * Copiloto flutuante (Fase 20, doc 12) — bolha de conversa com uma faísca, mesma família
 * de traço fino dos demais ícones desta paleta (viewBox 16x16, `Icon()` local). Distinto de
 * `AiAnalysisIcon` (faísca isolada, usada em "Inteligência - Análise de IA"): aqui a faísca
 * fica dentro de uma bolha de chat, para deixar claro que é uma conversa, não um relatório.
 */
export function CopilotIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M2 3.2h12v7.4H6.6L3 14v-3.4H2z" />
      <path d="M8 5.1l.9 2 2 .9-2 .9-.9 2-.9-2-2-.9 2-.9z" />
    </Icon>
  );
}

/** Botão de enviar do composer do copiloto (Fase 20, doc 12) — seta simples, mesmo traço fino da paleta. */
export function SendIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M2 8h11.2M9 4.2L13.2 8 9 11.8" />
    </Icon>
  );
}

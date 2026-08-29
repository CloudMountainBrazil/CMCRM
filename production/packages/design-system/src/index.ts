/*
 * doc 19 Fase 0 — padrões de COMPOSIÇÃO. O inventário do dono concluiu que ao CMCRM não
 * faltavam componentes (o pacote já exportava 26), faltava a camada acima deles: cada uma das
 * 25 rotas montava o próprio cabeçalho, o próprio cartão e a própria faixa de indicadores com
 * classes soltas. Estes quatro nomes são essa camada.
 */
export * from "./foundations/layout";
export * from "./foundations/seriesColors";
export * from "./components/PageHeader/PageHeader";
export * from "./components/SectionCard/SectionCard";
export * from "./components/KpiRow/KpiRow";

export * from "./components/Button/Button";
export * from "./components/Input/Input";
export * from "./components/Input/Field";
export * from "./components/Select/Select";
export * from "./components/Badge/Badge";
export * from "./components/Tabs/Tabs";
export * from "./components/EmptyState/EmptyState";
export * from "./components/Skeleton/Skeleton";
export * from "./components/Toast/Toast";
export * from "./components/Dialog/Dialog";
export * from "./components/SidePanel/SidePanel";
export * from "./components/DataTable/DataTable";
export * from "./components/FilterBar/FilterBar";
export * from "./components/Kanban/Kanban";
export * from "./components/Sparkline/Sparkline";
export * from "./components/ChartContainer/ChartContainer";
export * from "./components/FunnelChart/FunnelChart";
export * from "./components/PieChart/PieChart";
export * from "./components/BarChart/BarChart";
export * from "./components/LineChart/LineChart";
export * from "./components/ContactHeatmap/ContactHeatmap";
export * from "./components/Label/Label";
export * from "./components/Textarea/Textarea";
export * from "./components/Checkbox/Checkbox";
export * from "./components/ShineBorder/ShineBorder";
export * from "./components/EventManager/EventManager";
export * from "./components/FileDropzone/FileDropzone";
export * from "./components/TimelineRail/TimelineRail";

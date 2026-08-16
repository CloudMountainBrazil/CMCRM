import { SkeletonStack } from "design-system";

/**
 * Doc 18 §2 Fase 2, item 6: código-fonte de cada rota agora carrega via `import()`
 * dinâmico (`lazyRouteComponent` em `routes/app/**\/index.tsx`) — o chunk da página só
 * baixa quando a rota é visitada. `lazyRouteComponent` suspende (lança a promise da
 * importação) enquanto o chunk não chega; sem `defaultPendingComponent` aqui, o
 * `Suspense` que o TanStack Router monta por rota não teria fallback nenhum.
 */
export function RoutePendingFallback() {
  return (
    <div className="p-6">
      <SkeletonStack />
    </div>
  );
}

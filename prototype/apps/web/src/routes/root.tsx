import { useEffect } from "react";
import { Outlet, createRootRoute } from "@tanstack/react-router";
import { DevScenarioOverlay } from "../dev/DevScenarioOverlay";
import { initTheme } from "../shell/theme";

function RootLayout() {
  useEffect(() => {
    initTheme();
  }, []);

  return (
    <>
      <Outlet />
      <DevScenarioOverlay />
    </>
  );
}

export const rootRoute = createRootRoute({ component: RootLayout });

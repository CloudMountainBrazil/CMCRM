import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyCalendarPage = lazyRouteComponent(
  () => import("../../../pages/calendar/CalendarPage.js"),
  "CalendarPage",
);

export const calendarRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/calendar",
  component: LazyCalendarPage,
});

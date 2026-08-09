import { createRoute } from "@tanstack/react-router";
import { CalendarPage } from "../../../pages/calendar/CalendarPage.js";
import { appRoute } from "../shell.js";

export const calendarRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/calendar",
  component: CalendarPage,
});

import { createRoute } from "@tanstack/react-router";
import { MeetingDetailPage } from "../../../pages/meetings/MeetingDetailPage.js";
import { MeetingsPage } from "../../../pages/meetings/MeetingsPage.js";
import { appRoute } from "../shell.js";

export const meetingsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/meetings",
  component: MeetingsPage,
});

export const meetingDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/meetings/$meetingId",
  component: MeetingDetailPage,
});

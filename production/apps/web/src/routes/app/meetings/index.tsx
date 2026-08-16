import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyMeetingDetailPage = lazyRouteComponent(
  () => import("../../../pages/meetings/MeetingDetailPage.js"),
  "MeetingDetailPage",
);
const LazyMeetingsPage = lazyRouteComponent(
  () => import("../../../pages/meetings/MeetingsPage.js"),
  "MeetingsPage",
);

export const meetingsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/meetings",
  component: LazyMeetingsPage,
});

export const meetingDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/meetings/$meetingId",
  component: LazyMeetingDetailPage,
});

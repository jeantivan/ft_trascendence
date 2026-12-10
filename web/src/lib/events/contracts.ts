import type { SpotRequestStatus } from "@/generated/prisma/enums";

// What any member of the club sees of an Event, and the Admin too (#100) with
// mySpotRequest always null. Never who is coming: only how many (#2).
// approvedCount counts only approved Spot Requests (EventRepository, #147)
export type EventMemberView = {
  id: string;
  // The Event's club, for links in the UI; whoever sees the Event is already a member
  orgId: string;
  title: string;
  location: string;
  startsAt: Date;
  // null: a meetup without a Training Template
  sessionId: string | null;
  cancelledAt: Date | null;
  approvedCount: number;
  // null: no Spot Request of their own
  mySpotRequest: SpotRequestStatus | null;
};

// What a Manager of the club sees (event.readAttendees): the member view plus
// every Spot Request with who asked. No mySpotRequest: a Manager has none in
// their own club (one role per club).
// Omit<T, "x"> is T without the field x; & adds the fields in braces
export type EventManagerView = Omit<EventMemberView, "mySpotRequest"> & {
  spotRequests: {
    // spot_requests.user_id in the database; the Manager sends it back as the
    // athleteId of reviewSpotSchema to approve, reject or expel
    athleteId: string;
    nick: string;
    status: SpotRequestStatus;
    createdAt: Date;
  }[];
};

// Feedback is health data: only the Athlete who received it and the Manager who
// wrote it read it, never the Admin (#2). Never in logs, SSE or notifications.

// What the Athlete reads: the Feedback they received
export type AthleteFeedbackView = {
  id: string;
  // null: the Event was deleted; the Athlete keeps their history
  eventId: string | null;
  // null: the Manager deleted their account. A nick to show, never their id
  managerNick: string | null;
  body: string;
  createdAt: Date;
};

// What the Manager reads on the Event's page: one row per Athlete who can receive
// Feedback (approved spot, still in the club, health consent kept), with the Feedback
// this Manager wrote them (#348). No eventId: it is the page's Event. No author field:
// it is always the Manager reading it
export type ManagerFeedbackView = {
  athleteId: string;
  // "" if the Athlete has no nick
  athleteNick: string;
  // null: this Manager has not written one yet, so the page shows the form
  feedback: { id: string; body: string; createdAt: Date } | null;
};

import Link from "next/link";
import type { ReactNode } from "react";
import { EditEventButton } from "@/components/events/EditEventButton";
import { EventActionButton } from "@/components/events/EventActionButton";
import { EventChat } from "@/components/events/EventChat";
import { FeedbackForm } from "@/components/events/FeedbackForm";
import { formatEventTime, nickLabel } from "@/components/events/format";
import { LiveAttendeesCount } from "@/components/events/LiveAttendeesCount";
import { SPOT_STATES, spotBadge } from "@/components/events/spot-states";
import { SpotRequestButton } from "@/components/events/SpotRequestButton";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { Icon } from "@/components/ui/Icon";
import type { EventManagerView } from "@/lib/events/contracts";
import { cancelEventAction, deleteEventAction, reviewSpotAction } from "@/lib/events/actions";
import { getEventPage, type EventFeedback } from "@/lib/events/queries";
import { REASON_MESSAGES } from "@/lib/events/reason-messages";
import type { ReviewSpotInput } from "@/lib/events/schemas";

// The three verbs of reviewSpotSchema: "approve" | "reject" | "expel"
type ReviewVerb = ReviewSpotInput["action"];

// What each verb's button says. Rejecting and expelling are final (CONTEXT.md): they have a question,
// written on the server with the row's nick; "" (no nick) asks without a name. Admitting is not
// final, so it has none
const REVIEW_BUTTONS: Record<
  ReviewVerb,
  { label: string; pendingLabel: string; failed: string; question?: (nick: string) => string }
> = {
  approve: { label: "Admitir", pendingLabel: "Admitiendo...", failed: "No se pudo admitir. Inténtalo de nuevo." },
  reject: {
    label: "Rechazar",
    pendingLabel: "Rechazando...",
    failed: "No se pudo rechazar. Inténtalo de nuevo.",
    question: (nick) => (nick === "" ? "¿Rechazar esta solicitud?" : `¿Rechazar la solicitud de ${nick}?`),
  },
  expel: {
    label: "Expulsar",
    pendingLabel: "Expulsando...",
    failed: "No se pudo expulsar. Inténtalo de nuevo.",
    question: (nick) => (nick === "" ? "¿Expulsar a este Athlete del Event?" : `¿Expulsar a ${nick} del Event?`),
  },
};

// One of the Manager's lists, a card as in Stitch. EventManagerView["spotRequests"] is the type of
// that field: the list gets the rows as the repository gives them. verbs: the buttons of each row,
// none once the Event has started or is cancelled
function SpotRequestList({
  id,
  title,
  emptyText,
  eventId,
  requests,
  verbs,
}: {
  id: string;
  title: string;
  emptyText: string;
  eventId: string;
  requests: EventManagerView["spotRequests"];
  verbs: ReviewVerb[];
}) {
  const headingId = `${id}-heading`;
  return (
    <Card as="section" aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="font-heading text-headline-sm text-text-primary">
        {title}
      </h2>
      {requests.length === 0 ? (
        // One line, as the empty sections of /events
        <p className="text-body-sm text-text-secondary">{emptyText}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {requests.map((request) => (
            // key: one Spot Request per Athlete and Event, so the athleteId tells the rows apart
            <li
              key={request.athleteId}
              className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="font-heading text-body-sm wrap-anywhere text-text-primary">
                {nickLabel(request.nick)}
              </span>
              {verbs.length > 0 && (
                <div
                  className={
                    verbs.length === 2
                      ? "grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:shrink-0 sm:flex-wrap sm:justify-end"
                      : "flex w-full flex-wrap gap-2 sm:w-auto sm:shrink-0 sm:justify-end"
                  }
                >
                  {verbs.map((verb) => {
                    const button = REVIEW_BUTTONS[verb];
                    return (
                      <EventActionButton
                        key={verb}
                        size="sm"
                        className={verbs.length === 1 ? "w-full sm:w-auto" : undefined}
                        label={button.label}
                        pendingLabel={button.pendingLabel}
                        failed={button.failed}
                        question={button.question?.(request.nick)}
                        // bind fixes the arguments on the server: the button calls the action with
                        // none. The action checks them again, with the Manager's permission
                        action={reviewSpotAction.bind(null, { eventId, athleteId: request.athleteId, action: verb })}
                      />
                    );
                  })}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// Who wrote a Feedback and when, on the club's clock as the Event's time
function FeedbackHeader({ who, createdAt, timezone }: { who: string; createdAt: Date; timezone: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <span className="font-heading text-body-sm wrap-anywhere text-text-primary">{who}</span>
      <time dateTime={createdAt.toISOString()} className="font-heading text-body-sm text-text-muted tabular-nums">
        {formatEventTime(createdAt, timezone)}
      </time>
    </div>
  );
}

// The Feedback's text as it was written in the Textarea: pre-wrap keeps its line breaks, which
// HTML would join into one line, and wrap-break-word splits a word too long for the line (a URL)
function FeedbackBody({ body }: { body: string }) {
  return <p className="text-body-md text-text-primary whitespace-pre-wrap wrap-break-word">{body}</p>;
}

// Not in Stitch (spec, Q8). Health data: what getEventFeedback gave this reader after checking
// feedback.read, and only on the server. The Manager reads what they wrote, the Athlete what
// they received
function FeedbackSection({
  eventId,
  feedback,
  timezone,
}: {
  eventId: string;
  feedback: EventFeedback;
  timezone: string;
}) {
  // No "sin Feedback" for the Athlete: without any, there is no section
  if (feedback.role === "athlete" && feedback.feedback.length === 0) {
    return null;
  }

  // One case per branch, as in EventForm: each question narrows feedback for the next one
  let content: ReactNode;
  if (feedback.role === "athlete") {
    content = (
      <ul className="flex flex-col gap-4">
        {feedback.feedback.map((item) => (
          <li key={item.id} className="flex flex-col gap-1">
            {/* null: the Manager deleted their account; the Athlete keeps the Feedback */}
            <FeedbackHeader
              who={item.managerNick === null ? "Cuenta eliminada" : nickLabel(item.managerNick)}
              createdAt={item.createdAt}
              timezone={timezone}
            />
            <FeedbackBody body={item.body} />
          </li>
        ))}
      </ul>
    );
  } else if (!feedback.ok) {
    // Cancelled, without a Template Session or not started: the texts of #348
    content = <p className="text-body-sm text-text-secondary">{REASON_MESSAGES[feedback.reason]}</p>;
  } else if (feedback.athletes.length === 0) {
    content = <p className="text-body-sm text-text-secondary">Ningún Athlete puede recibir Feedback en este Event</p>;
  } else {
    content = (
      <ul className="flex flex-col gap-4">
        {feedback.athletes.map((athlete) => (
          <li key={athlete.athleteId} className="flex flex-col gap-1">
            {athlete.feedback === null ? (
              // Not written yet: the form, with the nick as its label
              <FeedbackForm eventId={eventId} athleteId={athlete.athleteId} athleteNick={nickLabel(athlete.athleteNick)} />
            ) : (
              <>
                <FeedbackHeader
                  who={nickLabel(athlete.athleteNick)}
                  createdAt={athlete.feedback.createdAt}
                  timezone={timezone}
                />
                <FeedbackBody body={athlete.feedback.body} />
              </>
            )}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <Card as="section" aria-labelledby="feedback-heading" className="flex flex-col gap-3">
      <h2 id="feedback-heading" className="font-heading text-headline-sm text-text-primary">
        Feedback
      </h2>
      {content}
    </Card>
  );
}

// /events/[id] (#350): one Event, the Stitch screen ficha_de_evento. What each role reads (the
// Manager's lists, the Feedback, started) is decided in getEventPage, on the server. A malformed
// id, a missing Event and one from another club end there in the same 404
export default async function EventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getEventPage(id);
  const { event } = data;
  const cancelled = event.cancelledAt !== null;
  // The reader's own Spot Request, as in the card. The Manager's read has none; the Admin's
  // may (an Admin who is also an Athlete of the club), but only the Athlete asks for a spot
  // (spotRequest.request), and only before the Event starts and while it is not cancelled
  const status = data.role === "manager" ? null : (data.event.mySpotRequest ?? "withdrawn");
  const spot = status === null ? null : SPOT_STATES[status];
  const canAct = data.role === "athlete" && !data.started && !cancelled;
  // The same rule for the Manager's buttons, except deleting: the actions would refuse them anyway
  const canManage = !data.started && !cancelled;

  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6">
      {/* Stitch's breadcrumb: back to the Events of this Event's club, not the user's first */}
      <nav aria-label="Ruta de navegación" className="flex flex-wrap items-center gap-2 text-body-sm">
        <Link
          href={`/events?orgId=${event.orgId}`}
          className="rounded text-text-muted hover:text-text-primary focus-visible:outline-2 focus-visible:outline-volt"
        >
          Eventos
        </Link>
        <span aria-hidden="true" className="text-text-muted">
          /
        </span>
        <span aria-current="page" className="font-heading wrap-anywhere text-session-fartlek">
          {event.title}
        </span>
      </nav>
      <Card as="section" aria-labelledby="event-title" className="flex flex-col gap-3">
        {/* Red, as in the card: whoever had a spot must see it, so nobody turns up */}
        {cancelled && (
          <Badge variant="destructive" className="self-start">
            Cancelado
          </Badge>
        )}
        <h1
          id="event-title"
          className="font-heading text-headline-lg-mobile wrap-anywhere text-text-primary md:text-headline-lg"
        >
          {event.title}
        </h1>
        <p className="flex items-center gap-2 text-text-secondary">
          <Icon name="calendar" size={16} />
          {/* The time on the club's clock, as in the card (format.ts) */}
          <time dateTime={event.startsAt.toISOString()} className="font-heading text-body-md tabular-nums">
            {formatEventTime(event.startsAt, data.timezone)}
          </time>
        </p>
        <p className="text-body-md wrap-anywhere text-text-secondary">{event.location}</p>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3">
          <LiveAttendeesCount eventId={event.id} initialCount={event.approvedCount} />
          {/* Cancelled: only "Cancelado". A spot in an Event that will not happen means nothing */}
          {!cancelled && status !== null && spotBadge(status, data.started)}
        </div>
        {canAct && spot !== null && spot.action !== null && (
          <SpotRequestButton eventId={event.id} action={spot.action} />
        )}
        {/* Not in Stitch. Both final (CONTEXT.md): they ask first. Deleting at any time, as
            deleteEvent does not look at now. The Admin has no button: event.delete lets them in,
            but no page offers it */}
        {data.role === "manager" && (
          <div
            className={
              canManage
                ? "grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap"
                : "flex w-full flex-wrap gap-2 sm:w-auto"
            }
          >
            {/* initial and templateSessions: only in the Manager's read, as the form is only theirs */}
            {canManage && (
              <EditEventButton
                size="sm"
                eventId={event.id}
                initial={data.initial}
                templateSessions={data.templateSessions}
              />
            )}
            {canManage && (
              <EventActionButton
                size="sm"
                label="Cancelar Event"
                pendingLabel="Cancelando..."
                question="¿Cancelar este Event?"
                failed="No se pudo cancelar el Event. Inténtalo de nuevo."
                action={cancelEventAction.bind(null, { eventId: event.id })}
              />
            )}
            <EventActionButton
              size="sm"
              className={canManage ? "col-span-2 sm:col-span-1" : "w-full sm:w-auto"}
              label="Borrar Event"
              pendingLabel="Borrando..."
              question="¿Borrar este Event?"
              // deleteEvent would refuse it (#352): the warning on the click, without the Modal
              blocked={data.pendingReports ? REASON_MESSAGES["pending-reports"] : undefined}
              failed="No se pudo borrar el Event. Inténtalo de nuevo."
              action={deleteEventAction.bind(null, { eventId: event.id })}
            />
          </div>
        )}
      </Card>
      {data.role !== "admin" && data.chat !== null && (
        <EventChat
          orgId={event.orgId}
          eventId={event.id}
          initialMessages={data.chat.messages}
          initialAccess={data.chat.access}
          cancelled={cancelled}
          canModerate={data.role === "manager"}
          timezone={data.timezone}
          viewerId={data.chat.viewerId}
        />
      )}
      {/* Who is coming, only for the Manager (#2): the Athlete's read has no nicks, only the count.
          Rejected and withdrawn requests admit no action, so they are left out */}
      {data.role === "manager" && (
        <>
          <SpotRequestList
            id="confirmed"
            title="Atletas Confirmados"
            emptyText="Nadie tiene plaza todavía"
            eventId={event.id}
            requests={data.event.spotRequests.filter((request) => request.status === "approved")}
            verbs={canManage ? ["expel"] : []}
          />
          <SpotRequestList
            id="pending"
            title="Solicitudes de Plaza"
            emptyText="No hay solicitudes pendientes"
            eventId={event.id}
            requests={data.event.spotRequests.filter((request) => request.status === "pending")}
            verbs={canManage ? ["approve", "reject"] : []}
          />
        </>
      )}
      {/* Never the Admin's (#2): their read does not even have it */}
      {data.role !== "admin" && (
        <FeedbackSection eventId={event.id} feedback={data.feedback} timezone={data.timezone} />
      )}
    </div>
  );
}

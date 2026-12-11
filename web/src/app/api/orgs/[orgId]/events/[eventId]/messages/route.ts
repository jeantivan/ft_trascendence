// GET /api/orgs/<orgId>/events/<eventId>/messages?after=<id>: the messages of an Event's
// chat after that id, oldest first (#337). A tab calls it with ?after on an
// event_message_created notice. ?after never returns an older message again: on
// event_message_deleted the tab hides the messageId of the notice, and after an SSE
// reconnect it reads the whole chat again, since it may have missed deletions.
// The notice carries ids only (ADR 0001), and this read checks access again.
// Ids as strings: JSON has no BigInt. A deleted message comes without its text.

import { eventChatRepository } from "@/lib/events/chat-repository";
import { messageIdSchema } from "@/lib/events/schemas";
import { idSchema } from "@/lib/org/schemas";
import { requireApiOrgRole } from "@/lib/permissions/require-api-org-role";
import { ORG_ROLES } from "@/lib/permissions/org-roles";

const NOT_FOUND = () => Response.json({ error: "Not Found" }, { status: 404 });

export async function GET(
  request: Request,
  { params }: { params: Promise<{ orgId: string; eventId: string }> },
) {
  const { orgId, eventId: rawEventId } = await params;
  const auth = await requireApiOrgRole(orgId, ORG_ROLES["eventChat.post"]);
  if (auth instanceof Response) {
    return auth;
  }
  const eventId = idSchema.safeParse(rawEventId);
  if (!eventId.success) {
    return NOT_FOUND();
  }
  let afterId: bigint | null = null;
  const rawAfter = new URL(request.url).searchParams.get("after");
  if (rawAfter !== null) {
    const after = messageIdSchema.safeParse(rawAfter);
    if (!after.success) {
      return NOT_FOUND();
    }
    afterId = after.data;
  }

  const result = await eventChatRepository.listMessages(orgId, eventId.data, auth.user.id, afterId);
  if (!result.ok) {
    return result.reason === "forbidden"
      ? Response.json({ error: "Forbidden" }, { status: 403 })
      : NOT_FOUND();
  }
  return Response.json({
    access: result.access,
    messages: result.messages.map((message) => ({ ...message, id: message.id.toString() })),
  });
}

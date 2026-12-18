// GET /api/dms/<conversationId>/messages?after=<id>: the messages of a DM after that
// id, oldest first (#155). A tab calls it with ?after on a DM notice, and without it
// after an SSE reconnect (resync, ADR 0001). The notice carries ids only, and this
// read checks access again. Only the two participants read a DM: anyone else gets
// 404, a Manager or an Admin too (#2). Ids as strings: JSON has no BigInt.
// A deleted message comes without its text.

import { messageIdSchema } from "@/lib/events/schemas";
import { idSchema } from "@/lib/org/schemas";
import { requireApiAuth } from "@/lib/permissions/require-api-auth";
import { dmRepository } from "@/lib/social/prisma-dm-repository";

const NOT_FOUND = () => Response.json({ error: "Not Found" }, { status: 404 });

export async function GET(request: Request, { params }: { params: Promise<{ conversationId: string }> }) {
  const user = await requireApiAuth();
  if (user instanceof Response) {
    return user;
  }
  const conversationId = idSchema.safeParse((await params).conversationId);
  if (!conversationId.success) {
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

  const result = await dmRepository.listMessages(conversationId.data, user.id, afterId);
  if (!result.ok) {
    return NOT_FOUND();
  }
  return Response.json({
    access: result.access,
    messages: result.messages.map((message) => ({ ...message, id: message.id.toString() })),
  });
}

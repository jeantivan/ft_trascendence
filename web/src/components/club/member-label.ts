/**
 * Formats a club user label showing nick and email, or email alone when nick is unset.
 */
export function formatMemberLabel(user: { nick: string | null; email: string }): string {
  const nick = user.nick?.trim();
  return nick ? `${nick} (${user.email})` : user.email;
}

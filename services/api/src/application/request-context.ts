/** Who is asking and which request it belongs to. The user always comes from a verified token. */
export interface RequestContext {
  userId: string;
  correlationId: string;
}

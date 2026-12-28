/** Web pages and forms a support ticket can come from. The key is saved in support_requests.source. */
export interface SupportSource {
  label: string;
  /** The page the message was sent from. */
  path?: string;
}

// To label another page, add a line here and send its key as metadata.source.
export const SUPPORT_SOURCES: Record<string, SupportSource> = {
  widget: { label: "Chat widget" },
  contact_form: { label: "Contact form" },
  private_events: { label: "Private Events page", path: "/private-events" },
  why_nashoba: { label: "Why Nashoba page", path: "/why-nashoba" },
};

export const supportSource = (key?: string | null): SupportSource | undefined =>
  key && Object.prototype.hasOwnProperty.call(SUPPORT_SOURCES, key) ? SUPPORT_SOURCES[key] : undefined;

import { Globe } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { supportSource } from "@shared/support-sources";

/** Shows which web page a ticket was sent from. Shows nothing for chat, email and older tickets. */
export default function TicketSource({ source, link = false }: { source?: string | null; link?: boolean }) {
  const page = supportSource(source);
  if (!page?.path) return null;
  const badge = (
    <Badge variant="outline" className="gap-1 text-xs shrink-0" data-testid="badge-ticket-source">
      <Globe className="h-3 w-3" />
      {page.label}
    </Badge>
  );
  return link ? (
    <a href={page.path} target="_blank" rel="noreferrer" title={`Open ${page.path}`}>
      {badge}
    </a>
  ) : (
    badge
  );
}

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Loader2 } from "lucide-react";
import {
  MARKETING_OFFER_TYPES,
  MARKETING_PROMOTION_CHANNELS,
  MARKETING_PROMOTION_STATUSES,
  type MarketingOfferType,
  type MarketingPromotion,
  type MarketingPromotionChannel,
  type MarketingPromotionChecklist,
  type MarketingPromotionRevenue,
  type MarketingPromotionStatus,
} from "@shared/marketing-promotions";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const CHANNEL_LABELS: Record<MarketingPromotionChannel, string> = {
  online: "Online",
  in_store: "In-store",
  both: "Both",
};

const OFFER_LABELS: Record<MarketingOfferType, string> = {
  bundle: "Bundle",
  percent: "Percent",
  shipping: "Shipping",
  gift: "Gift",
  access: "Access",
  visit: "Visit",
};

const STATUS_LABELS: Record<MarketingPromotionStatus, string> = {
  planned: "Planned",
  ready: "Ready",
  live: "Live",
  done: "Done",
  cancelled: "Cancelled",
};

const CHECKLIST_ITEMS: Array<{ key: keyof MarketingPromotionChecklist; label: string }> = [
  { key: "email", label: "Email" },
  { key: "sms", label: "SMS" },
  { key: "social", label: "Social" },
  { key: "onsite", label: "On-site" },
  { key: "shopifyOfferLive", label: "Shopify offer live" },
  { key: "toastOfferLive", label: "Toast offer live" },
];

type PromotionsList = {
  year: number;
  promotions: MarketingPromotion[];
  live: MarketingPromotion | null;
  next: MarketingPromotion | null;
};

type PromotionResults = {
  promotion: MarketingPromotion;
  current: MarketingPromotionRevenue;
  priorYear: MarketingPromotionRevenue;
  change: {
    toast: number;
    shopify: number;
    wholesale: number;
    other: number;
    total: number;
  };
};

type Draft = {
  name: string;
  startDate: string;
  endDate: string;
  offer: string;
  salesChannel: MarketingPromotionChannel;
  audience: string;
  offerType: MarketingOfferType;
  status: MarketingPromotionStatus;
  earlyAccessStart: string;
  earlyAccessEnd: string;
  shippingCutoff: string;
  prepNotes: string;
  setupNotes: string;
  promoCode: string;
  checklist: MarketingPromotionChecklist;
  resultNotes: string;
};

function dollars(value: number) {
  return value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function signedDollars(value: number) {
  const formatted = dollars(Math.abs(value));
  if (value > 0) return `+${formatted}`;
  if (value < 0) return `−${formatted}`;
  return formatted;
}

function formatDay(iso: string | null) {
  if (!iso) return "";
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  return new Date(year, month - 1, day).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatWindow(startDate: string, endDate: string) {
  return `${formatDay(startDate)}–${formatDay(endDate)}`;
}

function draftFrom(campaign: MarketingPromotion): Draft {
  return {
    name: campaign.name,
    startDate: campaign.startDate,
    endDate: campaign.endDate,
    offer: campaign.offer,
    salesChannel: campaign.salesChannel,
    audience: campaign.audience,
    offerType: campaign.offerType,
    status: campaign.status,
    earlyAccessStart: campaign.earlyAccessStart || "",
    earlyAccessEnd: campaign.earlyAccessEnd || "",
    shippingCutoff: campaign.shippingCutoff || "",
    prepNotes: campaign.prepNotes,
    setupNotes: campaign.setupNotes,
    promoCode: campaign.promoCode || "",
    checklist: { ...campaign.checklist },
    resultNotes: campaign.resultNotes,
  };
}

function groupByMonth(promotions: MarketingPromotion[]) {
  const groups: Array<{ month: number; label: string; campaigns: MarketingPromotion[] }> = [];
  for (const campaign of promotions) {
    const month = Number(campaign.startDate.slice(5, 7));
    const last = groups[groups.length - 1];
    if (!last || last.month !== month) {
      groups.push({ month, label: MONTHS[month - 1] || campaign.startDate, campaigns: [campaign] });
    } else {
      last.campaigns.push(campaign);
    }
  }
  return groups;
}

export function PromotionsSection({ onOpenTracking }: { onOpenTracking: () => void }) {
  const { data, isLoading, error } = useQuery<PromotionsList>({
    queryKey: ["/api/marketing/promotions"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/marketing/promotions");
      return res.json();
    },
  });

  const [selectedId, setSelectedId] = useState<number | null>(null);

  useEffect(() => {
    if (!data?.promotions.length) return;
    setSelectedId((current) => {
      if (current && data.promotions.some((row) => row.id === current)) return current;
      return data.live?.id ?? data.next?.id ?? data.promotions[0].id;
    });
  }, [data]);

  if (isLoading) return <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />;
  if (error || !data) return <p className="text-sm">Promotions could not be opened.</p>;

  const selected = data.promotions.find((row) => row.id === selectedId) || null;
  const months = groupByMonth(data.promotions);

  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-2">
        <h2 className="text-lg font-semibold">{data.year} promotional calendar</h2>
        <p className="text-sm text-muted-foreground">
          Plan and score each campaign here. Shopify and Toast still own the actual discounts. Email, SMS, and on-site work stay in their own tools.
        </p>
        <div className="grid gap-3 sm:grid-cols-2 pt-1">
          <Highlight
            label="Live"
            campaign={data.live}
            empty="No campaign is in its window today."
            onSelect={setSelectedId}
          />
          <Highlight
            label="Next"
            campaign={data.next}
            empty="No later campaign is still open."
            onSelect={setSelectedId}
          />
        </div>
        <div className="flex flex-wrap gap-3 text-sm pt-1">
          <Link href="/command-center?section=content-calendar" className="text-primary underline underline-offset-4">
            Content Calendar
          </Link>
          <Link href="/command-center?section=sms-campaigns" className="text-primary underline underline-offset-4">
            SMS campaigns
          </Link>
          <button type="button" className="text-primary underline underline-offset-4" onClick={onOpenTracking}>
            Tracking
          </button>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <Card className="p-4 space-y-4 h-fit">
          <h2 className="text-lg font-semibold">Year list</h2>
          {months.length === 0 ? (
            <p className="text-sm text-muted-foreground">No campaigns are on this year yet.</p>
          ) : (
            months.map((group) => (
              <div key={group.month} className="space-y-1">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{group.label}</p>
                {group.campaigns.map((campaign) => {
                  const live = data.live?.id === campaign.id;
                  const next = data.next?.id === campaign.id;
                  const selectedRow = selectedId === campaign.id;
                  return (
                    <button
                      key={campaign.id}
                      type="button"
                      onClick={() => setSelectedId(campaign.id)}
                      className={`w-full rounded-md border px-3 py-2 text-left ${
                        live
                          ? "border-primary bg-primary/10"
                          : next
                            ? "border-amber-500 bg-amber-50"
                            : selectedRow
                              ? "border-foreground/20 bg-muted"
                              : "border-transparent hover:bg-muted"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-medium">{campaign.name}</p>
                        {live && <span className="text-xs font-semibold text-primary">Live</span>}
                        {!live && next && <span className="text-xs font-semibold text-amber-800">Next</span>}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {formatWindow(campaign.startDate, campaign.endDate)} · {CHANNEL_LABELS[campaign.salesChannel]} · {STATUS_LABELS[campaign.status]}
                      </p>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </Card>

        {selected ? (
          <CampaignDetail campaign={selected} onOpenTracking={onOpenTracking} />
        ) : (
          <Card className="p-4">
            <p className="text-sm text-muted-foreground">Choose a campaign to see the offer, checklist, and results.</p>
          </Card>
        )}
      </div>
    </div>
  );
}

function Highlight({
  label,
  campaign,
  empty,
  onSelect,
}: {
  label: string;
  campaign: MarketingPromotion | null;
  empty: string;
  onSelect: (id: number) => void;
}) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      {campaign ? (
        <button type="button" className="text-left" onClick={() => onSelect(campaign.id)}>
          <p className="text-sm font-semibold">{campaign.name}</p>
          <p className="text-xs text-muted-foreground">{formatWindow(campaign.startDate, campaign.endDate)}</p>
        </button>
      ) : (
        <p className="text-sm">{empty}</p>
      )}
    </div>
  );
}

function CampaignDetail({ campaign, onOpenTracking }: { campaign: MarketingPromotion; onOpenTracking: () => void }) {
  const [draft, setDraft] = useState(() => draftFrom(campaign));
  const [notice, setNotice] = useState("");

  useEffect(() => {
    setDraft(draftFrom(campaign));
    setNotice("");
  }, [campaign.id]);

  const results = useQuery<PromotionResults>({
    queryKey: ["/api/marketing/promotions", campaign.id, "results"],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/marketing/promotions/${campaign.id}/results`);
      return res.json();
    },
  });

  const save = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PATCH", `/api/marketing/promotions/${campaign.id}`, {
        name: draft.name,
        startDate: draft.startDate,
        endDate: draft.endDate,
        offer: draft.offer,
        salesChannel: draft.salesChannel,
        audience: draft.audience,
        offerType: draft.offerType,
        status: draft.status,
        earlyAccessStart: draft.earlyAccessStart || null,
        earlyAccessEnd: draft.earlyAccessEnd || null,
        shippingCutoff: draft.shippingCutoff || null,
        prepNotes: draft.prepNotes,
        setupNotes: draft.setupNotes,
        promoCode: draft.promoCode || null,
        checklist: draft.checklist,
        resultNotes: draft.resultNotes,
      });
      return res.json() as Promise<MarketingPromotion>;
    },
    onSuccess: (saved) => {
      setDraft(draftFrom(saved));
      setNotice("Campaign saved.");
      queryClient.invalidateQueries({ queryKey: ["/api/marketing/promotions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/marketing/promotions", campaign.id, "results"] });
    },
    onError: (error: Error) => setNotice(error.message.replace(/^\d+:\s*/, "")),
  });

  const priorYear = useMemo(() => {
    const year = Number(campaign.startDate.slice(0, 4)) - 1;
    return Number.isFinite(year) ? year : campaign.year - 1;
  }, [campaign.startDate, campaign.year]);

  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">{campaign.name}</h2>
            <p className="text-sm text-muted-foreground">
              {formatWindow(campaign.startDate, campaign.endDate)} · {CHANNEL_LABELS[campaign.salesChannel]} · {OFFER_LABELS[campaign.offerType]}
            </p>
          </div>
          <p className="text-sm">{STATUS_LABELS[campaign.status]}</p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" value={draft.name} onChange={(name) => setDraft({ ...draft, name })} />
          <SelectField
            label="Status"
            value={draft.status}
            options={MARKETING_PROMOTION_STATUSES.map((status) => [status, STATUS_LABELS[status]])}
            onChange={(status) => setDraft({ ...draft, status: status as MarketingPromotionStatus })}
          />
          <DateField label="Start" value={draft.startDate} onChange={(startDate) => setDraft({ ...draft, startDate })} />
          <DateField label="End" value={draft.endDate} onChange={(endDate) => setDraft({ ...draft, endDate })} />
          <SelectField
            label="Channel"
            value={draft.salesChannel}
            options={MARKETING_PROMOTION_CHANNELS.map((channel) => [channel, CHANNEL_LABELS[channel]])}
            onChange={(salesChannel) => setDraft({ ...draft, salesChannel: salesChannel as MarketingPromotionChannel })}
          />
          <SelectField
            label="Offer type"
            value={draft.offerType}
            options={MARKETING_OFFER_TYPES.map((offerType) => [offerType, OFFER_LABELS[offerType]])}
            onChange={(offerType) => setDraft({ ...draft, offerType: offerType as MarketingOfferType })}
          />
        </div>

        <Area label="Offer" value={draft.offer} onChange={(offer) => setDraft({ ...draft, offer })} />
        <Field label="Audience" value={draft.audience} onChange={(audience) => setDraft({ ...draft, audience })} />

        <div className="grid gap-3 sm:grid-cols-3">
          <DateField
            label="Early access start"
            value={draft.earlyAccessStart}
            onChange={(earlyAccessStart) => setDraft({ ...draft, earlyAccessStart })}
          />
          <DateField
            label="Early access end"
            value={draft.earlyAccessEnd}
            onChange={(earlyAccessEnd) => setDraft({ ...draft, earlyAccessEnd })}
          />
          <DateField
            label="Ship-by"
            value={draft.shippingCutoff}
            onChange={(shippingCutoff) => setDraft({ ...draft, shippingCutoff })}
          />
        </div>

        <Area label="Prep notes" value={draft.prepNotes} onChange={(prepNotes) => setDraft({ ...draft, prepNotes })} />
        <Area label="Shopify and Toast setup notes" value={draft.setupNotes} onChange={(setupNotes) => setDraft({ ...draft, setupNotes })} />
        <Field
          label="Promo code note"
          value={draft.promoCode}
          onChange={(promoCode) => setDraft({ ...draft, promoCode })}
          placeholder="Optional staff note for the campaign."
        />
      </Card>

      <Card className="p-4 space-y-3">
        <h3 className="text-base font-semibold">Checklist</h3>
        <p className="text-sm text-muted-foreground">
          Mark each channel when it is ready. Shopify and Toast flags record that the offer is live in those systems.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {CHECKLIST_ITEMS.map((item) => (
            <label key={item.key} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={draft.checklist[item.key]}
                onCheckedChange={(checked) =>
                  setDraft({
                    ...draft,
                    checklist: { ...draft.checklist, [item.key]: checked === true },
                  })
                }
              />
              {item.label}
            </label>
          ))}
        </div>
        <div className="flex flex-wrap gap-3 text-sm">
          <Link href="/command-center?section=content-calendar" className="text-primary underline underline-offset-4">
            Content Calendar
          </Link>
          <Link href="/command-center?section=sms-campaigns" className="text-primary underline underline-offset-4">
            SMS campaigns
          </Link>
          <button type="button" className="text-primary underline underline-offset-4" onClick={onOpenTracking}>
            Tracking
          </button>
        </div>
      </Card>

      <Card className="p-4 space-y-3">
        <h3 className="text-base font-semibold">Results vs {priorYear}</h3>
        {results.isLoading ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : results.error || !results.data ? (
          <p className="text-sm">Campaign results could not be opened.</p>
        ) : (
          <ResultsTable results={results.data} priorYear={priorYear} />
        )}
        <Area label="Result notes" value={draft.resultNotes} onChange={(resultNotes) => setDraft({ ...draft, resultNotes })} />
      </Card>

      {notice && <p className="text-sm">{notice}</p>}
      <Button type="button" disabled={save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? "Saving…" : "Save campaign"}
      </Button>
    </div>
  );
}

function ResultsTable({ results, priorYear }: { results: PromotionResults; priorYear: number }) {
  const rows: Array<[string, number, number, number]> = [
    ["Toast", results.current.toast, results.priorYear.toast, results.change.toast],
    ["Shopify", results.current.shopify, results.priorYear.shopify, results.change.shopify],
    ["Wholesale", results.current.wholesale, results.priorYear.wholesale, results.change.wholesale],
    ["Other", results.current.other, results.priorYear.other, results.change.other],
    ["Total", results.current.total, results.priorYear.total, results.change.total],
  ];
  const currentYear = Number(results.current.startDate.slice(0, 4));

  return (
    <div className="space-y-2 overflow-x-auto">
      <p className="text-sm text-muted-foreground">
        {formatWindow(results.current.startDate, results.current.endDate)} compared with the same dates in {priorYear}.
        {" "}
        {results.current.daysRecorded} day{results.current.daysRecorded === 1 ? "" : "s"} recorded this window, {results.priorYear.daysRecorded} last year.
      </p>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-muted-foreground">
            <th className="py-1 pr-3 font-medium">Channel</th>
            <th className="py-1 pr-3 font-medium">{currentYear}</th>
            <th className="py-1 pr-3 font-medium">{priorYear}</th>
            <th className="py-1 font-medium">Change</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, current, prior, change]) => (
            <tr key={label} className="border-t">
              <td className="py-1 pr-3">{label}</td>
              <td className="py-1 pr-3">{dollars(current)}</td>
              <td className="py-1 pr-3">{dollars(prior)}</td>
              <td className="py-1">{signedDollars(change)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      <Input value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

function DateField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      <Input type="date" value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<[string, string]>;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      <select
        className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

function Area({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      <Textarea value={value} onChange={(event) => onChange(event.target.value)} rows={3} />
    </div>
  );
}

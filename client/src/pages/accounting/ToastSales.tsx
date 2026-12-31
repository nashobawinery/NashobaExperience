import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import DsrSyncLog from "./DsrSyncLog";
import { SearchableChoice } from "./SearchableChoice";

type DayLine = { accountName: string; className: string; detail?: string; toast: number; quickbooks: number; difference: number; sources?: { name: string; amount: number }[] };
type DayReview = {
  date: string;
  orderCount: number;
  journals: { id: string; doc: string; note: string }[];
  deposits: { id: string; total: number; account: string; note: string }[];
  lines: DayLine[];
  unmapped: { kind: string; name: string; amount: number }[];
  plugNote: string;
  matched: boolean;
  mode: "matched" | "correction" | "post-day";
  canPost: boolean;
  postBlock: string | null;
  finding: string;
  bankExpected: number;
  advice?: DayAdvice;
  choices?: DayProposal[];
};
type DayRecommendation = { title: string; detail: string; amount: number | null; account: string; kind: string; toastKind: string; name: string };
type CheckBreak = { check: string; guest: string; amount: number; status: string; tenders: string; paidOn: string; deposit: number; tastings: number | null; depositNote?: string };
type DayAdvice = { summary: string; recommendations: DayRecommendation[]; checks: CheckBreak[] };
type DayTalk = { role: "user" | "assistant"; content: string };
type DayProposal = { action: string; label: string; detail: string; name: string; account: string };
type DepositReport = { rows: DepositRow[]; advice: string };
type ScanRow = { date: string; matched: boolean; mode: string; orderCount: number; unmapped: number; account: string; difference: number; note: string };
type OutstandingReport = {
  cash: { date: string; amount: number; doc: string }[];
  card: { date: string; amount: number; doc: string }[];
  cashTotal: number;
  cardTotal: number;
};
type CashDepositReport = {
  through: string;
  from: string;
  bankSource: "statement" | "quickbooks" | "none";
  bankNote: string;
  matchRule: string;
  matches: {
    bankId: string;
    bankDate: string;
    bankAmount: number;
    bankDescription: string;
    source: string;
    days: { date: string; amount: number; doc: string }[];
    toastTotal: number;
    difference: number;
    status: "exact" | "cents";
  }[];
  unmatchedCash: { date: string; amount: number; doc: string }[];
  unmatchedBank: { id: string; date: string; amount: number; description: string; source: string }[];
  matchedTotal: number;
  unmatchedCashTotal: number;
};
type DepositRow = {
  date: string;
  journalDeposit: number;
  depositDate: string | null;
  bankDeposit: number | null;
  difference: number | null;
  status: "waiting" | "match" | "timing" | "mismatch" | "quiet";
  note: string;
  suggestion: string;
  cardJournal: number;
  cardDeposit: number;
  cashJournal: number;
  cashDeposit: number;
  cashAtBank?: number | null;
};

function money(value: number) {
  return value.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

function today() {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}
function yesterday() {
  const date = new Date();
  date.setDate(date.getDate() - 1);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

type PastDeposit = { customerKey: string; name: string; email: string; phone: string; reservationDate: string; source: string; amount: number };
type PastReport = { from: string; through: string; days: number; count: number; toastTables: number; total: number; toastTablesTotal: number; deposits: PastDeposit[] };
type GuestEvent = { date: string; amount: number; credits?: number; debits?: number };
type GuestBalance = { key: string; name: string; email: string; phone: string; credits: number; debits: number; balance: number; events?: GuestEvent[] };
type GuestLedger = { key: string; name: string; email: string; phone: string; entries: { date: string; visitDate: string; eventDate?: string; memo: string; credit: number; debit: number; balance: number }[] };
type LedgerReport = { from: string; through: string; days: number; customers: GuestBalance[] };

type LiabilityMonth = {
  from: string;
  to: string;
  collected: number;
  redeemed: number;
  outstanding: number;
  quickBooksOwed: number;
  accountName: string;
};

function monthRanges(from: string, to: string) {
  const ranges: { from: string; to: string; label: string }[] = [];
  let cursor = from;
  while (cursor <= to) {
    const [year, month] = cursor.split("-").map(Number);
    const monthEnd = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    const end = monthEnd < to ? monthEnd : to;
    const label = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
    ranges.push({ from: cursor, to: end, label });
    cursor = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  }
  return ranges;
}

function depositCorrection(toastOwed: number, quickBooksOwed: number) {
  const gap = Math.round((toastOwed - quickBooksOwed) * 100) / 100;
  if (Math.abs(gap) < 0.05) return "QuickBooks already matches what Toast says is still held for guests. No correcting journal is needed.";
  if (gap > 0) return `Credit 214000 for ${money(gap)}. QuickBooks is short by that amount. Choose the debit account when you review the entry, then post it yourself.`;
  return `Debit 214000 for ${money(Math.abs(gap))}. QuickBooks is high by that amount. Choose the credit account when you review the entry, then post it yourself.`;
}

type NoticeSetting = { key: string; label: string; emails: string };
type MapRow = { kind: string; name: string; account: string; className: string };
type SettingRow = { setting: string; value: string };
type MappingPayload = { memoRule: string; general: SettingRow[]; accounting: SettingRow[]; rows: MapRow[] };
type RowSection = { id: string; label: string; kinds: string[] };

const rowSections: RowSection[] = [
  { id: "sales", label: "Sales", kinds: ["ALLSALES", "DEPSALE"] },
  { id: "discounts", label: "Discounts", kinds: ["ALLDISCOUNTS", "DISCOUNT"] },
  { id: "charges", label: "Other Charges", kinds: ["SERVICECHARGE"] },
  { id: "taxes", label: "Taxes", kinds: ["ALLTAX", "TAX"] },
  { id: "cards", label: "Credit Cards", kinds: ["ALLCREDIT", "CREDIT"] },
  { id: "tenders", label: "Other Tenders", kinds: ["OTHERTENDER"] },
  { id: "drawer", label: "Cash Drawer", kinds: ["CASH", "CASHINDRAWER", "OVERSHORT", "PAIDIN", "PAYOUT", "PAYOUTTIPS"] },
];

function accountLabel(account: string) {
  const match = account.match(/^\(([^)]+)\)\s*(.*)$/);
  if (!match) return account.trim();
  return `${match[1].trim()} ${match[2].trim()}`.trim();
}

function SettingsTable({ rows }: { rows: SettingRow[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Setting</TableHead>
          <TableHead>Value</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.setting}>
            <TableCell>{row.setting}</TableCell>
            <TableCell>{row.value || "—"}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

type BookAccount = { id: string; name: string; full: string; number: string };
type BookClass = { id: string; name: string; full: string };

function accountOption(account: BookAccount) {
  return account.number ? `(${account.number}) ${account.full}` : account.full;
}

function accountChoiceLabel(account: BookAccount) {
  return account.number ? `${account.number} ${account.full}` : account.full;
}

function matchAccount(accounts: BookAccount[], raw: string) {
  const match = raw.match(/^\(([^)]+)\)\s*(.*)$/);
  const number = (match?.[1] || "").replace(/\s/g, "");
  const name = (match?.[2] || raw).trim().replace(/^\*/, "").toLowerCase();
  if (number) {
    const byNumber = accounts.find((account) => account.number.replace(/\s/g, "") === number);
    if (byNumber) return byNumber;
  }
  if (!name) return undefined;
  return accounts.find((account) => account.full.toLowerCase() === name || account.name.toLowerCase() === name);
}

function NameTable({ rows, accounts, classes, accountsReady, onChange }: {
  rows: MapRow[];
  accounts: BookAccount[];
  classes: BookClass[];
  accountsReady: boolean;
  onChange: (kind: string, name: string, patch: Partial<MapRow>) => void;
}) {
  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();
  const shown = rows.filter((row) => !needle || `${row.name} ${row.account} ${row.className}`.toLowerCase().includes(needle));
  const accountChoices = accounts.map((account) => ({ id: accountOption(account), label: accountChoiceLabel(account) }));
  const classChoices = classes.map((item) => ({ id: item.full, label: item.full }));
  return (
    <div className="space-y-3">
      <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search names..." className="max-w-xs" data-testid="input-dsr-mapping-search" />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Account</TableHead>
            <TableHead>Class</TableHead>
            <TableHead>Department</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((row, index) => {
            const account = matchAccount(accounts, row.account);
            const accountValue = account ? accountOption(account) : "";
            const classMatch = classes.find((item) => item.full === row.className || item.name === row.className);
            return (
              <TableRow key={`${row.kind}-${row.name}-${index}`}>
                <TableCell>
                  <span className="inline-flex items-center gap-2">
                    {row.name}
                    {row.kind.startsWith("ALL") && <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">Default</span>}
                  </span>
                </TableCell>
                <TableCell>
                  <SearchableChoice
                    value={accountValue}
                    fallback={row.account ? accountLabel(row.account) : ""}
                    placeholder="Choose an account"
                    searchPlaceholder="Search the chart of accounts..."
                    emptyText={accountsReady ? "No account matches." : "Loading accounts from QuickBooks."}
                    options={accountChoices}
                    disabled={!accountsReady}
                    onChange={(id) => onChange(row.kind, row.name, { account: id })}
                  />
                </TableCell>
                <TableCell>
                  <SearchableChoice
                    value={classMatch?.full || ""}
                    fallback={row.className}
                    placeholder="Choose a class"
                    searchPlaceholder="Search classes..."
                    emptyText={accountsReady ? "No class matches." : "Loading classes from QuickBooks."}
                    options={classChoices}
                    disabled={!accountsReady}
                    onChange={(id) => onChange(row.kind, row.name, { className: id })}
                  />
                </TableCell>
                <TableCell>—</TableCell>
              </TableRow>
            );
          })}
          {shown.length === 0 && (
            <TableRow>
              <TableCell colSpan={4} className="text-muted-foreground">Nothing in this section matches.</TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}

type DsrIssue = { date: string; dsr: string; deposit: string; detail: string };
type DsrAgentBrief = { through: string; issues: DsrIssue[]; waiting: { date: string; detail: string }[]; briefing: string };

type CloseDay = { date: string; dsr: "Synced" | "Not synced" | "No sales"; deposit: "Match" | "Problem" | "Pending" | "No sales"; detail: string };

function closeTone(value: string) {
  if (value === "Synced" || value === "Match") return "text-green-700";
  if (value === "Problem" || value === "Not synced") return "text-red-700";
  if (value === "Pending") return "text-amber-700";
  return "text-muted-foreground";
}

function LastFifteenDays() {
  const report = useQuery<CloseDay[]>({
    queryKey: ["/api/accounting/toast-sales/close-report"],
    enabled: false,
  });
  const rows = report.data ?? [];
  return (
    <Card>
      <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <CardTitle>Last 15 days</CardTitle>
          <CardDescription>Each closed day shows whether the daily sales report is in QuickBooks, and whether the deposit matches, needs a correction, or is still waiting.</CardDescription>
        </div>
        <Button onClick={() => report.refetch()} disabled={report.isFetching} data-testid="button-close-report">
          {report.isFetching ? "Reading the last 15 days" : "Show the last 15 days"}
        </Button>
      </CardHeader>
      <CardContent>
        {report.isError ? <p className="text-sm text-muted-foreground">{report.error instanceof Error ? report.error.message : "The report could not be loaded."}</p> : report.isFetching ? <p className="text-sm text-muted-foreground">Reading Toast and QuickBooks. This covers 15 days, so it takes a few minutes.</p> : rows.length === 0 ? <p className="text-sm text-muted-foreground">Show the last 15 days to see which sales reports are synced and which deposits match.</p> : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Sales date</TableHead>
                <TableHead>Daily sales report</TableHead>
                <TableHead>Deposit</TableHead>
                <TableHead>Detail</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.date}>
                  <TableCell>{row.date}</TableCell>
                  <TableCell className={closeTone(row.dsr)}>{row.dsr}</TableCell>
                  <TableCell className={closeTone(row.deposit)}>{row.deposit}</TableCell>
                  <TableCell className="max-w-xl text-sm text-muted-foreground">{row.detail}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function DsrFrame({ dsr, cash, outstanding, guests }: { dsr: ReactNode; cash: ReactNode; outstanding: ReactNode; guests: ReactNode }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const mappingQuery = useQuery<MappingPayload>({
    queryKey: ["/api/accounting/toast-sales/mapping"],
  });
  const refsQuery = useQuery<{ accounts: BookAccount[]; classes: BookClass[] }>({
    queryKey: ["/api/accounting/toast-sales/accounts"],
  });
  const [draft, setDraft] = useState<MapRow[] | null>(null);
  useEffect(() => {
    if (mappingQuery.data) setDraft((current) => current ?? mappingQuery.data!.rows);
  }, [mappingQuery.data]);
  const saveMapping = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("PUT", "/api/accounting/toast-sales/mapping", { rows: draft });
      return response.json() as Promise<MappingPayload>;
    },
    onSuccess: (result) => {
      setDraft(result.rows);
      queryClient.setQueryData(["/api/accounting/toast-sales/mapping"], result);
      toast({ title: "Mapping saved", description: "The next daily sales journal uses this mapping." });
    },
    onError: (error: Error) => toast({ title: "The mapping was not saved", description: error.message, variant: "destructive" }),
  });
  const data = mappingQuery.data;
  const rows = draft ?? data?.rows ?? [];
  const changeRow = (kind: string, name: string, patch: Partial<MapRow>) => {
    setDraft((current) => (current ?? rows).map((row) => row.kind === kind && row.name === name ? { ...row, ...patch } : row));
  };
  return (
    <Tabs defaultValue="dsr">
      <TabsList className="flex h-auto flex-wrap justify-start">
        <TabsTrigger value="dsr">DSR</TabsTrigger>
        <TabsTrigger value="cash">Cash deposits</TabsTrigger>
        <TabsTrigger value="outstanding">Outstanding deposits</TabsTrigger>
        <TabsTrigger value="guests">Guest deposits</TabsTrigger>
        <TabsTrigger value="sync-log">Sync log</TabsTrigger>
        <TabsTrigger value="close-report">Last 15 days</TabsTrigger>
        <TabsTrigger value="general">General Settings</TabsTrigger>
        <TabsTrigger value="accounting">Accounting Options</TabsTrigger>
        <TabsTrigger value="mapping">Mapping</TabsTrigger>
      </TabsList>
      <TabsContent value="dsr">
        <div className="space-y-6">{dsr}</div>
      </TabsContent>
      <TabsContent value="cash">
        <div className="space-y-6">{cash}</div>
      </TabsContent>
      <TabsContent value="outstanding">
        <div className="space-y-6">{outstanding}</div>
      </TabsContent>
      <TabsContent value="guests">
        <div className="space-y-6">{guests}</div>
      </TabsContent>
      <TabsContent value="general">
        <Card>
          <CardHeader>
            <CardTitle>General Settings</CardTitle>
            <CardDescription>Saved with the daily sales mapping. The journal memo uses the POS date.</CardDescription>
          </CardHeader>
          <CardContent>{mappingQuery.isError ? <p className="text-sm text-muted-foreground">The mapping could not be loaded.</p> : <SettingsTable rows={data?.general ?? []} />}</CardContent>
        </Card>
      </TabsContent>
      <TabsContent value="accounting">
        <Card>
          <CardHeader>
            <CardTitle>Accounting Options</CardTitle>
          </CardHeader>
          <CardContent>{mappingQuery.isError ? <p className="text-sm text-muted-foreground">The mapping could not be loaded.</p> : <SettingsTable rows={data?.accounting ?? []} />}</CardContent>
        </Card>
      </TabsContent>
      <TabsContent value="mapping">
        <Tabs defaultValue="sales">
          <TabsList className="mt-2 flex h-auto flex-wrap justify-start">
            {rowSections.map((section) => (
              <TabsTrigger key={section.id} value={section.id}>{section.label}</TabsTrigger>
            ))}
          </TabsList>
          {rowSections.map((section) => (
            <TabsContent key={section.id} value={section.id}>
              <Card>
                <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <CardTitle>{section.label}</CardTitle>
                    <CardDescription>Choose an account or class from the QuickBooks lists. Type in the list to search. Save mapping, and the next daily sales journal uses it.</CardDescription>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" onClick={() => refsQuery.refetch()} disabled={refsQuery.isFetching}>
                      {refsQuery.isFetching ? "Updating accounts" : "Update accounts from QuickBooks"}
                    </Button>
                    <Button onClick={() => saveMapping.mutate()} disabled={saveMapping.isPending || !draft}>
                      {saveMapping.isPending ? "Saving" : "Save mapping"}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  {refsQuery.isError && <p className="mb-3 text-sm text-muted-foreground">QuickBooks accounts could not be loaded. The names stay as they were last saved.</p>}
                  {mappingQuery.isError ? <p className="text-sm text-muted-foreground">The mapping could not be loaded.</p> : (
                    <NameTable
                      rows={rows.filter((row) => section.kinds.includes(row.kind))}
                      accounts={refsQuery.data?.accounts ?? []}
                      classes={refsQuery.data?.classes ?? []}
                      accountsReady={!refsQuery.isLoading && !refsQuery.isError}
                      onChange={changeRow}
                    />
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          ))}
        </Tabs>
      </TabsContent>
      <TabsContent value="sync-log">
        <DsrSyncLog />
      </TabsContent>
      <TabsContent value="close-report">
        <LastFifteenDays />
      </TabsContent>
    </Tabs>
  );
}

export default function ToastSales() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [date, setDate] = useState(yesterday);
  const [review, setReview] = useState<DayReview | null>(null);
  const [scan, setScan] = useState<ScanRow[]>([]);
  const [deposits, setDeposits] = useState<DepositRow[]>([]);
  const [depositAdvice, setDepositAdvice] = useState("");
  const [outstanding, setOutstanding] = useState<OutstandingReport | null>(null);
  const [cashDeposits, setCashDeposits] = useState<CashDepositReport | null>(null);
  const [pickedCash, setPickedCash] = useState<string[]>([]);
  const [depositedOn, setDepositedOn] = useState(today);
  const [noticeDraft, setNoticeDraft] = useState<Record<string, string>>({});
  const [liabilityMonths, setLiabilityMonths] = useState<LiabilityMonth[]>([]);
  const [liabilityProgress, setLiabilityProgress] = useState("");
  const [openSources, setOpenSources] = useState<Record<string, boolean>>({});
  const [checkError, setCheckError] = useState("");
  const [agentBox, setAgentBox] = useState<"working" | "done" | null>(null);
  const agentJobs = useRef(0);
  const agentTimer = useRef<number | null>(null);
  const [talk, setTalk] = useState<DayTalk[]>([]);
  const [talkDraft, setTalkDraft] = useState("");
  const [proposal, setProposal] = useState<DayProposal | null>(null);
  const [guestSearch, setGuestSearch] = useState("");
  const [guestKey, setGuestKey] = useState<string | null>(null);
  const [ledgerProgress, setLedgerProgress] = useState("");

  const noticeQuery = useQuery<{ notices: NoticeSetting[] }>({
    queryKey: ["/api/accounting/toast-sales/notices"],
  });
  const ledgerQuery = useQuery<LedgerReport>({
    queryKey: ["/api/accounting/toast-sales/deposit-ledger"],
  });
  const pastQuery = useQuery<PastReport>({
    queryKey: ["/api/accounting/toast-sales/deposit-ledger/past"],
  });
  const guestQuery = useQuery<GuestLedger>({
    queryKey: ["/api/accounting/toast-sales/deposit-ledger/entries", { customer: guestKey }],
    enabled: Boolean(guestKey),
  });

  useEffect(() => {
    if (!noticeQuery.data?.notices) return;
    const next: Record<string, string> = {};
    noticeQuery.data.notices.forEach((notice) => { next[notice.key] = notice.emails; });
    setNoticeDraft(next);
  }, [noticeQuery.data]);

  useEffect(() => {
    setTalk([]);
    setTalkDraft("");
    setProposal(null);
  }, [review?.date]);

  useEffect(() => {
    if (!review || talk.length) return;
    const tastingAdvice = review.advice?.recommendations.find((item) => item.kind === "tasting");
    const tasting = review.choices
      ? review.choices.find((choice) => choice.action === "credit-tastings") ?? null
      : tastingAdvice ? {
        action: "credit-tastings",
        label: "Credit tours and tastings and reduce these guest deposits",
        detail: tastingAdvice.detail,
        name: "",
        account: tastingAdvice.account,
      } : null;
    if (tasting) setProposal(tasting);
  }, [review, talk.length]);

  useEffect(() => () => {
    if (agentTimer.current) window.clearTimeout(agentTimer.current);
  }, []);

  const startAgent = () => {
    if (agentTimer.current) window.clearTimeout(agentTimer.current);
    agentJobs.current += 1;
    setAgentBox("working");
  };
  const finishAgent = () => {
    agentJobs.current = Math.max(0, agentJobs.current - 1);
    if (agentJobs.current > 0) return;
    setAgentBox("done");
    agentTimer.current = window.setTimeout(() => setAgentBox(null), 10000);
  };

  const check = useMutation({
    mutationFn: async (businessDate: string) => {
      const response = await apiRequest("GET", `/api/accounting/toast-sales?date=${businessDate}`);
      return response.json() as Promise<DayReview>;
    },
    onMutate: () => startAgent(),
    onSuccess: (result) => {
      setDate(result.date);
      setReview(result);
      setCheckError("");
    },
    onError: (error: Error) => {
      setCheckError(error.message);
      toast({ title: "Could not check Toast", description: error.message, variant: "destructive" });
    },
    onSettled: () => finishAgent(),
  });

  const scanDays = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("GET", `/api/accounting/toast-sales/scan?through=${date}&days=7`);
      return response.json() as Promise<ScanRow[]>;
    },
    onMutate: () => startAgent(),
    onSuccess: (rows) => setScan(rows),
    onError: (error: Error) => toast({ title: "Could not scan the week", description: error.message, variant: "destructive" }),
    onSettled: () => finishAgent(),
  });

  const depositsCheck = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("GET", `/api/accounting/toast-sales/deposits?through=${date}&days=7`);
      return response.json() as Promise<DepositReport>;
    },
    onSuccess: (report) => {
      setDeposits(report.rows || []);
      setDepositAdvice(report.advice || "");
    },
    onError: (error: Error) => toast({ title: "Could not compare deposits", description: error.message, variant: "destructive" }),
  });
  const liabilityReview = useMutation({
    mutationFn: async () => {
      const ranges = monthRanges("2026-01-01", yesterday());
      const months: LiabilityMonth[] = [];
      for (const range of ranges) {
        setLiabilityProgress(`Reading ${range.label}`);
        const response = await apiRequest("GET", `/api/accounting/toast-sales/deposit-liability?from=${range.from}&to=${range.to}`);
        months.push(await response.json());
        setLiabilityMonths([...months]);
      }
      setLiabilityProgress("");
      return months;
    },
    onError: (error: Error) => {
      setLiabilityProgress("");
      toast({ title: "Could not review guest deposits", description: error.message, variant: "destructive" });
    },
  });
  const refreshLedger = useMutation({
    mutationFn: async () => {
      const ranges = monthRanges("2026-01-01", yesterday());
      for (const range of ranges) {
        setLedgerProgress(`Reading ${range.label}`);
        const response = await apiRequest("POST", "/api/accounting/toast-sales/deposit-ledger/sync", { from: range.from, to: range.to });
        await response.json();
      }
      setLedgerProgress("");
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["/api/accounting/toast-sales/deposit-ledger"] });
      await queryClient.invalidateQueries({ queryKey: ["/api/accounting/toast-sales/deposit-ledger/past"] });
      toast({ title: "Guest deposit ledger updated" });
    },
    onError: (error: Error) => {
      setLedgerProgress("");
      toast({ title: "The guest ledger was not updated", description: error.message, variant: "destructive" });
    },
  });
  const postPast = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/accounting/toast-sales/deposit-ledger/past");
      return response.json() as Promise<{ doc: string; count: number; total: number; creditAccount: string; liability: string }>;
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ["/api/accounting/toast-sales/deposit-ledger"] });
      await queryClient.invalidateQueries({ queryKey: ["/api/accounting/toast-sales/deposit-ledger/past"] });
      toast({ title: `Posted ${result.doc}`, description: `${result.count} deposits, ${money(result.total)}. Debit ${result.liability}. Credit ${result.creditAccount}.` });
    },
    onError: (error: Error) => toast({ title: "The reconciling journal was not posted", description: error.message, variant: "destructive" }),
  });

  const bankAccounts = useQuery<{ accounts: { id: string; name: string; full: string; number: string; type: string }[] }>({
    queryKey: ["/api/accounting/reconcile/accounts"],
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/accounting/reconcile/accounts");
      return response.json();
    },
  });
  const clinton = (bankAccounts.data?.accounts ?? []).find((account) => account.number.replace(/\s/g, "") === "100000" || /clinton savings/i.test(account.full || account.name));
  const cashCheck = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("GET", `/api/accounting/toast-sales/cash-deposits?through=${today()}`);
      return response.json() as Promise<CashDepositReport>;
    },
    onSuccess: (result) => setCashDeposits(result),
    onError: (error: Error) => toast({ title: "Could not match cash deposits", description: error.message, variant: "destructive" }),
  });
  const uploadCashStatement = useMutation({
    mutationFn: async (file: File) => {
      if (!clinton) throw new Error("Clinton Savings Bank was not found in QuickBooks.");
      const body = new FormData();
      body.append("file", file);
      body.append("accountId", clinton.id);
      const response = await fetch("/api/accounting/reconcile/statements", { method: "POST", body, credentials: "include" });
      const payload = await response.json().catch(() => ({ message: "The statement was not read." }));
      if (!response.ok) throw new Error(payload.message || "The statement was not read.");
      return payload as { count: number; from: string; through: string };
    },
    onSuccess: async (result) => {
      toast({ title: "Bank statement saved", description: `${result.count} lines from ${result.from} through ${result.through}.` });
      const matched = await cashCheck.mutateAsync();
      setCashDeposits(matched);
    },
    onError: (error: Error) => toast({ title: "The bank statement was not saved", description: error.message, variant: "destructive" }),
  });
  const acceptCash = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/accounting/toast-sales/cash-deposits/accept", { through: cashDeposits?.through || today() });
      return response.json() as Promise<CashDepositReport>;
    },
    onSuccess: (result) => {
      setCashDeposits(result);
      toast({ title: "Matched cash marked deposited" });
      if (outstanding) outstandingCheck.mutate();
    },
    onError: (error: Error) => toast({ title: "The cash matches were not saved", description: error.message, variant: "destructive" }),
  });

  const outstandingCheck = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("GET", `/api/accounting/toast-sales/outstanding?through=${today()}`);
      return response.json() as Promise<OutstandingReport>;
    },
    onSuccess: (result) => {
      setOutstanding(result);
      setPickedCash([]);
    },
    onError: (error: Error) => toast({ title: "Could not list deposits", description: error.message, variant: "destructive" }),
  });

  const clearCash = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/accounting/toast-sales/outstanding/clear", { dates: pickedCash, depositedOn });
      return response.json() as Promise<OutstandingReport>;
    },
    onSuccess: (result) => {
      setOutstanding(result);
      setPickedCash([]);
      toast({ title: "Cash marked deposited" });
    },
    onError: (error: Error) => toast({ title: "Cash was not marked deposited", description: error.message, variant: "destructive" }),
  });

  const saveNotices = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("PUT", "/api/accounting/toast-sales/notices", { notices: noticeDraft });
      return response.json() as Promise<{ notices: NoticeSetting[] }>;
    },
    onSuccess: (result) => {
      queryClient.setQueryData(["/api/accounting/toast-sales/notices"], result);
      toast({ title: "Notice emails saved" });
    },
    onError: (error: Error) => toast({ title: "Notice emails were not saved", description: error.message, variant: "destructive" }),
  });

  const useMapping = useMutation({
    mutationFn: async (item: { kind: string; name: string; account: string }) => {
      const response = await apiRequest("POST", "/api/accounting/toast-sales/mapping/name", item);
      return response.json();
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["/api/accounting/toast-sales/mapping"] });
      toast({ title: "Mapping saved", description: "Check this date again. The next journal uses this account." });
      const refreshed = await check.mutateAsync(date);
      setReview(refreshed);
    },
    onError: (error: Error) => toast({ title: "The mapping was not saved", description: error.message, variant: "destructive" }),
  });

  const discuss = useMutation({
    mutationFn: async (messages: DayTalk[]) => {
      const response = await apiRequest("POST", "/api/accounting/toast-sales/discuss", { date, messages });
      return response.json() as Promise<{ reply: string; proposal: DayProposal | null }>;
    },
    onSuccess: (result) => {
      setTalk((current) => [...current, { role: "assistant", content: result.reply }]);
      setProposal(result.proposal);
    },
    onError: (error: Error) => toast({ title: "The day was not discussed", description: error.message, variant: "destructive" }),
  });

  const tastingAdvice = review?.advice?.recommendations.find((item) => item.kind === "tasting");
  const tastingChoice = review?.choices
    ? review.choices.find((choice) => choice.action === "credit-tastings") ?? null
    : tastingAdvice ? {
      action: "credit-tastings",
      label: "Credit tours and tastings and reduce these guest deposits",
      detail: tastingAdvice.detail,
      name: "",
      account: tastingAdvice.account,
    } : null;
  const applyChoice = useMutation({
    mutationFn: async (choice: DayProposal) => {
      const response = await apiRequest("POST", "/api/accounting/toast-sales/apply", { date: review?.date || date, action: choice.action, name: choice.name, messages: talk });
      return response.json() as Promise<{ reply: string }>;
    },
    onSuccess: async (result) => {
      setTalk((current) => [...current, { role: "assistant", content: result.reply }]);
      setProposal(null);
      toast({ title: result.reply });
      await queryClient.invalidateQueries({ queryKey: ["/api/accounting/toast-sales/agent"] });
      const refreshed = await check.mutateAsync(review?.date || date);
      setReview(refreshed);
    },
    onError: (error: Error) => toast({ title: "The correction was not applied", description: error.message, variant: "destructive" }),
  });

  const post = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/accounting/toast-sales/post", { date });
      return response.json() as Promise<{ doc: string; mode: string }>;
    },
    onSuccess: async (result) => {
      toast({ title: result.mode === "post-day" ? `Posted ${result.doc}` : `Posted the difference ${result.doc}` });
      await queryClient.invalidateQueries({ queryKey: ["/api/accounting/toast-sales/agent"] });
      const refreshed = await check.mutateAsync(review?.date || date);
      setReview(refreshed);
    },
    onError: (error: Error) => toast({ title: "QuickBooks was not changed", description: error.message, variant: "destructive" }),
  });

  const guestNeedle = guestSearch.trim().toLowerCase();
  const upcomingEvents = (guest: GuestBalance) => (guest.events || []).filter((event) => event.date >= today() && event.amount >= 0.01);
  const guestRows = (ledgerQuery.data?.customers ?? []).flatMap((guest) => {
    const events = upcomingEvents(guest);
    const matches = !guestNeedle || [guest.name, guest.email, guest.phone].join(" ").toLowerCase().includes(guestNeedle);
    if (!matches || events.length === 0) return [];
    const credits = events.reduce((sum, event) => sum + (event.credits ?? event.amount), 0);
    const debits = events.reduce((sum, event) => sum + (event.debits ?? 0), 0);
    const balance = events.reduce((sum, event) => sum + event.amount, 0);
    return [{ ...guest, events, credits: Math.round(credits * 100) / 100, debits: Math.round(debits * 100) / 100, balance: Math.round(balance * 100) / 100 }];
  });
  const ledgerSpan = ledgerQuery.data?.through
    ? `Saved from ${ledgerQuery.data.from} through ${ledgerQuery.data.through}.`
    : "No guest deposits are saved yet.";
  const depositsCollected = liabilityMonths.reduce((sum, month) => sum + month.collected, 0);
  const depositsRedeemed = liabilityMonths.reduce((sum, month) => sum + month.redeemed, 0);
  const depositsOutstanding = Math.round((depositsCollected - depositsRedeemed) * 100) / 100;
  const quickBooksOwed = liabilityMonths[liabilityMonths.length - 1]?.quickBooksOwed ?? 0;

  const agent = useQuery<DsrAgentBrief>({
    queryKey: ["/api/accounting/toast-sales/agent"],
  });

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold">DSR</h2>
        <p className="text-muted-foreground mt-1 max-w-3xl">
          The agent lists the closed days that still need a person before every daily sales report is in QuickBooks and every deposit matches. The DSR tab then checks one Toast business date. Cash deposits, outstanding deposits, and guest deposits each have their own tab. Account and class on each mapping tab are chosen from the current QuickBooks lists. Save the mapping, and the next daily sales journal uses it.
        </p>
      </div>
      <DsrFrame
        cash={(
        <>
      <Card>
        <CardHeader>
          <CardTitle>Cash deposits</CardTitle>
          <CardDescription>
            Toast cash is listed by sales date. A match is the deposit on the Clinton Savings statement, or a cash deposit already posted in QuickBooks. One bank deposit can cover several consecutive cash days. A difference of 5 cents or less still matches, and the cents are shown.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-2">
              <Label htmlFor="cash-statement">Clinton Savings statement</Label>
              <Input
                id="cash-statement"
                type="file"
                accept=".csv,.xlsx,.xls,text/csv"
                disabled={uploadCashStatement.isPending || cashCheck.isPending}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) uploadCashStatement.mutate(file);
                  event.target.value = "";
                }}
              />
            </div>
            <Button onClick={() => cashCheck.mutate()} disabled={cashCheck.isPending || uploadCashStatement.isPending} data-testid="button-cash-deposits">
              {cashCheck.isPending ? "Matching cash" : "Match cash deposits"}
            </Button>
          </div>
          {cashDeposits ? <p className="text-sm text-muted-foreground">{cashDeposits.bankNote} {cashDeposits.matchRule}</p> : null}
        </CardContent>
      </Card>
      {cashDeposits && (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            <Card>
              <CardHeader className="pb-2"><CardDescription>Matched Toast cash</CardDescription><CardTitle>{money(cashDeposits.matchedTotal)}</CardTitle></CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardDescription>Toast cash still unmatched</CardDescription><CardTitle>{money(cashDeposits.unmatchedCashTotal)}</CardTitle></CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardDescription>Bank deposits unmatched</CardDescription><CardTitle>{cashDeposits.unmatchedBank.length}</CardTitle></CardHeader>
            </Card>
          </div>
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4">
              <div>
                <CardTitle>Matches</CardTitle>
                <CardDescription>Accepting a match marks those Toast cash days as deposited, so they leave Outstanding deposits.</CardDescription>
              </div>
              <Button onClick={() => acceptCash.mutate()} disabled={!cashDeposits.matches.length || acceptCash.isPending}>
                {acceptCash.isPending ? "Saving" : "Accept matches"}
              </Button>
            </CardHeader>
            <CardContent>
              {cashDeposits.matches.length === 0 ? <p className="text-sm text-muted-foreground">No Toast cash day matches a bank deposit yet.</p> : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Bank date</TableHead>
                      <TableHead>Bank deposit</TableHead>
                      <TableHead className="text-right">Bank</TableHead>
                      <TableHead>Toast cash days</TableHead>
                      <TableHead className="text-right">Toast</TableHead>
                      <TableHead className="text-right">Difference</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {cashDeposits.matches.map((row) => (
                      <TableRow key={row.bankId}>
                        <TableCell>{row.bankDate}</TableCell>
                        <TableCell className="max-w-xs whitespace-normal">{row.bankDescription}</TableCell>
                        <TableCell className="text-right">{money(row.bankAmount)}</TableCell>
                        <TableCell>{row.days.map((day) => `${day.date} ${money(day.amount)}`).join(", ")}</TableCell>
                        <TableCell className="text-right">{money(row.toastTotal)}</TableCell>
                        <TableCell className="text-right">{row.status === "exact" ? "Exact" : money(row.difference)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Toast cash with no bank match</CardTitle>
                <CardDescription>These days stay outstanding until a bank deposit matches them, or they are marked deposited.</CardDescription>
              </CardHeader>
              <CardContent>
                {cashDeposits.unmatchedCash.length === 0 ? <p className="text-sm text-muted-foreground">Every Toast cash day in this period has a match or is already marked deposited.</p> : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Sales date</TableHead>
                        <TableHead>Journal</TableHead>
                        <TableHead className="text-right">Cash</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {cashDeposits.unmatchedCash.map((row) => (
                        <TableRow key={row.date}>
                          <TableCell>{row.date}</TableCell>
                          <TableCell>{row.doc}</TableCell>
                          <TableCell className="text-right">{money(row.amount)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Bank deposits with no Toast match</CardTitle>
                <CardDescription>These deposits reached Clinton Savings and do not match the unmatched Toast cash.</CardDescription>
              </CardHeader>
              <CardContent>
                {cashDeposits.unmatchedBank.length === 0 ? <p className="text-sm text-muted-foreground">No unmatched bank deposit is in this period.</p> : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Deposit</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {cashDeposits.unmatchedBank.map((row) => (
                        <TableRow key={row.id}>
                          <TableCell>{row.date}</TableCell>
                          <TableCell className="max-w-xs whitespace-normal">{row.description}</TableCell>
                          <TableCell className="text-right">{money(row.amount)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
        </>
        )}
        dsr={(
        <>
      <Card>
        <CardHeader>
          <CardTitle>Agent</CardTitle>
          <CardDescription>
            {agent.data ? `Closed days through ${agent.data.through}. These are the days to clear before every daily sales report is in QuickBooks and every deposit matches.` : "Reading the last 15 closed days from Toast and QuickBooks."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {agent.isError ? <p className="text-sm text-destructive">{agent.error instanceof Error ? agent.error.message : "The agent could not read the daily sales days."}</p> : null}
          {agent.isFetching && !agent.data ? <p className="text-sm text-muted-foreground">The agent is comparing Toast with QuickBooks. Fifteen days takes a few minutes.</p> : null}
          {agent.data ? <p>{agent.data.briefing}</p> : null}
          {agent.data?.issues.map((issue) => (
            <div key={issue.date} className="flex flex-wrap items-start justify-between gap-3 border-t pt-3">
              <div>
                <p className="font-medium">{issue.date}</p>
                <p className="text-sm text-muted-foreground">Sales report {issue.dsr.toLowerCase()}. Deposit {issue.deposit.toLowerCase()}. {issue.detail}</p>
              </div>
              <Button variant="outline" size="sm" onClick={() => check.mutate(issue.date)} disabled={check.isPending}>Open this day</Button>
            </div>
          ))}
          {agent.data && !agent.data.issues.length ? <p className="text-sm text-muted-foreground">Nothing in these 15 days needs a correction. A deposit that is still pending is waiting on the bank.</p> : null}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Business date</CardTitle>
          <CardDescription>Check one business date. The lines for that day show under this date.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-2">
              <Label htmlFor="toast-date">Date</Label>
              <Input id="toast-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} data-testid="input-toast-date" />
            </div>
            <Button onClick={() => check.mutate(date)} disabled={check.isPending} data-testid="button-toast-check">
              {check.isPending ? "Checking" : "Check this date"}
            </Button>
            <Button variant="outline" onClick={() => scanDays.mutate()} disabled={scanDays.isPending} data-testid="button-toast-scan">
              {scanDays.isPending ? "Scanning" : "Find a mismatch in the last 7 days"}
            </Button>
          </div>
          {check.isPending && <p className="text-sm text-muted-foreground">Reading Toast for {date}. The lines will show here.</p>}
          {checkError && !check.isPending && <p className="text-sm text-destructive">{checkError}</p>}
          <Dialog open={agentBox !== null} onOpenChange={(open) => {
            if (open || agentBox === "working") return;
            if (agentTimer.current) window.clearTimeout(agentTimer.current);
            setAgentBox(null);
          }}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{agentBox === "done" ? "Done" : "Your agent is working on your request"}</DialogTitle>
                <DialogDescription>
                  {agentBox === "done" ? "This box will close in 10 seconds." : "Check this date and Find a mismatch keep this box open until the work finishes."}
                </DialogDescription>
              </DialogHeader>
            </DialogContent>
          </Dialog>
        </CardContent>
      </Card>
      {review && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>{review.date}</CardTitle>
              <CardDescription>{review.orderCount} Toast orders. {review.journals.length ? `Journal ${review.journals.map((journal) => journal.doc).join(", ")} is already in QuickBooks.` : "No Toast journal is in QuickBooks for this date yet."}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {!review.advice?.recommendations.length && <p>{review.finding}</p>}
              <p className="text-sm text-muted-foreground">The journal would deposit {money(review.bankExpected)} to Clinton Savings Bank. That deposit is compared after it arrives, not on the sales date.</p>
              {review.plugNote && <p className="text-sm text-muted-foreground">{review.plugNote}</p>}
              {review.postBlock && !review.matched && <p className="text-sm text-muted-foreground">{review.postBlock}</p>}
              <div className="flex flex-wrap gap-2">
                {tastingChoice ? (
                  <Button onClick={() => applyChoice.mutate(tastingChoice)} disabled={applyChoice.isPending || post.isPending} data-testid="button-toast-agree-tastings">
                    {applyChoice.isPending ? "Working" : `Agree and ${tastingChoice.label.charAt(0).toLowerCase()}${tastingChoice.label.slice(1)}`}
                  </Button>
                ) : null}
                <Button onClick={() => post.mutate()} disabled={!review.canPost || post.isPending || applyChoice.isPending} data-testid="button-toast-post">
                  {review.mode === "post-day" ? "Post this day" : "Post the difference"}
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Correct this day</CardTitle>
              <CardDescription>The lines are not typed in by hand. When the day already names the correction, agree and the agent makes that change. Otherwise say what happened in ordinary words. A correction or a post happens only when you press the button. If the day cannot be corrected here, ask the accounting manager.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {talk.length === 0 ? <p className="text-sm text-muted-foreground">For example: the second card was not charged, or the large party was a tour.</p> : talk.map((item, index) => (
                <p key={`${item.role}-${index}`} className={item.role === "assistant" ? "text-sm" : "text-sm text-muted-foreground"}>{item.role === "assistant" ? item.content : `You: ${item.content}`}</p>
              ))}
              {proposal ? (
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">{proposal.detail}</p>
                  <Button onClick={() => applyChoice.mutate(proposal)} disabled={applyChoice.isPending || discuss.isPending}>
                    {applyChoice.isPending ? "Working" : proposal.label}
                  </Button>
                </div>
              ) : null}
              <Textarea
                value={talkDraft}
                onChange={(event) => setTalkDraft(event.target.value)}
                placeholder="What happened on this day?"
                rows={3}
              />
              <Button
                variant="outline"
                disabled={discuss.isPending || applyChoice.isPending || !talkDraft.trim()}
                onClick={() => {
                  const content = talkDraft.trim();
                  const messages = [...talk, { role: "user" as const, content }];
                  setTalk(messages);
                  setTalkDraft("");
                  setProposal(null);
                  discuss.mutate(messages);
                }}
              >
                {discuss.isPending ? "Reading the day" : "Send"}
              </Button>
            </CardContent>
          </Card>

          {(review.advice?.recommendations.length || review.advice?.checks.length) ? (
            <Card>
              <CardHeader>
                <CardTitle>How to fix this day</CardTitle>
                <CardDescription>The recommendation uses the Toast checks and the mapping. A deposit with no item on the check, in multiples of $20, is a tasting or a tour and is credited to Tours & Tastings. Open guest deposits of those same amounts are reduced so the guest list stays in balance. Agree with the recommendation and the agent makes that change.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {review.advice?.summary && <p>{review.advice.summary}</p>}
                {review.advice?.recommendations.map((item) => (
                  <div key={`${item.kind}-${item.name}-${item.title}`} className="space-y-2">
                    <p className="font-medium">{item.title}</p>
                    <p className="text-sm text-muted-foreground">{item.detail}</p>
                    {item.kind === "map" && item.account && item.name ? (
                      <Button variant="outline" onClick={() => useMapping.mutate({ kind: item.toastKind || "OTHERTENDER", name: item.name, account: item.account })} disabled={useMapping.isPending}>
                        {useMapping.isPending ? "Saving" : `Use ${item.account}`}
                      </Button>
                    ) : null}
                    {item.kind === "tasting" && tastingChoice ? (
                      <Button onClick={() => applyChoice.mutate(tastingChoice)} disabled={applyChoice.isPending} data-testid="button-toast-agree-tasting-advice">
                        {applyChoice.isPending ? "Working" : `Agree and ${tastingChoice.label.charAt(0).toLowerCase()}${tastingChoice.label.slice(1)}`}
                      </Button>
                    ) : null}
                  </div>
                ))}
                {(review.advice?.checks.length || 0) > 0 && (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Check</TableHead>
                        <TableHead>Guest</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                        <TableHead>Paid</TableHead>
                        <TableHead>What to do</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {review.advice?.checks.map((item) => (
                        <TableRow key={`${item.check}-${item.guest}`}>
                          <TableCell>{item.check}</TableCell>
                          <TableCell>{item.guest}</TableCell>
                          <TableCell className="text-right">{money(item.amount)}</TableCell>
                          <TableCell>{item.paidOn || item.status || "—"}</TableCell>
                          <TableCell>{item.depositNote || (item.tastings ? `Credit Tours & Tastings for ${item.tastings} guests` : item.deposit ? "Deposit used with no sale" : "Use Correct this day")}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          ) : null}

          {review.unmapped.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Not in the mapping</CardTitle>
                <CardDescription>These Toast names need an account before the day can be posted.</CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Type</TableHead>
                      <TableHead>Name</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {review.unmapped.map((item) => (
                      <TableRow key={`${item.kind}-${item.name}`}>
                        <TableCell>{item.kind}</TableCell>
                        <TableCell>{item.name}</TableCell>
                        <TableCell className="text-right">{money(item.amount)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Accounts</CardTitle>
              <CardDescription>Positive amounts are credits, the way sales appear. The difference is Toast minus QuickBooks. Names that share an account are added into one line. Open Amounts to see each name and the dollars that were added. Cash deposits and card deposits stay on their own lines.</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Account</TableHead>
                    <TableHead>Class</TableHead>
                    <TableHead className="text-right">Toast</TableHead>
                    <TableHead className="text-right">QuickBooks</TableHead>
                    <TableHead className="text-right">Difference</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {review.lines.map((line) => {
                    const lineKey = `${line.accountName}|${line.className}|${line.detail || ""}`;
                    const sources = line.sources ?? [];
                    const open = Boolean(openSources[lineKey]);
                    return (
                      <Fragment key={lineKey}>
                        <TableRow>
                          <TableCell>
                            <div>{line.accountName}</div>
                            {line.detail ? <div className="text-xs text-muted-foreground">{line.detail}</div> : null}
                            {sources.length > 0 ? (
                              <button
                                type="button"
                                className="text-xs text-muted-foreground underline"
                                onClick={() => setOpenSources((current) => ({ ...current, [lineKey]: !current[lineKey] }))}
                              >
                                {open ? "Hide amounts" : `Amounts (${sources.length})`}
                              </button>
                            ) : null}
                          </TableCell>
                          <TableCell>{line.className}</TableCell>
                          <TableCell className="text-right">{money(line.toast)}</TableCell>
                          <TableCell className="text-right">{money(line.quickbooks)}</TableCell>
                          <TableCell className="text-right">{money(line.difference)}</TableCell>
                        </TableRow>
                        {open ? sources.map((source) => (
                          <TableRow key={`${lineKey}|${source.name}`}>
                            <TableCell className="pl-8 text-muted-foreground">{source.name}</TableCell>
                            <TableCell />
                            <TableCell className="text-right text-muted-foreground">{money(source.amount)}</TableCell>
                            <TableCell />
                            <TableCell />
                          </TableRow>
                        )) : null}
                      </Fragment>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {review.deposits.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Bank deposits that day</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1">
                {review.deposits.map((deposit) => (
                  <p key={deposit.id} className="text-sm text-muted-foreground">{deposit.account} {money(deposit.total)} {deposit.note}</p>
                ))}
              </CardContent>
            </Card>
          )}
        </>
      )}
      {scan.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Last 7 days</CardTitle>
            <CardDescription>A day with no journal yet can be posted. A gap appears only when QuickBooks already has a journal for that date.</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Largest gap</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {scan.map((row) => (
                  <TableRow key={row.date}>
                    <TableCell>{row.date}</TableCell>
                    <TableCell>{row.matched ? "Matches" : row.note}</TableCell>
                    <TableCell>{row.matched || !row.account ? "—" : `${row.account} ${money(row.difference)}`}</TableCell>
                    <TableCell>
                      <Button variant="ghost" onClick={() => check.mutate(row.date)}>Open</Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

        </>
        )}
        guests={(
        <>
      <Card>
        <CardHeader>
          <CardTitle>Guest deposits since January 1</CardTitle>
          <CardDescription>
            A Toast Tables, function, banquet, or event deposit credits 214000 Toast - Reservation Deposits on the day the guest pays. The same account is debited when that visit uses the deposit. A deposit line that only restates money already collected washes out. Sales with no category go to Event Revenue, so they stay off this liability. A deposit used with no separate redemption line becomes Event Revenue on the visit date.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Journals already in QuickBooks stay as they are. This reads Toast from January 1 through yesterday and compares it with the balance on 214000. It treats January 1 as a zero start. The result is one journal for the whole difference. Reading the year takes several minutes.
          </p>
          <Button onClick={() => liabilityReview.mutate()} disabled={liabilityReview.isPending} data-testid="button-deposit-liability">
            {liabilityReview.isPending ? liabilityProgress || "Reading Toast" : "Review guest deposits"}
          </Button>
          {liabilityMonths.length > 0 && (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Month</TableHead>
                    <TableHead className="text-right">Collected</TableHead>
                    <TableHead className="text-right">Redeemed</TableHead>
                    <TableHead className="text-right">Still held</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {liabilityMonths.map((month) => (
                    <TableRow key={month.from}>
                      <TableCell>{monthRanges(month.from, month.to)[0]?.label || month.from}</TableCell>
                      <TableCell className="text-right">{money(month.collected)}</TableCell>
                      <TableCell className="text-right">{money(month.redeemed)}</TableCell>
                      <TableCell className="text-right">{money(month.outstanding)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="space-y-2 text-sm">
                <p>Toast still holds {money(depositsOutstanding)} for guests. Collected {money(depositsCollected)}, redeemed {money(depositsRedeemed)}.</p>
                <p>QuickBooks 214000 currently shows {money(quickBooksOwed)} owed to guests.</p>
                <p>{depositCorrection(depositsOutstanding, quickBooksOwed)}</p>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Guest deposit ledger</CardTitle>
          <CardDescription>
            Each guest keeps a running record. A deposit collected, or paid ahead of the visit, is a credit. Using that deposit on the visit is a debit. This list is money still held for an event that has not arrived. A reservation date that has passed is listed under Reservations that have passed. A guest who was charged more than was collected has no deposit left, so that guest is not listed here. Checking a sales date saves that day. Update from Toast reads January 1 through yesterday and replaces each saved day. Cash taken to the bank stays on the outstanding cash list, separate from this ledger.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">{ledgerQuery.isLoading ? "Loading the saved ledger." : ledgerSpan} {ledgerQuery.data?.days ? `${ledgerQuery.data.days} days are saved.` : ""} Reading the year takes several minutes.</p>
          <div className="flex flex-wrap items-end gap-3">
            <Button onClick={() => refreshLedger.mutate()} disabled={refreshLedger.isPending} data-testid="button-deposit-ledger">
              {refreshLedger.isPending ? ledgerProgress || "Reading Toast" : "Update from Toast"}
            </Button>
            <Input value={guestSearch} onChange={(event) => setGuestSearch(event.target.value)} placeholder="Search a guest, email, or phone" className="max-w-xs" />
          </div>
          {ledgerQuery.isError ? <p className="text-sm text-muted-foreground">The guest ledger could not be loaded.</p> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Guest</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Event</TableHead>
                  <TableHead className="text-right">Credits</TableHead>
                  <TableHead className="text-right">Debits</TableHead>
                  <TableHead className="text-right">Still held</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {guestRows.map((guest) => (
                  <TableRow key={guest.key}>
                    <TableCell>{guest.name}</TableCell>
                    <TableCell>{guest.email || guest.phone || "—"}</TableCell>
                    <TableCell>
                      {(guest.events || []).length === 0 ? "—" : (guest.events || []).map((event) => (
                        <div key={event.date}>{event.date}{(guest.events || []).length > 1 ? ` · ${money(event.amount)}` : ""}</div>
                      ))}
                    </TableCell>
                    <TableCell className="text-right">{money(guest.credits)}</TableCell>
                    <TableCell className="text-right">{money(guest.debits)}</TableCell>
                    <TableCell className="text-right">{money(guest.balance)}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" onClick={() => setGuestKey(guest.key === guestKey ? null : guest.key)}>
                        {guest.key === guestKey ? "Hide ledger" : "Ledger"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {guestRows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="text-muted-foreground">{guestNeedle ? "No upcoming deposit matches." : "No guest still has a deposit for an event that has not arrived."}</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          )}
          {guestKey && (
            <div className="space-y-2">
              <p className="text-sm">{guestQuery.data?.name || "Guest"}{guestQuery.data?.email ? ` · ${guestQuery.data.email}` : ""}</p>
              {guestQuery.isLoading ? <p className="text-sm text-muted-foreground">Loading this ledger.</p> : guestQuery.isError ? <p className="text-sm text-muted-foreground">This ledger could not be loaded.</p> : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Event</TableHead>
                      <TableHead>Visit</TableHead>
                      <TableHead>What happened</TableHead>
                      <TableHead className="text-right">Credit</TableHead>
                      <TableHead className="text-right">Debit</TableHead>
                      <TableHead className="text-right">Balance</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(guestQuery.data?.entries ?? []).map((entry, index) => (
                      <TableRow key={`${entry.date}-${entry.memo}-${index}`}>
                        <TableCell>{entry.date}</TableCell>
                        <TableCell>{entry.eventDate || entry.visitDate}</TableCell>
                        <TableCell>{entry.visitDate}</TableCell>
                        <TableCell>{entry.memo}</TableCell>
                        <TableCell className="text-right">{entry.credit ? money(entry.credit) : "—"}</TableCell>
                        <TableCell className="text-right">{entry.debit ? money(entry.debit) : "—"}</TableCell>
                        <TableCell className="text-right">{money(entry.balance)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Reservations that have passed</CardTitle>
          <CardDescription>
            Toast Tables is where many deposits are paid. A deposit still held after its reservation date is listed with the guest and that date. Posting writes one journal. Each guest is a debit to 214000 Toast - Reservation Deposits and a credit to Event Revenue, and the line names the guest, Toast Tables or the other Toast source, and the reservation date.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {pastQuery.isLoading ? <p className="text-sm text-muted-foreground">Loading past reservation deposits.</p> : pastQuery.isError ? <p className="text-sm text-muted-foreground">Past reservation deposits could not be loaded.</p> : (
            <>
              <p className="text-sm text-muted-foreground">
                {pastQuery.data?.days
                  ? `${pastQuery.data.count} deposits are still held for reservation dates that have passed, ${money(pastQuery.data.total)}. ${pastQuery.data.toastTables} of them are Toast Tables, ${money(pastQuery.data.toastTablesTotal)}.`
                  : "Update from Toast first. Reservation dates are read from the saved guest ledger."}
              </p>
              {(pastQuery.data?.deposits.length ?? 0) > 0 && (
                <div className="max-h-96 overflow-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Reservation</TableHead>
                        <TableHead>Guest</TableHead>
                        <TableHead>Source</TableHead>
                        <TableHead className="text-right">Still held</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pastQuery.data?.deposits.map((deposit) => (
                        <TableRow key={`${deposit.customerKey}|${deposit.reservationDate}`}>
                          <TableCell>{deposit.reservationDate}</TableCell>
                          <TableCell>{deposit.name}{deposit.email ? <span className="block text-xs text-muted-foreground">{deposit.email}</span> : null}</TableCell>
                          <TableCell>{deposit.source}</TableCell>
                          <TableCell className="text-right">{money(deposit.amount)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
              <Button onClick={() => postPast.mutate()} disabled={!pastQuery.data?.count || postPast.isPending} data-testid="button-post-past-deposits">
                {postPast.isPending ? "Posting" : pastQuery.data?.count ? `Post journal for ${money(pastQuery.data.total)}` : "Nothing to post"}
              </Button>
            </>
          )}
        </CardContent>
      </Card>
        </>
        )}
        outstanding={(
        <>
      <Card>
        <CardHeader>
          <CardTitle>Notice emails</CardTitle>
          <CardDescription>Each notice can go to more than one person. Separate addresses with a comma. Leave a notice blank to turn it off.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 max-w-2xl">
          {(noticeQuery.data?.notices ?? []).map((notice) => (
            <div key={notice.key} className="space-y-2">
              <Label htmlFor={`notice-${notice.key}`}>{notice.label}</Label>
              <Input
                id={`notice-${notice.key}`}
                value={noticeDraft[notice.key] ?? notice.emails}
                onChange={(event) => setNoticeDraft((current) => ({ ...current, [notice.key]: event.target.value }))}
                placeholder="name@nashobawinery.com, other@nashobawinery.com"
              />
            </div>
          ))}
          <Button onClick={() => saveNotices.mutate()} disabled={saveNotices.isPending || !noticeQuery.data}>
            {saveNotices.isPending ? "Saving" : "Save notice emails"}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Bank deposits</CardTitle>
          <CardDescription>Compare the sales posting with the deposit that reached the bank, and list cash and cards that are still outstanding.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="space-y-2">
            <Label htmlFor="deposit-date">Through date</Label>
            <Input id="deposit-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </div>
          <Button variant="outline" onClick={() => depositsCheck.mutate()} disabled={depositsCheck.isPending} data-testid="button-toast-deposits">
            {depositsCheck.isPending ? "Comparing deposits" : "Compare deposits"}
          </Button>
          <Button onClick={() => outstandingCheck.mutate()} disabled={outstandingCheck.isPending} data-testid="button-toast-outstanding">
            {outstandingCheck.isPending ? "Listing deposits" : "Outstanding deposits"}
          </Button>
        </CardContent>
      </Card>

      {outstanding && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Outstanding cash deposits</CardTitle>
              <CardDescription>Cash on each Toast journal. It stays here until it is matched on Cash deposits or marked taken to the bank. Several days can be deposited together. Total still here: {money(outstanding.cashTotal)}.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {outstanding.cash.length === 0 ? <p className="text-sm text-muted-foreground">No cash is waiting to go to the bank.</p> : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead></TableHead>
                      <TableHead>Sales date</TableHead>
                      <TableHead>Journal</TableHead>
                      <TableHead className="text-right">Cash</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {outstanding.cash.map((row) => (
                      <TableRow key={row.date}>
                        <TableCell>
                          <Checkbox checked={pickedCash.includes(row.date)} onCheckedChange={() => setPickedCash((current) => current.includes(row.date) ? current.filter((item) => item !== row.date) : [...current, row.date])} />
                        </TableCell>
                        <TableCell>{row.date}</TableCell>
                        <TableCell>{row.doc}</TableCell>
                        <TableCell className="text-right">{money(row.amount)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              <div className="flex flex-wrap items-end gap-3">
                <div className="space-y-2">
                  <Label htmlFor="cash-deposited-on">Taken to the bank</Label>
                  <Input id="cash-deposited-on" type="date" value={depositedOn} onChange={(event) => setDepositedOn(event.target.value)} />
                </div>
                <Button onClick={() => clearCash.mutate()} disabled={!pickedCash.length || clearCash.isPending}>
                  {clearCash.isPending ? "Saving" : `Mark ${money((outstanding.cash ?? []).filter((row) => pickedCash.includes(row.date)).reduce((sum, row) => sum + row.amount, 0))} deposited`}
                </Button>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Outstanding card deposits</CardTitle>
              <CardDescription>Card batches from the last five days. A batch usually lands the next day, so older ones drop off this list. Total still in transit: {money(outstanding.cardTotal)}.</CardDescription>
            </CardHeader>
            <CardContent>
              {outstanding.card.length === 0 ? <p className="text-sm text-muted-foreground">No card batch is still in transit.</p> : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Sales date</TableHead>
                      <TableHead>Journal</TableHead>
                      <TableHead className="text-right">Cards</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {outstanding.card.map((row) => (
                      <TableRow key={row.date}>
                        <TableCell>{row.date}</TableCell>
                        <TableCell>{row.doc}</TableCell>
                        <TableCell className="text-right">{money(row.amount)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {deposits.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Deposits against the journal</CardTitle>
            <CardDescription>The sales posting is in before the bank deposit. Cards and cash are compared separately. When one day is short and the next day is over by the same card or cash amount, that deposit belongs to the earlier sales posting and the suggestion is to hold it in Toast Deposit in Transit. When they do not wash out, the suggestion names the account to debit or credit so the posting balances. Cash that has not gone to the bank yet is left on the sales posting. Cash - Bank says Unmatched until that cash is marked taken to the bank. Cards can still show the amount that reached the bank.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {depositAdvice && <p>{depositAdvice}</p>}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Sales date</TableHead>
                  <TableHead className="text-right">CC - DSR</TableHead>
                  <TableHead className="text-right">CC - Bank</TableHead>
                  <TableHead className="text-right">Cash - DSR</TableHead>
                  <TableHead className="text-right">Cash - Bank</TableHead>
                  <TableHead className="text-right">Over/Under</TableHead>
                  <TableHead>Suggested adjustment</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {deposits.map((row) => (
                  <TableRow key={row.date}>
                    <TableCell>{row.date}</TableCell>
                    <TableCell className="text-right">{money(row.cardJournal || 0)}</TableCell>
                    <TableCell className="text-right">{money(row.cardDeposit || 0)}</TableCell>
                    <TableCell className="text-right">{money(row.cashJournal || 0)}</TableCell>
                    <TableCell className="text-right">{row.cashAtBank == null && (row.cashJournal || 0) > 0.05 ? "Unmatched" : money(row.cashAtBank || 0)}</TableCell>
                    <TableCell className={`text-right ${row.difference == null ? "" : row.difference < -0.05 ? "text-red-700" : "text-green-700"}`}>{row.difference == null ? "—" : money(row.difference)}</TableCell>
                    <TableCell className="max-w-md whitespace-normal">{row.suggestion || row.note}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
        </>
        )}
      />
    </div>
  );
}

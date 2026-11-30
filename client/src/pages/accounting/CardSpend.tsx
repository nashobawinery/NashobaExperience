import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SearchableChoice } from "./SearchableChoice";

type Question = { title: string; count: number; amount: number };
type Status = {
  accounts: { id: string; full: string }[];
  amazon: { orders: number; items: number; remembered: number; questionCount: number; questions: Question[] };
  card: {
    lines: number;
    months: { month: string; count: number; charges: number; credits: number }[];
    recent: { date: string; description: string; memo: string; amount: number }[];
    closedMonth: string;
    closedMonthLabel: string;
    closedMonthUploaded: boolean;
  };
};

function dollars(value: number) {
  return value.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

function monthName(month: string) {
  const [year, number] = month.split("-");
  return new Date(Number(year), Number(number) - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
}

async function readError(response: Response) {
  const payload = await response.json().catch(() => ({ message: "The upload failed." }));
  throw new Error(payload.message || "The upload failed.");
}

export default function CardSpend() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [accountsChosen, setAccountsChosen] = useState<Record<string, string>>({});
  const status = useQuery<Status>({
    queryKey: ["/api/accounting/card-spend"],
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/accounting/card-spend");
      return response.json();
    },
  });

  const uploadAmazon = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch("/api/accounting/card-spend/amazon", { method: "POST", body: form, credentials: "include" });
      if (!response.ok) await readError(response);
      return response.json() as Promise<{ added: number; skipped: number; orders: number; items: number }>;
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["/api/accounting/card-spend"] });
      toast({ title: "Amazon orders read", description: `${result.added} new item${result.added === 1 ? "" : "s"} added. ${result.skipped} already stored and skipped.` });
    },
    onError: (error: Error) => toast({ title: "Amazon upload failed", description: error.message, variant: "destructive" }),
  });

  const uploadCard = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch("/api/accounting/card-spend/statement", { method: "POST", body: form, credentials: "include" });
      if (!response.ok) await readError(response);
      return response.json() as Promise<{ added: number; skipped: number; lines: number }>;
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["/api/accounting/card-spend"] });
      toast({ title: "Card activity read", description: `${result.added} new line${result.added === 1 ? "" : "s"} added. ${result.skipped} already stored and skipped.` });
    },
    onError: (error: Error) => toast({ title: "Card upload failed", description: error.message, variant: "destructive" }),
  });

  const remember = useMutation({
    mutationFn: async ({ title, accountId }: { title: string; accountId: string }) => {
      const response = await apiRequest("POST", "/api/accounting/card-spend/remember", { title, accountId });
      return response.json() as Promise<{ accountName: string }>;
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["/api/accounting/card-spend"] });
      toast({ title: "Account remembered", description: result.accountName });
    },
    onError: (error: Error) => toast({ title: "The account was not saved", description: error.message, variant: "destructive" }),
  });

  const data = status.data;
  const accountOptions = (data?.accounts ?? []).map((account) => ({ id: account.id, label: account.full }));

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold">Cards</h2>
        <p className="mt-1 max-w-3xl text-muted-foreground">
          Upload the Amazon Business order history and the American Express activity. A line that is already stored is skipped. When Amazon is connected later, its feed fills the same list and an upload only adds what the feed missed.
        </p>
      </div>
      {status.isError && <p className="text-sm text-destructive">{(status.error as Error).message}</p>}
      <Tabs defaultValue="amazon">
        <TabsList>
          <TabsTrigger value="amazon">Amazon</TabsTrigger>
          <TabsTrigger value="amex">American Express</TabsTrigger>
        </TabsList>
        <TabsContent value="amazon" className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <Card>
              <CardHeader className="pb-2"><CardDescription>Orders stored</CardDescription><CardTitle>{data ? data.amazon.orders : "—"}</CardTitle></CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardDescription>Items with an account</CardDescription><CardTitle>{data ? data.amazon.remembered : "—"}</CardTitle></CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardDescription>Products still asking</CardDescription><CardTitle>{data ? data.amazon.questionCount : "—"}</CardTitle></CardHeader>
            </Card>
          </div>
          <Card>
            <CardHeader>
              <CardTitle>Order history</CardTitle>
              <CardDescription>Download the order history from Amazon Business. Items already on file are left as they are.</CardDescription>
            </CardHeader>
            <CardContent>
              <Input
                type="file"
                accept=".csv,.xlsx,.xls,text/csv"
                aria-label="Amazon order history"
                disabled={uploadAmazon.isPending}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) uploadAmazon.mutate(file);
                  event.target.value = "";
                }}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Products without an account</CardTitle>
              <CardDescription>The account you choose is used the next time that product appears, including on Reconciliation.</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead className="text-right">Times</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead>Account</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(data?.amazon.questions ?? []).map((question) => (
                    <TableRow key={question.title}>
                      <TableCell className="max-w-md">{question.title}</TableCell>
                      <TableCell className="text-right">{question.count}</TableCell>
                      <TableCell className="text-right whitespace-nowrap">{dollars(question.amount)}</TableCell>
                      <TableCell className="min-w-64">
                        <div className="flex items-center gap-2">
                          <SearchableChoice
                            value={accountsChosen[question.title] || ""}
                            placeholder="Choose an account"
                            searchPlaceholder="Search accounts"
                            emptyText="No account matches."
                            options={accountOptions}
                            onChange={(id) => setAccountsChosen((current) => ({ ...current, [question.title]: id }))}
                          />
                          <Button
                            type="button"
                            size="sm"
                            disabled={!accountsChosen[question.title] || remember.isPending}
                            onClick={() => remember.mutate({ title: question.title, accountId: accountsChosen[question.title] })}
                          >
                            Save
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                  {data && data.amazon.questions.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={4} className="text-muted-foreground">
                        {data.amazon.items ? "Every stored product has an account." : "Upload an order history to start the list."}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="amex" className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <Card>
              <CardHeader className="pb-2"><CardDescription>Lines stored</CardDescription><CardTitle>{data ? data.card.lines : "—"}</CardTitle></CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardDescription>Months uploaded</CardDescription><CardTitle>{data ? data.card.months.length : "—"}</CardTitle></CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>{data ? data.card.closedMonthLabel : "Last closed month"}</CardDescription>
                <CardTitle className="text-2xl">{data ? (data.card.closedMonthUploaded ? "Uploaded" : "Missing") : "—"}</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">
                {data && !data.card.closedMonthUploaded ? "The accounting email asks for this statement once." : "This closed month is on file."}
              </CardContent>
            </Card>
          </div>
          <Card>
            <CardHeader>
              <CardTitle>Activity export</CardTitle>
              <CardDescription>Upload each closed month. A line already stored from an earlier file is skipped. There is no American Express feed, so this upload continues each month.</CardDescription>
            </CardHeader>
            <CardContent>
              <Input
                type="file"
                accept=".csv,.xlsx,.xls,text/csv"
                aria-label="American Express activity"
                disabled={uploadCard.isPending}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) uploadCard.mutate(file);
                  event.target.value = "";
                }}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Months on file</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Month</TableHead>
                    <TableHead className="text-right">Lines</TableHead>
                    <TableHead className="text-right">Charges</TableHead>
                    <TableHead className="text-right">Credits</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(data?.card.months ?? []).map((month) => (
                    <TableRow key={month.month}>
                      <TableCell>{monthName(month.month)}</TableCell>
                      <TableCell className="text-right">{month.count}</TableCell>
                      <TableCell className="text-right">{dollars(month.charges)}</TableCell>
                      <TableCell className="text-right">{dollars(month.credits)}</TableCell>
                    </TableRow>
                  ))}
                  {data && data.card.months.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={4} className="text-muted-foreground">No American Express activity is stored yet.</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

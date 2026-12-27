import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type Task = {
  id: string;
  taskKey: string;
  title: string;
  cadence: "weekly" | "monthly";
  status: "open" | "done";
  balanced: boolean;
  detail: string;
};

type Board = {
  weekStart: string;
  monthLabel: string;
  recipients: string[];
  tasks: Task[];
};

function shortDate(value: string) {
  const [year, month, day] = value.slice(0, 10).split("-");
  if (!year || !month || !day) return value;
  return `${month}/${day}/${year}`;
}

function destination(taskKey: string) {
  if (taskKey === "dsr") return "/accounting?section=dsr";
  if (taskKey === "us-foods") return "/accounting?section=expenses&screen=us-foods";
  if (taskKey === "amex-allocate" || taskKey === "amex-reconcile" || taskKey.startsWith("bank:")) return "/accounting?section=reconcile";
  if (taskKey === "statements") return "/accounting?section=expenses&screen=bill-pay";
  return "/accounting?section=tasks";
}

export default function Tasks() {
  const { toast } = useToast();
  const board = useQuery<Board>({ queryKey: ["/api/accounting/tasks"] });
  const [email, setEmail] = useState("");

  const saveEmail = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("PUT", "/api/accounting/task-notice", { email: email || board.data?.recipients[0] || "" });
      return response.json() as Promise<{ recipients: string[] }>;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["/api/accounting/tasks"] });
      toast({ title: "Accounting email saved" });
    },
    onError: (error: Error) => toast({ title: "The email was not saved", description: error.message, variant: "destructive" }),
  });

  const mark = useMutation({
    mutationFn: async ({ id, done }: { id: string; done: boolean }) => {
      const response = await apiRequest("PUT", `/api/accounting/tasks/${id}/done`, { done });
      return response.json();
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["/api/accounting/tasks"] });
    },
    onError: (error: Error) => toast({ title: "The task was not updated", description: error.message, variant: "destructive" }),
  });

  const loginEmail = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/accounting/tasks/us-foods-login");
      return response.json() as Promise<{ sent: boolean }>;
    },
    onSuccess: (result) => toast({ title: result.sent ? "Login email sent" : "The login email was not sent" }),
    onError: (error: Error) => toast({ title: "The login email was not sent", description: error.message, variant: "destructive" }),
  });

  const data = board.data;
  const weekly = data?.tasks.filter((task) => task.cadence === "weekly") ?? [];
  const monthly = data?.tasks.filter((task) => task.cadence === "monthly") ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold">Tasks</h2>
        <p className="mt-1 max-w-3xl text-muted-foreground">
          Each week, reconcile DSR, US Foods, vendor statements, and American Express charges. Each month, reconcile the bank accounts and American Express. A task stays open until it is marked done and the books for that task are in balance.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Accounting person</CardTitle>
          <CardDescription>Monday morning email goes to this address. The US Foods login email goes to the same person.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Input
            className="max-w-sm"
            value={email || data?.recipients[0] || ""}
            onChange={(event) => setEmail(event.target.value)}
            aria-label="Accounting email"
          />
          <Button variant="outline" onClick={() => saveEmail.mutate()} disabled={saveEmail.isPending}>Save email</Button>
        </CardContent>
      </Card>

      {board.isError && <p className="text-sm text-destructive">{(board.error as Error).message}</p>}
      {board.isLoading && <p className="text-sm text-muted-foreground">Checking this week and last month.</p>}

      <TaskGroup title={`This week of ${data ? shortDate(data.weekStart) : ""}`} tasks={weekly} onMark={(id, done) => mark.mutate({ id, done })} login={() => loginEmail.mutate()} loginPending={loginEmail.isPending} />
      <TaskGroup title={data ? data.monthLabel : "Last month"} tasks={monthly} onMark={(id, done) => mark.mutate({ id, done })} />
    </div>
  );
}

function TaskGroup({ title, tasks, onMark, login, loginPending }: {
  title: string;
  tasks: Task[];
  onMark: (id: string, done: boolean) => void;
  login?: () => void;
  loginPending?: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {tasks.map((task) => (
          <div key={task.id} className="space-y-2 border-b pb-4 last:border-b-0 last:pb-0">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-medium">{task.title}</p>
                <p className="text-sm text-muted-foreground">{task.status === "done" ? "Done." : task.balanced ? "In balance. Mark it done after you review it." : "Open."} {task.detail}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => { window.location.href = destination(task.taskKey); }}>Open</Button>
                {task.taskKey === "us-foods" && login && (
                  <Button variant="outline" onClick={login} disabled={loginPending}>{loginPending ? "Sending" : "Email me to log in"}</Button>
                )}
                <Button onClick={() => onMark(task.id, task.status !== "done")}>{task.status === "done" ? "Back to open" : "Mark done"}</Button>
              </div>
            </div>
          </div>
        ))}
        {tasks.length === 0 && <p className="text-sm text-muted-foreground">No tasks in this period.</p>}
      </CardContent>
    </Card>
  );
}

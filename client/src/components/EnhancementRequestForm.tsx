import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ENHANCEMENT_MODULES,
  currentPageRecord,
  moduleFromPath,
} from "@shared/enhancementRequestStatus";

export function EnhancementRequestForm({
  onDone,
}: {
  onDone?: (message: string) => void;
}) {
  const recorded = typeof window === "undefined"
    ? { pagePath: "/", pageTitle: "" }
    : currentPageRecord();
  const [moduleName, setModuleName] = useState<string>(moduleFromPath(recorded.pagePath));
  const [description, setDescription] = useState("");
  const [notice, setNotice] = useState("");

  const create = useMutation({
    mutationFn: async () => {
      const page = currentPageRecord();
      const res = await apiRequest("POST", "/api/enhancement-requests", {
        module: moduleName,
        description,
        pagePath: page.pagePath,
        pageTitle: page.pageTitle,
      });
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/enhancement-requests"] });
      setDescription("");
      const message = data.emailWarning
        || (data.recommendationEmailed
          ? "Request saved. A recommendation was emailed to the enhancement inbox."
          : "Request saved on the enhancement log. You will get an email when the status changes.");
      setNotice(message);
      onDone?.(message);
    },
    onError: (error: Error) => {
      setNotice(error.message.replace(/^\d+:\s*/, ""));
    },
  });

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground break-all">This request is tied to {recorded.pagePath}</p>
      <div className="space-y-1">
        <Label>Where in Nashoba Experience</Label>
        <Select value={moduleName} onValueChange={setModuleName}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ENHANCEMENT_MODULES.map((item) => (
              <SelectItem key={item} value={item}>{item}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label>What should change</Label>
        <Textarea
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          rows={4}
          placeholder="Describe the enhancement or the change you need."
        />
      </div>
      {notice ? <p className="text-sm text-amber-800">{notice}</p> : null}
      <Button type="button" disabled={create.isPending} onClick={() => create.mutate()}>
        {create.isPending ? "Sending…" : "Submit request"}
      </Button>
    </div>
  );
}

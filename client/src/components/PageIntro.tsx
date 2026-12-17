import { Card, CardContent } from "@/components/ui/card";

export function PageIntro({ title, purpose, steps }: { title: string; purpose: string; steps: string[] }) {
  return (
    <Card className="bg-muted/40">
      <CardContent className="py-4 px-5 space-y-2">
        <p className="text-sm font-semibold" data-testid="text-page-intro-title">{title}</p>
        <p className="text-sm text-muted-foreground">{purpose}</p>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          {steps.map((step) => <li key={step}>{step}</li>)}
        </ol>
      </CardContent>
    </Card>
  );
}

export function TabHelp({ children }: { children: string }) {
  return <p className="mb-4 text-sm text-muted-foreground">{children}</p>;
}

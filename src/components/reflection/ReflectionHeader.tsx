import { Button } from "@/components/ui/button";
import { CalendarBlank, Check, NavArrowLeft } from "@/components/ui/icons";
import { PageHeading } from "@/components/ui/layout";

export function ReflectionHeader({
  title,
  period,
  back,
  status,
  saved = false,
}: {
  title: string;
  period: string;
  back: () => void;
  status?: string;
  saved?: boolean;
}) {
  return (
    <div className="reflection-journal-header">
      <div className="flex items-center justify-between gap-3">
        <Button variant="outline" size="icon" aria-label="Назад" onClick={back}>
          <NavArrowLeft />
        </Button>
        {status && (
          <p role="status" className="flex items-center gap-1.5 text-sm text-muted-foreground">
            {saved && <Check className="size-4 shrink-0 text-[var(--success)]" aria-hidden />}
            {status}
          </p>
        )}
      </div>
      <div className="mt-11">
        <PageHeading title={title} />
        <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <CalendarBlank weight="regular" className="size-5 text-primary" aria-hidden />
          {period}
        </p>
      </div>
    </div>
  );
}

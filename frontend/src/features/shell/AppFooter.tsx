import { useState } from "react";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { environmentLabel } from "@/shared/lib/roles";

export function AppFooter({
  environment,
  version,
  build,
  timeZone,
  refreshedAt,
}: {
  environment: string;
  version: string;
  build: string;
  timeZone: string;
  refreshedAt: string;
}) {
  const [helpOpen, setHelpOpen] = useState(false);
  return (
    <footer
      data-testid="app-footer"
      className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border bg-card px-4 py-2 text-xs text-muted-foreground"
    >
      <span data-testid="footer-environment">
        {environmentLabel(environment)}
      </span>
      <span data-testid="footer-version">
        Версия {version} ({build})
      </span>
      <span data-testid="footer-timezone">{timeZone}</span>
      <span data-testid="footer-refreshed">Каталог обновлён {refreshedAt}</span>
      <a
        data-testid="swagger-link"
        className="underline-offset-2 hover:underline"
        href="/api/v1/docs"
        target="_blank"
        rel="noreferrer"
      >
        API
      </a>
      <Button
        data-testid="help-link"
        variant="link"
        size="sm"
        className="h-auto px-0 text-xs"
        onClick={() => setHelpOpen(true)}
      >
        Справка
      </Button>
      <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
        <DialogContent data-testid="help-dialog">
          <DialogHeader>
            <DialogTitle>Справка</DialogTitle>
          </DialogHeader>
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            <li>Выберите справочник в каталоге слева.</li>
            <li>Найдите запись поиском или фильтром и откройте её.</li>
            <li>
              Для историзируемого справочника смотрите версии и срез на дату.
            </li>
            <li>Документация API открывается ссылкой «API» в этой строке.</li>
          </ol>
        </DialogContent>
      </Dialog>
    </footer>
  );
}

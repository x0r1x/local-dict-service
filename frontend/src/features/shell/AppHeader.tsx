import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import type { Me } from "@/shared/api/types";
import {
  environmentLabel,
  isProductionEnvironment,
  roleLabel,
} from "@/shared/lib/roles";

export function AppHeader({
  me,
  theme,
  environment,
  crumb,
  onTheme,
  onLogout,
  onHome,
  catalogOpen,
  onMenu,
}: {
  me: Me;
  theme: string;
  environment: string;
  crumb: string;
  catalogOpen: boolean;
  onTheme: (theme: "ops" | "dark") => void;
  onLogout: () => void;
  onHome: () => void;
  onMenu: () => void;
}) {
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 bg-header px-4 text-header-foreground">
      <a
        data-testid="skip-to-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:text-foreground"
        href="#main"
      >
        К содержанию
      </a>
      <Button
        data-testid="catalog-menu"
        variant="secondary"
        className="bg-header-control text-header-foreground hover:bg-header-control-hover md:hidden"
        aria-expanded={catalogOpen}
        aria-controls="catalog-nav"
        onClick={onMenu}
      >
        Меню
      </Button>
      <div className="flex min-w-0 items-center gap-2 font-semibold">
        <span className="grid size-7 place-items-center rounded-md bg-white text-sm text-primary">
          С
        </span>
        <span className="truncate">Справочники</span>
      </div>
      <Badge
        data-testid="environment-badge"
        data-environment={
          isProductionEnvironment(environment) ? "prod" : "stand"
        }
        className={
          isProductionEnvironment(environment)
            ? "border border-white bg-environment-prod text-environment-prod-foreground"
            : "bg-header-control text-header-foreground"
        }
      >
        {environmentLabel(environment)}
      </Badge>
      <nav
        data-testid="breadcrumbs"
        aria-label="Хлебные крошки"
        className="hidden min-w-0 items-center gap-2 text-sm md:flex"
      >
        <button className="hover:underline" onClick={onHome}>
          Справочники
        </button>
        <span aria-hidden="true">/</span>
        <span className="truncate">{crumb}</span>
      </nav>
      <div className="ml-auto flex items-center gap-2">
        <div
          className="flex gap-1 rounded-full bg-white/15 p-1"
          role="group"
          aria-label="Вариант оформления"
        >
          <Button
            data-testid="theme-ops"
            size="sm"
            variant={theme === "ops" ? "secondary" : "ghost"}
            className={
              theme === "ops" ? "" : "bg-header-control text-header-foreground"
            }
            onClick={() => onTheme("ops")}
          >
            Операционный
          </Button>
          <Button
            data-testid="theme-dark"
            size="sm"
            variant={theme === "dark" ? "secondary" : "ghost"}
            className={
              theme === "dark" ? "" : "bg-header-control text-header-foreground"
            }
            onClick={() => onTheme("dark")}
          >
            Тёмный
          </Button>
        </div>
        <Popover>
          <PopoverTrigger asChild>
            <Button
              data-testid="user-menu"
              variant="secondary"
              className="bg-header-control text-header-foreground hover:bg-header-control-hover"
            >
              {me.username}
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            className="z-50 w-56 text-popover-foreground"
          >
            <div className="flex flex-col gap-2 p-1">
              <span data-testid="current-user">{me.username}</span>
              <Badge data-testid="current-role" variant="secondary">
                {roleLabel(me.role)}
              </Badge>
              <span className="text-xs text-muted-foreground">{me.role}</span>
              <Button
                data-testid="logout"
                variant="secondary"
                onClick={onLogout}
              >
                Выйти
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </header>
  );
}

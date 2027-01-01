import { useEffect, useRef, useState } from "react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import type { Me } from "@/shared/api/types";
import {
  environmentLabel,
  isProductionEnvironment,
  roleLabel,
} from "@/shared/lib/roles";

function isHiddenControl(node: HTMLElement) {
  return (
    node.offsetParent === null || getComputedStyle(node).display === "none"
  );
}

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
  const headerRef = useRef<HTMLElement>(null);
  const userMenuRef = useRef<HTMLButtonElement>(null);
  const lastHeaderFocus = useRef<HTMLElement | null>(null);
  const [wideHeader, setWideHeader] = useState(
    () => window.matchMedia("(min-width: 768px)").matches,
  );

  useEffect(() => {
    const media = window.matchMedia("(min-width: 768px)");
    const onChange = () => setWideHeader(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    function onResize() {
      const focused = lastHeaderFocus.current;
      if (!focused || !headerRef.current?.contains(focused)) return;
      if (isHiddenControl(focused)) {
        userMenuRef.current?.focus();
      }
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const prod = isProductionEnvironment(environment);
  const badgeClass = prod
    ? "border border-white bg-environment-prod text-environment-prod-foreground"
    : "bg-header-control text-header-foreground";
  const menuBadgeClass = prod
    ? "bg-environment-prod text-environment-prod-foreground"
    : undefined;

  function themeButtons(inMenu: boolean) {
    return (
      <div
        className={
          inMenu
            ? "flex flex-wrap gap-1 rounded-full bg-muted p-1"
            : "flex gap-1 rounded-full bg-white/15 p-1"
        }
        role="group"
        aria-label="Вариант оформления"
      >
        <Button
          data-testid="theme-ops"
          size="sm"
          variant={theme === "ops" ? "secondary" : "ghost"}
          className={
            theme === "ops" || inMenu
              ? ""
              : "bg-header-control text-header-foreground"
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
            theme === "dark" || inMenu
              ? ""
              : "bg-header-control text-header-foreground"
          }
          onClick={() => onTheme("dark")}
        >
          Тёмный
        </Button>
      </div>
    );
  }

  return (
    <header
      ref={headerRef}
      className="sticky top-0 z-30 flex h-14 items-center gap-3 bg-header px-4 text-header-foreground"
      onFocusCapture={(event) => {
        lastHeaderFocus.current = event.target as HTMLElement;
      }}
    >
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
        className="shrink-0 bg-header-control text-header-foreground hover:bg-header-control-hover md:hidden"
        aria-expanded={catalogOpen}
        aria-controls="catalog-nav"
        onClick={onMenu}
      >
        Меню
      </Button>
      <div className="flex min-w-0 items-center gap-2 font-semibold">
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-white text-sm text-primary">
          С
        </span>
        <span className="min-w-0 truncate">Справочники</span>
      </div>
      <Badge
        data-testid="environment-badge"
        data-environment={prod ? "prod" : "stand"}
        className={`hidden md:inline-flex ${badgeClass}`}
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
        <div className="hidden md:flex">{themeButtons(false)}</div>
        <Popover>
          <PopoverTrigger asChild>
            <Button
              ref={userMenuRef}
              data-testid="user-menu"
              variant="secondary"
              aria-label={me.username}
              className="size-11 shrink-0 bg-header-control text-header-foreground hover:bg-header-control-hover md:h-8 md:w-auto md:px-2.5"
            >
              {wideHeader ? (
                me.username
              ) : (
                <span aria-hidden="true">
                  {me.username.slice(0, 1).toUpperCase()}
                </span>
              )}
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
              <div className="flex flex-col gap-2 md:hidden">
                <Badge
                  data-testid="environment-badge"
                  data-environment={prod ? "prod" : "stand"}
                  variant={prod ? "default" : "secondary"}
                  className={menuBadgeClass}
                >
                  {environmentLabel(environment)}
                </Badge>
                {themeButtons(true)}
              </div>
              <Button
                data-testid="logout"
                variant="secondary"
                onPointerDown={() => {
                  document.documentElement.dataset.logoutPending = "1";
                  sessionStorage.setItem("logoutPending", "1");
                }}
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

import { useId, useState, type ReactNode } from "react";

export function DisabledHint({
  disabled,
  action,
  reason = "Недоступно: открыт старый снимок, только чтение",
  children,
}: {
  disabled: boolean;
  action: string;
  reason?: string;
  children: ReactNode;
}) {
  const reasonId = useId();
  const [open, setOpen] = useState(false);
  if (!disabled) return children;
  return (
    <span
      role="group"
      tabIndex={0}
      aria-label={action}
      aria-describedby={reasonId}
      className="relative inline-flex rounded-md focus-visible:ring-2 focus-visible:ring-ring"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          setOpen(false);
        }
      }}
    >
      {children}
      <span id={reasonId} className="sr-only">
        {reason}
      </span>
      {open ? (
        <span
          role="tooltip"
          className="absolute z-20 mt-1 rounded-md bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md"
        >
          {reason}
        </span>
      ) : null}
    </span>
  );
}

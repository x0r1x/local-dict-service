import { useEffect, useId, useRef, useState, type ReactNode } from "react";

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
  const groupRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  // Обработчик Escape читает openRef; запись во время рендера сохраняет текущее поведение подсказки.
  // eslint-disable-next-line react-hooks/refs -- keep latest open flag for Escape capture
  openRef.current = open;

  useEffect(() => {
    if (!disabled) return;
    // Radix закрывает слой по Escape в фазе capture, поэтому подсказка
    // перехватывает клавишу раньше: иначе меню строки закрывается и фокус уходит.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      if (document.activeElement !== groupRef.current) return;
      if (!openRef.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown, { capture: true });
    return () =>
      document.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [disabled]);

  if (!disabled) return children;
  return (
    <span
      ref={groupRef}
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

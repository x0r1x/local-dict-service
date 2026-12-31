import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
} from "@/shared/ui/command";
import { Input } from "@/shared/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/shared/ui/popover";

function schemaFilter(value: string, search: string) {
  return value.toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0;
}

function highlightMatch(name: string, search: string) {
  const query = search.trim();
  if (!query) {
    return name;
  }
  const index = name.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) {
    return name;
  }
  return (
    <>
      {name.slice(0, index)}
      <mark>{name.slice(index, index + query.length)}</mark>
      {name.slice(index + query.length)}
    </>
  );
}

export function FieldCombobox({
  testId,
  items,
  value,
  onValueChange,
  onInvalidChange,
  disabled,
  required,
  placeholder = "Найти схему",
}: {
  testId: string;
  items: string[];
  value: string;
  onValueChange: (value: string) => void;
  onInvalidChange?: (invalid: boolean) => void;
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [listId, setListId] = useState<string>();
  const [activeId, setActiveId] = useState<string>();
  const [query, setQuery] = useState(value);
  const [typed, setTyped] = useState(false);
  const [active, setActive] = useState(value);
  const [committed, setCommitted] = useState(value);
  const reopenRef = useRef(false);

  const filtered = useMemo(
    () => items.filter((item) => schemaFilter(item, typed ? query : "") === 1),
    [items, query, typed],
  );

  useEffect(() => {
    if (value) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- keep committed schema in sync with value
      setCommitted(value);
    }
  }, [value]);

  useEffect(() => {
    if (!open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restore query when the list closes
      setQuery(committed);
      setTyped(false);
      setActive(committed);
    }
  }, [open, committed]);

  useEffect(() => {
    if (!filtered.includes(active)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- keep highlight inside the filtered list
      setActive(filtered[0] || "");
    }
  }, [filtered, active]);

  useEffect(() => {
    if (!open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear aria ids when the list closes
      setListId(undefined);
      setActiveId(undefined);
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      const list = document.querySelector('[data-slot="command-list"]');
      setListId(list?.id || undefined);
      const selected = document.querySelector(
        '[data-slot="command-item"][data-selected="true"]',
      );
      setActiveId(selected?.id || undefined);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, filtered.length, active]);

  function choose(next: string) {
    setCommitted(next);
    onValueChange(next);
    onInvalidChange?.(false);
    setQuery(next);
    setTyped(false);
    setOpen(false);
  }

  function restore(clearInvalid = false) {
    setQuery(committed);
    setTyped(false);
    setOpen(false);
    onValueChange(committed);
    if (clearInvalid) {
      onInvalidChange?.(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (disabled) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      const index = Math.max(filtered.indexOf(active), -1);
      setActive(filtered[Math.min(index + 1, filtered.length - 1)] || "");
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      const index = filtered.indexOf(active);
      const next = index <= 0 ? 0 : index - 1;
      setActive(filtered[next] || "");
      return;
    }
    if (event.key === "Home") {
      if (!open) {
        return;
      }
      event.preventDefault();
      setActive(filtered[0] || "");
      return;
    }
    if (event.key === "End") {
      if (!open) {
        return;
      }
      event.preventDefault();
      setActive(filtered[filtered.length - 1] || "");
      return;
    }
    if (event.key === "Enter" && open) {
      event.preventDefault();
      if (active && filtered.includes(active)) {
        choose(active);
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      restore(true);
    }
  }

  const display = open && typed ? query : committed || value;

  return (
    <Popover
      open={open && !disabled}
      onOpenChange={(next) => {
        if (disabled) {
          return;
        }
        if (!next) {
          if (reopenRef.current) {
            reopenRef.current = false;
            setOpen(true);
            return;
          }
          restore();
          return;
        }
        setOpen(true);
      }}
    >
      <Command
        shouldFilter={false}
        value={active}
        onValueChange={setActive}
        className="overflow-visible bg-transparent p-0"
      >
        <PopoverAnchor asChild>
          <Input
            data-testid={testId}
            role="combobox"
            aria-expanded={open}
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={open ? activeId : undefined}
            aria-required={required ? "true" : undefined}
            autoComplete="off"
            disabled={disabled}
            placeholder={placeholder}
            value={display}
            onClick={() => {
              if (!disabled) {
                reopenRef.current = true;
                setOpen(true);
                setActive(committed || value);
              }
            }}
            onChange={(event) => {
              const next = event.target.value;
              setTyped(true);
              setQuery(next);
              setOpen(true);
              if (items.includes(next)) {
                onValueChange(next);
                onInvalidChange?.(false);
              } else {
                onValueChange("");
                onInvalidChange?.(true);
              }
            }}
            onBlur={() => {
              window.setTimeout(() => restore(), 0);
            }}
            onKeyDown={onKeyDown}
          />
        </PopoverAnchor>
        <PopoverContent
          align="start"
          className="w-[var(--radix-popover-trigger-width)] min-w-56 p-0"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onMouseDown={(event) => event.preventDefault()}
        >
          <CommandList className="max-h-60 overflow-auto">
            {filtered.length === 0 ? (
              <CommandGroup>
                <CommandItem
                  disabled
                  value="__no-match__"
                  aria-label="Ничего не найдено"
                >
                  Ничего не найдено
                </CommandItem>
              </CommandGroup>
            ) : (
              <CommandGroup>
                {filtered.map((item) => (
                  <CommandItem
                    key={item}
                    value={item}
                    aria-label={item}
                    onSelect={() => choose(item)}
                  >
                    {highlightMatch(item, typed ? query : "")}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </PopoverContent>
      </Command>
    </Popover>
  );
}

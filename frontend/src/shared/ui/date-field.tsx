import { useEffect, useState } from "react";
import { format, parse } from "date-fns";
import { ru } from "date-fns/locale";
import { CalendarIcon } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Calendar } from "@/shared/ui/calendar";
import { Input } from "@/shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";

function toIso(text: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const parsed = parse(text, "yyyy-MM-dd", new Date());
    if (Number.isNaN(parsed.getTime()) || format(parsed, "yyyy-MM-dd") !== text)
      return null;
    return text;
  }
  const parsed = parse(text, "dd.MM.yyyy", new Date());
  if (Number.isNaN(parsed.getTime()) || format(parsed, "dd.MM.yyyy") !== text)
    return null;
  return format(parsed, "yyyy-MM-dd");
}

function toDisplay(iso: string): string {
  if (!iso) return "";
  const parsed = parse(iso, "yyyy-MM-dd", new Date());
  if (Number.isNaN(parsed.getTime())) return iso;
  return format(parsed, "dd.MM.yyyy");
}

export function DateField({
  testId,
  value,
  onChange,
  disabled,
  invalid: invalidProp,
  describedBy,
  onInvalidChange,
  showLocalError = true,
}: {
  testId: string;
  value: string;
  onChange: (iso: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  onInvalidChange?: (invalid: boolean) => void;
  showLocalError?: boolean;
}) {
  const [text, setText] = useState(toDisplay(value));
  const [invalid, setInvalid] = useState(false);
  const [open, setOpen] = useState(false);
  const selected = value ? parse(value, "yyyy-MM-dd", new Date()) : undefined;
  const selectedOk = selected && !Number.isNaN(selected.getTime());

  useEffect(() => {
    // Внешнее value синхронизирует отображаемый текст и сбрасывает локальную ошибку.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sync display text from value
    setText(toDisplay(value));
    setInvalid(false);
    onInvalidChange?.(false);
    // onInvalidChange приходит из родителя без стабильной ссылки; эффект должен следовать только value.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sync only when value changes
  }, [value]);

  return (
    <div className="flex items-center gap-1">
      <Input
        id={testId}
        data-testid={testId}
        disabled={disabled}
        placeholder="ДД.ММ.ГГГГ"
        aria-invalid={invalid || invalidProp || undefined}
        aria-describedby={describedBy}
        value={text}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          if (!next) {
            setInvalid(false);
            onInvalidChange?.(false);
            onChange("");
            return;
          }
          const iso = toIso(next);
          if (iso) {
            setInvalid(false);
            onInvalidChange?.(false);
            onChange(iso);
            return;
          }
          setInvalid(true);
          onInvalidChange?.(true);
        }}
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="icon"
            disabled={disabled}
            data-testid={`${testId}-calendar`}
            aria-label="Открыть календарь"
          >
            <CalendarIcon />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            key={value || "empty"}
            mode="single"
            locale={ru}
            defaultMonth={selectedOk ? selected : undefined}
            selected={selectedOk ? selected : undefined}
            onSelect={(date) => {
              setInvalid(false);
              onInvalidChange?.(false);
              onChange(date ? format(date, "yyyy-MM-dd") : "");
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
      {invalid && showLocalError && (
        <span className="text-destructive" data-testid={`${testId}-error`}>
          Некорректная дата
        </span>
      )}
    </div>
  );
}

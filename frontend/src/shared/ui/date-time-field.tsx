import { useEffect, useState } from "react";
import { format, parse } from "date-fns";
import { ru } from "date-fns/locale";
import { CalendarIcon } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Calendar } from "@/shared/ui/calendar";
import { Input } from "@/shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";

function splitMoment(text: string) {
  const match = /^(\d{2}\.\d{2}\.\d{4})(?:[ T](\d{2}:\d{2}))?/.exec(
    text.trim(),
  );
  return {
    date: match?.[1] || "",
    time: match?.[2] || "00:00",
  };
}

export function DateTimeField({
  testId,
  value,
  onChange,
  disabled,
  timeZone,
  invalid,
  describedBy,
}: {
  testId: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  timeZone: string;
  invalid?: boolean;
  describedBy?: string;
}) {
  const [open, setOpen] = useState(false);
  const parts = splitMoment(value);
  const selected = parts.date
    ? parse(parts.date, "dd.MM.yyyy", new Date())
    : undefined;
  const selectedOk = selected && !Number.isNaN(selected.getTime());

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- close calendar when the field is disabled
    if (disabled) setOpen(false);
  }, [disabled]);

  return (
    <div className="flex items-center gap-1">
      <Input
        id={testId}
        data-testid={testId}
        disabled={disabled}
        placeholder={`ДД.ММ.ГГГГ ЧЧ:ММ (${timeZone})`}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        value={value}
        onChange={(event) => onChange(event.target.value)}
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
            key={parts.date || "empty"}
            mode="single"
            locale={ru}
            defaultMonth={selectedOk ? selected : undefined}
            selected={selectedOk ? selected : undefined}
            onSelect={(date) => {
              if (!date) return;
              onChange(`${format(date, "dd.MM.yyyy")} ${parts.time}`);
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}

import { Input } from "@/shared/ui/input";

export function DateTimeField({
  testId,
  value,
  onChange,
  disabled,
  timeZone,
}: {
  testId: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  timeZone: string;
}) {
  return (
    <Input
      data-testid={testId}
      disabled={disabled}
      placeholder={`ДД.ММ.ГГГГ ЧЧ:ММ (${timeZone})`}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

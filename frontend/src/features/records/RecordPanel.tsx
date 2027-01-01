import { useEffect, useLayoutEffect, useRef } from "react";
import {
  Controller,
  type Control,
  type FieldErrors,
  useWatch,
} from "react-hook-form";
import type { RecordFormValues } from "@/entities/record/model/recordFormSchema";
import type { Dictionary, FieldSchema } from "@/shared/api/types";
import { Button } from "@/shared/ui/button";
import { DateField } from "@/shared/ui/date-field";
import { DateTimeField } from "@/shared/ui/date-time-field";
import { Input } from "@/shared/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/shared/ui/sheet";
import { fieldCaption } from "@/features/records/recordErrors";

function fieldErrorMessage(
  errors: FieldErrors<RecordFormValues>,
  name: string,
) {
  const entry = errors.values?.[name];
  return typeof entry?.message === "string" ? entry.message : "";
}

export function RecordPanel({
  open,
  mode,
  dictionary,
  fields,
  control,
  errors,
  timeZone,
  writable,
  snapshotOpen,
  saving,
  onDateInvalid,
  onSave,
  onCloseRequest,
  onCloseAutoFocus,
}: {
  open: boolean;
  mode: "create" | "edit";
  dictionary: Dictionary;
  fields: FieldSchema[];
  control: Control<RecordFormValues>;
  errors: FieldErrors<RecordFormValues>;
  timeZone: string;
  writable: boolean;
  snapshotOpen: boolean;
  saving: boolean;
  onDateInvalid: (name: string, invalid: boolean) => void;
  onSave: () => void;
  onCloseRequest: () => void;
  onCloseAutoFocus: () => void;
}) {
  const summaryRef = useRef<HTMLDivElement>(null);
  const lockKey = mode === "edit";
  const wasOpen = useRef(false);
  const values = useWatch({ control, name: "values" }) ?? {};
  const fieldErrors: Record<string, string> = {};
  for (const field of fields) {
    const message = fieldErrorMessage(errors, field.name);
    if (message) fieldErrors[field.name] = message;
  }
  if (typeof errors.effectiveAt?.message === "string") {
    fieldErrors["effective-at"] = errors.effectiveAt.message;
  }
  const summaryErrors = [
    ...new Set(
      [
        ...Object.values(fieldErrors),
        typeof errors.root?.serverError?.message === "string"
          ? errors.root.serverError.message
          : "",
      ].filter(Boolean),
    ),
  ];
  const summarySignature = summaryErrors.join("\0");

  useLayoutEffect(() => {
    if (!open || summaryErrors.length === 0) return;
    summaryRef.current?.focus();
    // summarySignature стабилизирует список сообщений между рендерами.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- focus when summary text changes
  }, [open, summarySignature]);

  useEffect(() => {
    if (!open) {
      wasOpen.current = false;
      return;
    }
    if (wasOpen.current) return;
    wasOpen.current = true;
    if (summaryErrors.length > 0) return;
    const first = fields.find((field) => !(lockKey && field.primary_key));
    if (!first) return;
    const timer = window.setTimeout(() => {
      if (summaryRef.current) return;
      document.getElementById(`field-${first.name}`)?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
    // Фокус ставится при открытии панели; fields и summaryErrors читаются в этот момент.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- focus only when the panel opens
  }, [open, mode, lockKey]);

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onCloseRequest();
      }}
    >
      <SheetContent
        className="flex w-full flex-col gap-0 overflow-hidden p-0 data-[side=right]:w-full sm:max-w-xl"
        data-testid="record-panel"
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onCloseAutoFocus();
        }}
      >
        <SheetHeader className="flex-row items-center justify-between border-b border-border">
          <div>
            <SheetTitle>
              {mode === "create" ? "Новая запись" : "Запись"}
            </SheetTitle>
            <SheetDescription>
              {writable
                ? "Звёздочка отмечает обязательное поле."
                : snapshotOpen
                  ? "Открыт старый снимок, запись доступна только для просмотра."
                  : "Просмотр записи. Изменение недоступно."}
            </SheetDescription>
          </div>
          <Button
            variant="ghost"
            data-testid="record-panel-close"
            disabled={saving}
            onClick={onCloseRequest}
          >
            Закрыть
          </Button>
        </SheetHeader>
        <form
          className="flex min-h-0 flex-1 flex-col"
          data-testid="record-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            onSave();
          }}
        >
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            {summaryErrors.length > 0 && (
              <div
                ref={summaryRef}
                tabIndex={-1}
                role="alert"
                data-testid="record-error-summary"
                className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm outline-none"
              >
                <p className="font-medium">Не удалось сохранить запись</p>
                <ul className="mt-2 list-disc pl-5">
                  {summaryErrors.map((message) => {
                    const field = Object.entries(fieldErrors).find(
                      ([, text]) => text === message,
                    )?.[0];
                    return (
                      <li key={message}>
                        {field ? (
                          <a
                            href={`#field-${field}`}
                            className="underline underline-offset-2"
                            onClick={(event) => {
                              event.preventDefault();
                              document
                                .getElementById(`field-${field}`)
                                ?.focus();
                            }}
                          >
                            {message}
                          </a>
                        ) : (
                          message
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {fields.map((field) => {
              const locked = lockKey && field.primary_key;
              const required = field.required || field.primary_key;
              const error = fieldErrors[field.name];
              const describedBy = [
                locked ? `field-${field.name}-hint` : "",
                error ? `field-${field.name}-error` : "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <div key={field.name} className="flex flex-col gap-1">
                  <label
                    htmlFor={`field-${field.name}`}
                    className="text-sm font-medium"
                  >
                    {fieldCaption(field)}
                    {required ? " *" : ""}
                  </label>
                  {field.type === "date" ? (
                    <Controller
                      control={control}
                      name={`values.${field.name}`}
                      render={({ field: rhf }) => (
                        <DateField
                          testId={`field-${field.name}`}
                          disabled={!writable || locked}
                          invalid={Boolean(error)}
                          describedBy={describedBy || undefined}
                          value={rhf.value || values[field.name] || ""}
                          onChange={rhf.onChange}
                          onInvalidChange={(invalid) =>
                            onDateInvalid(field.name, invalid)
                          }
                          showLocalError={!error}
                        />
                      )}
                    />
                  ) : (
                    <Controller
                      control={control}
                      name={`values.${field.name}`}
                      render={({ field: rhf }) => (
                        <Input
                          id={`field-${field.name}`}
                          data-testid={`field-${field.name}`}
                          maxLength={field.type === "string" ? 1000 : undefined}
                          disabled={!writable || locked}
                          required={required}
                          aria-required={required || undefined}
                          aria-invalid={Boolean(error) || undefined}
                          aria-describedby={describedBy || undefined}
                          value={rhf.value || ""}
                          onChange={rhf.onChange}
                          onBlur={rhf.onBlur}
                          name={rhf.name}
                          ref={rhf.ref}
                        />
                      )}
                    />
                  )}
                  {locked && (
                    <p
                      id={`field-${field.name}-hint`}
                      data-testid={`field-${field.name}-locked`}
                      className="text-xs text-muted-foreground"
                    >
                      Первичный ключ после создания не меняется.
                    </p>
                  )}
                  {error && (
                    <p
                      id={`field-${field.name}-error`}
                      data-testid={`field-${field.name}-error`}
                      className="text-sm text-destructive"
                    >
                      {error}
                    </p>
                  )}
                </div>
              );
            })}
            {dictionary.historized && (
              <div className="flex flex-col gap-1">
                <label htmlFor="effective-at" className="text-sm font-medium">
                  Дата действия ({timeZone})
                </label>
                <Controller
                  control={control}
                  name="effectiveAt"
                  render={({ field: rhf }) => (
                    <DateTimeField
                      testId="effective-at"
                      timeZone={timeZone}
                      disabled={!writable}
                      invalid={Boolean(fieldErrors["effective-at"])}
                      describedBy={
                        fieldErrors["effective-at"]
                          ? "effective-at-error"
                          : "effective-at-hint"
                      }
                      value={rhf.value || ""}
                      onChange={rhf.onChange}
                    />
                  )}
                />
                <p
                  id="effective-at-hint"
                  className="text-xs text-muted-foreground"
                >
                  Формат ДД.ММ.ГГГГ ЧЧ:ММ, часовой пояс {timeZone}. Календарь
                  помогает выбрать день, время можно ввести вручную.
                </p>
                {fieldErrors["effective-at"] && (
                  <p
                    id="effective-at-error"
                    data-testid="effective-at-error"
                    className="text-sm text-destructive"
                  >
                    {fieldErrors["effective-at"]}
                  </p>
                )}
              </div>
            )}
          </div>
          <SheetFooter className="flex-row justify-end border-t border-border">
            <Button
              type="button"
              variant="secondary"
              data-testid="record-cancel"
              disabled={saving}
              onClick={onCloseRequest}
            >
              Отмена
            </Button>
            {writable ? (
              <Button
                type="submit"
                className="min-w-28"
                data-testid={
                  mode === "create" ? "record-insert" : "record-save"
                }
                disabled={saving}
              >
                Сохранить
              </Button>
            ) : null}
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

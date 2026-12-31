import { describe, expect, it } from "vitest";
import { formatBusinessMoment } from "@/shared/lib/datetime";

describe("formatBusinessMoment", () => {
  it("переводит UTC-момент в Europe/Moscow как ДД.ММ.ГГГГ ЧЧ:ММ", () => {
    expect(formatBusinessMoment("2026-12-31T11:05:00Z", "Europe/Moscow")).toBe(
      "31.12.2026 14:05",
    );
  });

  it("читает смещение +00:00 так же, как суффикс Z", () => {
    expect(
      formatBusinessMoment("2026-12-31T11:05:00+00:00", "Europe/Moscow"),
    ).toBe("31.12.2026 14:05");
  });

  it("читает момент со смещением +03:00", () => {
    expect(
      formatBusinessMoment("2026-12-31T14:05:00+03:00", "Europe/Moscow"),
    ).toBe("31.12.2026 14:05");
  });

  it("считает наивную метку без пояса моментом UTC", () => {
    expect(formatBusinessMoment("2026-12-31T11:05:00", "Europe/Moscow")).toBe(
      "31.12.2026 14:05",
    );
  });

  it("отрезает секунды и миллисекунды", () => {
    expect(formatBusinessMoment("2026-12-31T11:05:59Z", "Europe/Moscow")).toBe(
      "31.12.2026 14:05",
    );
    expect(
      formatBusinessMoment("2026-12-31T11:05:00.123Z", "Europe/Moscow"),
    ).toBe("31.12.2026 14:05");
  });

  it("переносит полночь на следующую календарную дату пояса", () => {
    expect(formatBusinessMoment("2026-12-31T21:00:00Z", "Europe/Moscow")).toBe(
      "01.01.2027 00:00",
    );
  });

  it("учитывает зимнее и летнее смещение Europe/Berlin", () => {
    expect(formatBusinessMoment("2026-01-15T11:05:00Z", "Europe/Berlin")).toBe(
      "15.01.2026 12:05",
    );
    expect(formatBusinessMoment("2026-07-15T11:05:00Z", "Europe/Berlin")).toBe(
      "15.07.2026 13:05",
    );
  });

  it("возвращает пустую строку для null и пустого значения", () => {
    expect(formatBusinessMoment(null, "Europe/Moscow")).toBe("");
    expect(formatBusinessMoment("", "Europe/Moscow")).toBe("");
  });

  it("возвращает исходный текст, если момент разобрать нельзя", () => {
    expect(formatBusinessMoment("not-a-date", "Europe/Moscow")).toBe(
      "not-a-date",
    );
  });

  it("не добавляет подпись пояса: её ставит экран 017", () => {
    expect(formatBusinessMoment("2026-12-31T11:05:00Z", "Europe/Moscow")).toBe(
      "31.12.2026 14:05",
    );
    expect(
      formatBusinessMoment("2026-12-31T11:05:00Z", "Europe/Moscow"),
    ).not.toContain("Europe/Moscow");
  });
});

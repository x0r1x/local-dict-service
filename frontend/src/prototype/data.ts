export type Role = "admin" | "user" | "viewer";

export type Field = {
  name: string;
  label: string;
  type: "string" | "int" | "double";
  required?: boolean;
  primary?: boolean;
};

export type Dictionary = {
  name: string;
  title: string;
  description: string;
  historized: boolean;
  favorite?: boolean;
  fields: Field[];
  rows: Record<string, string>[];
};

export const dictionaries: Dictionary[] = [
  {
    name: "countries",
    title: "Страны",
    description: "Справочник стран по ISO 3166-1",
    historized: false,
    favorite: true,
    fields: [
      { name: "code", label: "Код", type: "string", required: true, primary: true },
      { name: "name", label: "Название", type: "string", required: true },
      { name: "iso3", label: "ISO3", type: "string", required: true },
    ],
    rows: [
      { code: "AM", name: "Армения", iso3: "ARM" },
      { code: "BY", name: "Беларусь", iso3: "BLR" },
      { code: "KG", name: "Кыргызстан", iso3: "KGZ" },
      { code: "KZ", name: "Казахстан", iso3: "KAZ" },
      { code: "RU", name: "Россия", iso3: "RUS" },
    ],
  },
  {
    name: "currencies",
    title: "Валюты",
    description: "Справочник валют по ISO 4217",
    historized: false,
    fields: [
      { name: "code", label: "Код", type: "string", required: true, primary: true },
      { name: "name", label: "Название", type: "string", required: true },
      { name: "minor_units", label: "Минорные единицы", type: "int", required: true },
    ],
    rows: [
      { code: "CNY", name: "Китайский юань", minor_units: "2" },
      { code: "EUR", name: "Евро", minor_units: "2" },
      { code: "KZT", name: "Казахстанский тенге", minor_units: "2" },
      { code: "RUB", name: "Российский рубль", minor_units: "2" },
      { code: "USD", name: "Доллар США", minor_units: "2" },
    ],
  },
  {
    name: "products",
    title: "Товары",
    description: "Историзируемый справочник ставок",
    historized: true,
    favorite: true,
    fields: [
      { name: "sku", label: "Артикул", type: "string", required: true, primary: true },
      { name: "title", label: "Название", type: "string", required: true },
      { name: "price", label: "Цена", type: "double", required: true },
    ],
    rows: [
      { sku: "A-1", title: "Ставка 4", price: "13", valid_from: "10.06.2024 19:45", valid_to: "01.01.10000 02:59" },
      { sku: "C-3", title: "Базовый", price: "7.5", valid_from: "01.06.2024 12:00", valid_to: "01.01.10000 02:59" },
    ],
  },
];

export const versions = [
  { title: "Ставка 1", price: "10", from: "10.06.2024 11:00", to: "10.06.2024 14:00", current: false },
  { title: "Ставка 2", price: "11", from: "10.06.2024 14:00", to: "10.06.2024 16:30", current: false },
  { title: "Ставка 3", price: "12.5", from: "10.06.2024 16:30", to: "10.06.2024 19:45", current: false },
  { title: "Ставка 4", price: "13", from: "10.06.2024 19:45", to: "открыта", current: true },
];

export const snapshots = [
  { id: "4829103", when: "29.12.2026 21:57", who: "seed", what: "Создание таблицы", current: false },
  { id: "5192044", when: "29.12.2026 21:57", who: "seed", what: "Загрузка начальных записей", current: false },
  { id: "6401188", when: "30.12.2026 12:10", who: "editor", what: "Изменение ставки A-1", current: true },
];

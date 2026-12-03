import Papa from "papaparse";
import type { ParsedCsv } from "./mapper";

// Advantage+ catalog ads, as Meta keeps them (read from live campaigns, 03.12.2026):
// the campaign carries the catalog (promoted_object.product_catalog_id), the ad set
// carries only the pixel and the event, and every ad's creative carries its own
// product set (creative.product_set_id) — one set per language/GEO. In an Ads
// Manager export that is the campaign column "Product Catalog ID" and, on every ad
// row, "Product Set ID" written as "p:<id>". Product set and catalog IDs are global
// Meta objects (unlike image hashes, which belong to one ad account), so moving a
// campaign to another catalog means swapping every row's set for the matching set
// of the new catalog. This module plans and applies that swap; it never calls Meta.

export type AnalyzeFn = (value: string) => {
  languageCode: string | null;
  languageLabel: string | null;
  variant?: number | null;
  ambiguousLanguages: string[];
};
export type LanguageInfo = { code: string; label: string };
export type CatalogColumns = { catalog: string; productSet: string };
export type LanguageSource = "ad" | "adSet" | "campaign" | null;

export type CatalogRow = {
  rowIndex: number;
  sheetRow: number;
  adName: string;
  oldSetId: string;
  languageCode: string | null;
  languageLabel: string | null;
  languageSource: LanguageSource;
  ambiguous: string[];
  variant: number | null;
};

export type ProductSetSource = "catalog" | "ads" | "manual";
export type ProductSetOption = {
  id: string;
  name: string;
  catalogId?: string;
  productCount?: number;
  productNames?: string[];
  languageCode: string | null;
  languageLabel: string | null;
  languageFrom: "name" | "geo" | "products" | "ads" | null;
  variant: number | null;
  source: ProductSetSource;
};

export type CatalogSlot = {
  key: string;
  oldSetId: string;
  languageCode: string | null;
  languageLabel: string | null;
  rows: number[];
  adNames: string[];
  variant: number | null;
};

export type SlotStatus = "auto" | "manual" | "kept" | "shared" | "ambiguous" | "missing" | "no-language";
export type SlotPlan = CatalogSlot & {
  set: ProductSetOption | null;
  candidates: ProductSetOption[];
  status: SlotStatus;
};
export type CatalogPlan = {
  slots: SlotPlan[];
  setByRow: Record<number, string>;
  blocking: SlotPlan[];
  rowsWithoutAd: number;
};

export const CATALOG_STATUS_LABELS: Record<SlotStatus, string> = {
  auto: "Подобран по языку",
  manual: "Выбран вручную",
  kept: "Оставлен из файла",
  shared: "Общий набор",
  ambiguous: "Выберите набор",
  missing: "Набор не найден",
  "no-language": "Язык не найден",
};

const normalize = (value: string) => value.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase().replace(/[^a-z0-9]+/g, "");

export function detectCatalogColumns(headers: string[]): CatalogColumns {
  const find = (...names: string[]) => headers.find((header) => names.includes(normalize(header))) ?? "";
  return { catalog: find("productcatalogid", "catalogid"), productSet: find("productsetid", "setid") };
}

// "p:3561521827359240", "3561521827359240", a link with ?product_set_id= or …/sets/<id>.
export function parseObjectId(value: string): string {
  const input = String(value ?? "").trim();
  if (!input) return "";
  const fromQuery = input.match(/[?&#](?:product_set_id|set_id|catalog_id|id)=(\d{5,25})/i);
  if (fromQuery) return fromQuery[1];
  // A set link also names its catalog (…/catalogs/<catalog>/sets/<set>): the set wins.
  const fromPath = input.match(/\/(?:sets?|product_sets?)\/(\d{5,25})(?:[/?#]|$)/i) ?? input.match(/\/catalogs?\/(\d{5,25})(?:[/?#]|$)/i);
  if (fromPath) return fromPath[1];
  const bare = input.match(/^(?:[a-z]{1,3}:)?\s*(\d{5,25})$/i);
  return bare ? bare[1] : "";
}

function cellOf(csv: ParsedCsv, header: string) {
  const index = header ? csv.headers.indexOf(header) : -1;
  return (row: string[]) => (index >= 0 ? String(row[index] ?? "").trim() : "");
}

export function countCatalogRows(csv: ParsedCsv, columns: CatalogColumns): number {
  const set = cellOf(csv, columns.productSet);
  return csv.rows.filter((row) => parseObjectId(set(row))).length;
}

export function catalogIdsInFile(csv: ParsedCsv, columns: CatalogColumns): string[] {
  const catalog = cellOf(csv, columns.catalog);
  return [...new Set(csv.rows.map((row) => parseObjectId(catalog(row))).filter(Boolean))];
}

// The language of every ad: Ad Name first, then the ad set's and the campaign's
// names, the same order the creatives use.
export function readCatalogRows(csv: ParsedCsv, columns: CatalogColumns, sourceColumn: string, analyze: AnalyzeFn): { rows: CatalogRow[]; rowsWithoutAd: number } {
  const ad = cellOf(csv, sourceColumn || "Ad Name");
  const adSet = cellOf(csv, "Ad Set Name");
  const campaign = cellOf(csv, "Campaign Name");
  const set = cellOf(csv, columns.productSet);
  const rows: CatalogRow[] = [];
  let rowsWithoutAd = 0;
  csv.rows.forEach((row, rowIndex) => {
    const adName = ad(row);
    if (!adName) { rowsWithoutAd += 1; return; }
    let found: ReturnType<AnalyzeFn> | null = null;
    let languageSource: LanguageSource = null;
    let ambiguous: string[] = [];
    for (const [source, value] of [["ad", adName], ["adSet", adSet(row)], ["campaign", campaign(row)]] as const) {
      if (!value) continue;
      const analysis = analyze(value);
      if (analysis.languageCode) { found = analysis; languageSource = source; break; }
      if (!ambiguous.length && analysis.ambiguousLanguages.length) ambiguous = analysis.ambiguousLanguages;
    }
    rows.push({
      rowIndex, sheetRow: rowIndex + 2, adName, oldSetId: parseObjectId(set(row)),
      languageCode: found?.languageCode ?? null, languageLabel: found?.languageLabel ?? null,
      languageSource, ambiguous: found ? [] : ambiguous, variant: analyze(adName).variant ?? null,
    });
  });
  return { rows, rowsWithoutAd };
}

// Country codes buyers put in set names ("Pinko_Farm_KZ2 and 2 more") when the
// language itself is not written. Only countries with one obvious language.
export const GEO_LANGUAGE: Record<string, string> = {
  AZ: "AZ", KZ: "KK", KG: "KY", TJ: "TG", UZ: "UZ", RU: "RU", RUS: "RU", UA: "UK", UKR: "UK",
  PL: "PL", DE: "DE", AT: "DE", FR: "FR", IT: "IT", ES: "ES", MX: "ES", CL: "ES", CO: "ES", PE: "ES",
  PT: "PT", BR: "PT-BR", NL: "NL", SE: "SV", NO: "NO", DK: "DA", FI: "FI", CZ: "CS", SK: "SK", SI: "SL",
  HR: "HR", HU: "HU", RO: "RO", BG: "BG", GR: "EL", EE: "ET", LV: "LV", LT: "LT", TR: "TR", IL: "HE",
  GE: "KA", AM: "HY", JP: "JA", KR: "KO", VN: "VI", TH: "TH", GB: "EN", US: "EN", AU: "EN", NZ: "EN",
  RS: "SR", BA: "BS", MK: "MK", AL: "SQ", MD: "RO", MN: "MN", PK: "UR", BD: "BN", IR: "FA", EG: "AR", SA: "AR", AE: "AR",
};

function geoLanguage(name: string, known: Map<string, string>): { code: string; variant: number | null } | null {
  // Tokens in capitals only, with a trailing number split off: "KZ2" → KZ + 2.
  const found = new Map<string, number | null>();
  for (const token of name.split(/[^A-Za-z0-9]+/)) {
    const match = token.match(/^([A-Z]{2,3}|Rus|Ukr)(\d{0,3})$/);
    if (!match) continue;
    const code = GEO_LANGUAGE[match[1].toUpperCase()];
    if (code && known.has(code) && !found.has(code)) found.set(code, match[2] ? Number(match[2]) : null);
  }
  if (found.size !== 1) return null;
  const [[code, variant]] = [...found.entries()];
  return { code, variant };
}

export function describeProductSet(
  raw: { id: string; name?: string; catalogId?: string; productCount?: number; productNames?: string[]; source: ProductSetSource; adNames?: string[] },
  analyze: AnalyzeFn,
  languages: LanguageInfo[],
): ProductSetOption {
  const known = new Map(languages.map((language) => [language.code, language.label]));
  const name = raw.name?.trim() || "";
  const base = { id: raw.id, name: name || `Набор ${raw.id}`, catalogId: raw.catalogId, productCount: raw.productCount, productNames: raw.productNames, source: raw.source };
  const fromText = (text: string) => {
    const analysis = analyze(text);
    if (analysis.languageCode) return { code: analysis.languageCode, label: analysis.languageLabel, variant: analysis.variant ?? null, from: "name" as const };
    const geo = geoLanguage(text, known);
    return geo ? { code: geo.code, label: known.get(geo.code) ?? geo.code, variant: geo.variant, from: "geo" as const } : null;
  };
  const majority = (names: string[]) => {
    const counts = new Map<string, { hits: number; label: string | null }>();
    for (const item of names) {
      const found = fromText(item);
      if (found) counts.set(found.code, { hits: (counts.get(found.code)?.hits ?? 0) + 1, label: found.label });
    }
    const ranked = [...counts.entries()].sort((a, b) => b[1].hits - a[1].hits);
    if (!ranked.length || (ranked[1] && ranked[1][1].hits === ranked[0][1].hits)) return null;
    return { code: ranked[0][0], label: ranked[0][1].label };
  };
  const own = name ? fromText(name) : null;
  if (own) return { ...base, languageCode: own.code, languageLabel: own.label, languageFrom: own.from, variant: own.variant };
  const byAds = raw.adNames?.length ? majority(raw.adNames) : null;
  if (byAds) return { ...base, languageCode: byAds.code, languageLabel: byAds.label, languageFrom: "ads", variant: null };
  const byProducts = raw.productNames?.length ? majority(raw.productNames) : null;
  if (byProducts) return { ...base, languageCode: byProducts.code, languageLabel: byProducts.label, languageFrom: "products", variant: null };
  return { ...base, languageCode: null, languageLabel: null, languageFrom: null, variant: null };
}

// One slot per product set of the source file: every ad that used the same old set
// gets the same new one. Rows without a set in the file are grouped by language.
export function buildCatalogSlots(rows: CatalogRow[]): CatalogSlot[] {
  const slots = new Map<string, CatalogSlot>();
  for (const row of rows) {
    const key = row.oldSetId ? `set:${row.oldSetId}` : row.languageCode ? `lang:${row.languageCode}` : `row:${row.rowIndex}`;
    const slot = slots.get(key) ?? { key, oldSetId: row.oldSetId, languageCode: null, languageLabel: null, rows: [], adNames: [], variant: null };
    slot.rows.push(row.rowIndex);
    if (!slot.adNames.includes(row.adName)) slot.adNames.push(row.adName);
    slots.set(key, slot);
  }
  const byIndex = new Map(rows.map((row) => [row.rowIndex, row]));
  for (const slot of slots.values()) {
    const counts = new Map<string, { hits: number; label: string | null }>();
    for (const index of slot.rows) {
      const row = byIndex.get(index);
      if (row?.languageCode) counts.set(row.languageCode, { hits: (counts.get(row.languageCode)?.hits ?? 0) + 1, label: row.languageLabel });
    }
    const top = [...counts.entries()].sort((a, b) => b[1].hits - a[1].hits)[0];
    if (top) { slot.languageCode = top[0]; slot.languageLabel = top[1].label; }
    slot.variant = byIndex.get(slot.rows[0])?.variant ?? null;
  }
  return [...slots.values()].sort((a, b) => (a.languageLabel ?? "￿").localeCompare(b.languageLabel ?? "￿") || a.rows[0] - b.rows[0]);
}

const bySetOrder = (a: ProductSetOption, b: ProductSetOption) =>
  (a.variant ?? 1e9) - (b.variant ?? 1e9) || a.name.localeCompare(b.name, undefined, { numeric: true }) || a.id.localeCompare(b.id);

export function buildCatalogPlan(slots: CatalogSlot[], sets: ProductSetOption[], options: {
  overrides?: Record<string, string>;
  keepFileSets?: boolean;
  rowsWithoutAd?: number;
} = {}): CatalogPlan {
  const overrides = options.overrides ?? {};
  const setById = new Map(sets.map((set) => [set.id, set]));
  const planned: SlotPlan[] = slots.map((slot) => ({ ...slot, set: null, candidates: [], status: "missing" }));
  const open: SlotPlan[] = [];
  for (const slot of planned) {
    slot.candidates = slot.languageCode ? sets.filter((set) => set.languageCode === slot.languageCode).sort(bySetOrder) : [];
    const chosen = overrides[slot.key];
    if (chosen) {
      slot.set = setById.get(chosen) ?? { id: chosen, name: `ID ${chosen}`, languageCode: slot.languageCode, languageLabel: slot.languageLabel, languageFrom: null, variant: null, source: "manual" };
      slot.status = "manual";
    } else if (slot.oldSetId && (options.keepFileSets || setById.has(slot.oldSetId))) {
      slot.set = setById.get(slot.oldSetId) ?? { id: slot.oldSetId, name: `ID ${slot.oldSetId}`, languageCode: slot.languageCode, languageLabel: slot.languageLabel, languageFrom: null, variant: null, source: "manual" };
      slot.status = "kept";
    } else open.push(slot);
  }
  // Slots of one language share its sets out in order, like creatives of one
  // language: the n-th ad group gets the n-th set. More sets than groups is a
  // choice only a person can make, so it waits for one.
  const byLanguage = new Map<string, SlotPlan[]>();
  for (const slot of open) {
    if (!slot.languageCode) { slot.status = "no-language"; continue; }
    byLanguage.set(slot.languageCode, [...(byLanguage.get(slot.languageCode) ?? []), slot]);
  }
  for (const group of byLanguage.values()) {
    const candidates = group[0].candidates;
    if (!candidates.length) { group.forEach((slot) => { slot.status = "missing"; }); continue; }
    if (candidates.length > group.length) {
      const variants = new Map(candidates.filter((set) => set.variant !== null).map((set) => [set.variant, set]));
      for (const slot of group) {
        const sameVariant = slot.variant !== null ? variants.get(slot.variant) : undefined;
        if (sameVariant && candidates.filter((set) => set.variant === slot.variant).length === 1) { slot.set = sameVariant; slot.status = "auto"; }
        else slot.status = "ambiguous";
      }
      continue;
    }
    group.sort((a, b) => (a.variant ?? 1e9) - (b.variant ?? 1e9) || a.rows[0] - b.rows[0]);
    group.forEach((slot, index) => {
      slot.set = candidates[index % candidates.length];
      slot.status = candidates.length < group.length ? "shared" : "auto";
    });
  }
  const setByRow: Record<number, string> = {};
  for (const slot of planned) if (slot.set) for (const row of slot.rows) setByRow[row] = slot.set.id;
  return { slots: planned, setByRow, blocking: planned.filter((slot) => !slot.set), rowsWithoutAd: options.rowsWithoutAd ?? 0 };
}

// Writes the plan into the rows. The set keeps the file's own notation ("p:" when
// the export used it). The catalog column gets the new catalog on every row; when
// the new catalog is unknown and the sets changed, the old catalog is cleared so it
// cannot contradict the new sets.
export function applyCatalogToRows(headers: string[], rows: string[][], columns: CatalogColumns, plan: CatalogPlan, catalog: { id: string; write: boolean }): { rows: string[][]; changedSets: number; catalogCells: number; clearedCatalog: boolean } {
  const setIndex = columns.productSet ? headers.indexOf(columns.productSet) : -1;
  const catalogIndex = columns.catalog ? headers.indexOf(columns.catalog) : -1;
  let changedSets = 0;
  let catalogCells = 0;
  const changedAny = plan.slots.some((slot) => slot.set && slot.set.id !== slot.oldSetId);
  const clearedCatalog = !(catalog.write && catalog.id) && changedAny && catalogIndex >= 0 && rows.some((row) => Boolean(String(row[catalogIndex] ?? "").trim()));
  const output = rows.map((source, rowIndex) => {
    const row = [...source];
    const setId = plan.setByRow[rowIndex];
    if (setIndex >= 0 && setId) {
      const previous = String(row[setIndex] ?? "").trim();
      const prefix = previous ? (previous.match(/^([a-z]{1,3}):/i)?.[1] ?? "") : "p";
      const value = prefix ? `${prefix}:${setId}` : setId;
      if (value !== previous) changedSets += 1;
      row[setIndex] = value;
    }
    if (catalogIndex >= 0) {
      const previous = String(row[catalogIndex] ?? "").trim();
      if (catalog.write && catalog.id) {
        const prefix = previous.match(/^([a-z]{1,3}):/i)?.[1] ?? "";
        row[catalogIndex] = prefix ? `${prefix}:${catalog.id}` : catalog.id;
        catalogCells += 1;
      } else if (clearedCatalog && previous) row[catalogIndex] = "";
    }
    return row;
  });
  return { rows: output, changedSets, catalogCells, clearedCatalog };
}

// What stays from the source account and has to be checked in Ads Manager:
// the template domain and the pixel written into URL Tags.
export function catalogCarryOver(csv: ParsedCsv): { domains: string[]; pixels: string[] } {
  const deepLink = cellOf(csv, "Deep link to website");
  const urlTags = cellOf(csv, "URL Tags");
  const domains = new Set<string>();
  const pixels = new Set<string>();
  for (const row of csv.rows) {
    const link = deepLink(row);
    if (link) { try { domains.add(new URL(/^https?:\/\//i.test(link) ? link : `https://${link}`).host); } catch { domains.add(link); } }
    for (const match of urlTags(row).matchAll(/(?:^|&)(?:fbp|pixel|pixel_id)=(\d{6,25})/gi)) pixels.add(match[1]);
  }
  return { domains: [...domains], pixels: [...pixels] };
}

// The cleanup empties "Link" for ordinary ads; a catalog ad's Link is its URL
// template ({{product.…}} macros), without which the ad cannot be imported, so
// catalog mode puts it back from the file as it was uploaded. Rows keep their
// order through the cleanup and the renames, so row i is row i of the source.
export const CATALOG_KEPT_COLUMNS = ["Link"] as const;

export function restoreSourceColumns(headers: string[], rows: string[][], source: ParsedCsv | null, names: readonly string[] = CATALOG_KEPT_COLUMNS): { rows: string[][]; restored: number } {
  if (!source || source.rows.length !== rows.length) return { rows, restored: 0 };
  const pairs = names.map((name) => [headers.indexOf(name), source.headers.indexOf(name)] as const).filter(([to, from]) => to >= 0 && from >= 0);
  if (!pairs.length) return { rows, restored: 0 };
  let restored = 0;
  const output = rows.map((row, index) => {
    const next = [...row];
    for (const [to, from] of pairs) {
      const value = source.rows[index]?.[from] ?? "";
      if (value && next[to] !== value) { next[to] = value; restored += 1; }
    }
    return next;
  });
  return { rows: output, restored };
}

export function createCatalogReportCsv(rows: CatalogRow[], plan: CatalogPlan): string {
  const slotByRow = new Map<number, SlotPlan>();
  for (const slot of plan.slots) for (const row of slot.rows) slotByRow.set(row, slot);
  return "﻿" + Papa.unparse([
    ["CSV row", "Ad Name", "Language", "Language from", "Product set in file", "New product set", "New set name", "Status"],
    ...rows.map((row) => {
      const slot = slotByRow.get(row.rowIndex);
      return [row.sheetRow, row.adName, row.languageCode ?? "", row.languageSource ?? "", row.oldSetId, slot?.set?.id ?? "", slot?.set?.name ?? "", slot ? CATALOG_STATUS_LABELS[slot.status] : ""];
    }),
  ], { newline: "\r\n" });
}

export function catalogOutputFileName(inputName: string): string {
  return `${inputName.replace(/\.(csv|txt)$/i, "")}_catalog.csv`;
}

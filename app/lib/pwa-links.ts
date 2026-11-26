import type { NameAnalysis, ParsedCsv } from "./mapper";

// PWA services differ in how the landing learns the visitor's language.
// "standard" (Skak and the like) detects it on its own, so one link fits every
// ad. Fakeplay needs the language as the first path segment of the link placed
// in the ad: https://domain.com/de?pixel=…, https://sub.domain.com/pl?pixel=…
export type PwaService = "standard" | "fakeplay";
export type LinkColumns = { link: string; urlTags: string };
export type LanguageSource = "ad" | "adSet" | "campaign";
export type RowLanguage = {
  rowIndex: number;
  sheetRow: number;
  adName: string;
  code: string | null;
  label: string | null;
  source: LanguageSource | null;
  ambiguous: string[];
};
export type LinkCheck = { value: string; error: string | null; warnings: string[] };
export type LanguageLink = {
  code: string;
  label: string;
  count: number;
  slug: string;
  link: string;
  custom: boolean;
  error: string | null;
};
export type LinkPlan = {
  template: LinkCheck;
  languages: LanguageLink[];
  linkByRow: Record<number, string>;
  unresolved: RowLanguage[];
};
export type LinkPlanSettings = {
  template: string;
  slugs: Record<string, string>;
  overrides: Record<string, string>;
  knownSlugs: Iterable<string>;
};

export const LANGUAGE_SOURCE_LABELS: Record<LanguageSource, string> = {
  ad: "Ad Name",
  adSet: "Ad Set Name",
  campaign: "Campaign Name",
};

const LINK_HEADERS = ["link", "websiteurl", "destinationurl", "linkurl"];
const URL_TAGS_HEADERS = ["urltags", "urlparameters"];
// "{lang}" marks the exact place for the language when the default position
// right after the domain does not fit. "{{lang}}" is left alone: double braces
// belong to Meta macros.
const BRACED_LANG = /\{+lang\}+/gi;
const URL_PARTS = /^(https?:\/\/)([^/?#]+)([^?#]*)(.*)$/i;
const HOST = /^[\p{L}\p{N}.-]+(?::\d{1,5})?$/u;
const SLUG = /^[a-z0-9][a-z0-9-]*$/i;
// The "ТВОЙ_ПИКСЕЛЬ_АКК" placeholder from the Fakeplay example and its English
// counterpart must be replaced with the account pixel before launch.
const PIXEL_PLACEHOLDER = /твой|пиксель|your[_-]?pixel/i;

function isLanguagePlaceholder(match: string): boolean {
  return match.length === "{lang}".length;
}

function normalizeHeader(value: string): string {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

export function detectLinkColumns(headers: string[]): LinkColumns {
  const match = (aliases: string[]) => headers.find((header) => aliases.includes(normalizeHeader(header))) ?? "";
  return { link: match(LINK_HEADERS), urlTags: match(URL_TAGS_HEADERS) };
}

export function defaultLanguageSlug(code: string): string {
  return code.toLocaleLowerCase();
}

function isLanguageSegment(segment: string, knownSlugs: Set<string>): boolean {
  const value = segment.toLocaleLowerCase();
  if (knownSlugs.has(value)) return true;
  // Regional forms of a known language: en-gb, es-mx, pt-pt.
  const regional = value.match(/^([a-z]{2,3})-[a-z]{2,4}$/);
  return Boolean(regional && knownSlugs.has(regional[1]));
}

// Links keep Meta macros such as {{ad.name}} untouched, so they are handled as
// text: the URL constructor would percent-encode the braces.
export function checkLink(raw: string, kind: "template" | "custom"): LinkCheck {
  const compact = raw.replace(/\s+/g, "");
  if (!compact) return { value: "", error: kind === "template" ? "Вставьте ссылку из объявления" : "Ссылка пустая", warnings: [] };
  const warnings: string[] = [];
  const scheme = compact.match(/^([a-z][a-z0-9+.-]*):\/\//i);
  if (scheme && !/^https?$/i.test(scheme[1])) return { value: compact, error: `Ссылка должна начинаться с https://, а не ${scheme[1]}://`, warnings };
  let value = compact;
  if (!scheme) {
    value = `https://${compact.replace(/^\/\//, "")}`;
    warnings.push("В начало ссылки добавлен https://");
  }
  const parts = value.match(URL_PARTS);
  const host = parts?.[2] ?? "";
  if (!parts || !HOST.test(host) || !host.includes(".") || host.startsWith(".") || host.endsWith(".")) {
    return { value, error: "Не найден домен. Ссылка должна выглядеть так: https://domain.com/?pixel=…", warnings };
  }
  if (PIXEL_PLACEHOLDER.test(value)) {
    return { value, error: "В ссылке остался шаблон пикселя. Замените ТВОЙ_ПИКСЕЛЬ_АКК на ID пикселя аккаунта", warnings };
  }
  if ((value.match(/\{\{/g) ?? []).length !== (value.match(/\}\}/g) ?? []).length) {
    warnings.push("Проверьте макросы: количество {{ и }} не совпадает");
  }
  if (kind === "template" && !/[?&]pixel=[^&#]+/i.test(value)) {
    warnings.push("В ссылке нет параметра pixel= с ID пикселя");
  }
  return { value, error: null, warnings };
}

// The language becomes the first path segment right after the domain. A
// language already standing there (the "/pl" of an example link) is replaced,
// everything after it is kept. "{lang}" in the template overrides the position.
export function insertLanguage(template: string, slug: string, knownSlugs: Iterable<string>): string {
  if (hasLanguagePlaceholder(template)) return template.replace(BRACED_LANG, (match) => isLanguagePlaceholder(match) ? slug : match);
  const parts = template.match(URL_PARTS);
  if (!parts) return template;
  const [, scheme, host, path, tail] = parts;
  const known = new Set([...knownSlugs].map((value) => value.toLocaleLowerCase()));
  const segments = path.split("/").filter(Boolean);
  if (segments.length && isLanguageSegment(segments[0], known)) segments.shift();
  segments.unshift(slug);
  const trailingSlash = path.length > 1 && path.endsWith("/");
  return `${scheme}${host}/${segments.join("/")}${trailingSlash ? "/" : ""}${tail}`;
}

export function existingLanguageSegment(template: string, knownSlugs: Iterable<string>): string | null {
  if (hasLanguagePlaceholder(template)) return null;
  const parts = template.match(URL_PARTS);
  const first = parts?.[3].split("/").filter(Boolean)[0];
  if (!first) return null;
  return isLanguageSegment(first, new Set([...knownSlugs].map((value) => value.toLocaleLowerCase()))) ? first : null;
}

export function hasLanguagePlaceholder(template: string): boolean {
  return (template.match(BRACED_LANG) ?? []).some(isLanguagePlaceholder);
}

// The language of every ad is read with the same rules as for creatives. When
// the ad name has none, the ad set name and then the campaign name are used.
export function detectRowLanguages(csv: ParsedCsv, adNameColumn: string, analyze: (name: string) => NameAnalysis): RowLanguage[] {
  const columnIndex = (name: string) => csv.headers.findIndex((header) => normalizeHeader(header) === normalizeHeader(name));
  const sources: Array<[LanguageSource, number]> = [
    ["ad", adNameColumn ? csv.headers.indexOf(adNameColumn) : -1],
    ["adSet", columnIndex("Ad Set Name")],
    ["campaign", columnIndex("Campaign Name")],
  ];
  const adIndex = sources[0][1];
  return csv.rows.map((row, rowIndex) => {
    const adName = adIndex >= 0 ? String(row[adIndex] ?? "").trim() : "";
    const base = { rowIndex, sheetRow: rowIndex + 2, adName };
    const ambiguous = new Set<string>();
    for (const [source, index] of sources) {
      const value = index >= 0 ? String(row[index] ?? "").trim() : "";
      if (!value) continue;
      const analysis = analyze(value);
      if (analysis.languageCode) return { ...base, code: analysis.languageCode, label: analysis.languageLabel, source, ambiguous: [] };
      analysis.ambiguousLanguages.forEach((code) => ambiguous.add(code));
    }
    return { ...base, code: null, label: null, source: null, ambiguous: [...ambiguous] };
  });
}

export function buildLinkPlan(rows: RowLanguage[], settings: LinkPlanSettings): LinkPlan {
  const template = checkLink(settings.template, "template");
  const knownSlugs = [...settings.knownSlugs, ...Object.values(settings.slugs).filter(Boolean)];
  const groups = new Map<string, { label: string; count: number }>();
  const unresolved: RowLanguage[] = [];
  for (const row of rows) {
    if (!row.adName) continue;
    if (!row.code) { unresolved.push(row); continue; }
    const group = groups.get(row.code) ?? { label: row.label ?? row.code, count: 0 };
    group.count += 1;
    groups.set(row.code, group);
  }

  const languages = [...groups].map(([code, { label, count }]): LanguageLink => {
    const slug = settings.slugs[code]?.trim() || defaultLanguageSlug(code);
    if (Object.prototype.hasOwnProperty.call(settings.overrides, code)) {
      const custom = checkLink(settings.overrides[code], "custom");
      return { code, label, count, slug, link: custom.error ? "" : custom.value, custom: true, error: custom.error };
    }
    if (!SLUG.test(slug)) return { code, label, count, slug, link: "", custom: false, error: "В пути допустимы только латиница, цифры и дефис" };
    if (template.error) return { code, label, count, slug, link: "", custom: false, error: template.error };
    return { code, label, count, slug, link: insertLanguage(template.value, slug, knownSlugs), custom: false, error: null };
  }).sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));

  const linkOf = new Map(languages.filter((language) => !language.error).map((language) => [language.code, language.link]));
  const linkByRow: Record<number, string> = {};
  for (const row of rows) {
    const link = row.adName && row.code ? linkOf.get(row.code) : undefined;
    if (link) linkByRow[row.rowIndex] = link;
  }
  return { template, languages, linkByRow, unresolved };
}

export function countFilledCells(csv: ParsedCsv, column: string): number {
  const index = column ? csv.headers.indexOf(column) : -1;
  return index < 0 ? 0 : csv.rows.filter((row) => String(row[index] ?? "").trim()).length;
}

// Writes the language link into the Link column. Old URL Tags are cleared on
// request: Meta appends them to the link, and the Fakeplay link already carries
// every parameter.
export function applyLinks(headers: string[], rows: string[][], columns: LinkColumns, linkByRow: Record<number, string>, clearUrlTags: boolean): string[][] {
  const linkIndex = columns.link ? headers.indexOf(columns.link) : -1;
  const tagsIndex = clearUrlTags && columns.urlTags ? headers.indexOf(columns.urlTags) : -1;
  if (linkIndex < 0) return rows;
  return rows.map((row, rowIndex) => {
    const link = linkByRow[rowIndex];
    if (!link) return row;
    const next = [...row];
    next[linkIndex] = link;
    if (tagsIndex >= 0) next[tagsIndex] = "";
    return next;
  });
}

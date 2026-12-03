import type { ParsedCsv } from "./mapper";

// The ad set's pixel, optimisation event and attribution, as an Ads Manager export
// carries them: "Optimized Conversion Tracking Pixels" (ad set) and "Conversion
// Tracking Pixels" (ad), both "tp:<id>"; "Optimized Event" (COMPLETE_REGISTRATION,
// PURCHASE…); "Attribution Spec", the windows as JSON. The cleanup empties both
// pixel columns (the old campaign's pixel may not be the new account's), and
// leaves the event and the windows as they were.
//
// Standard or incremental attribution is not in "Attribution Spec": on live ad
// sets (03.12.2026) incremental and standard ones had the very same windows, and
// Meta keeps the model in a separate flag (is_incremental_attribution_enabled).
// A column of the export that names it is found by its header and kept as it is.
// This module never calls Meta.

export const PIXEL_COLUMNS = ["Optimized Conversion Tracking Pixels", "Conversion Tracking Pixels"] as const;
export const EVENT_COLUMN = "Optimized Event";
export const GOAL_COLUMN = "Optimization Goal";
export const ATTRIBUTION_COLUMN = "Attribution Spec";
export const AD_SET_COLUMN = "Ad Set Name";
// Where a pixel of the old campaign can sit inside a link: fbp=…, pixel=…, pixel_id=…, px=….
export const LINK_PIXEL_COLUMNS = ["Link", "URL Tags"] as const;
// The events a buyer switches between; any other event of the file is offered as well.
export const MAIN_EVENTS = ["COMPLETE_REGISTRATION", "PURCHASE"] as const;

export type AttributionWindow = { kind: "click" | "view" | "engaged" | "other"; eventType: string; days: number };
export type Counted<T> = { value: T; adSets: number };
export type AdSetSummary = {
  adSets: number;
  oldPixelIds: string[];
  events: Counted<string>[];
  attributions: Counted<string>[];
  incrementalColumn: string;
  incremental: Counted<string>[];
  conversionAdSets: number;
};
export type AdSetChoice = {
  pixelId: string;
  event: string;
  replaceLinkPixels: boolean;
  oldPixelIds: string[];
};
export type AdSetReport = { pixelCells: number; eventCells: number; linkPixelCells: number };

export function bareId(value: unknown): string {
  const text = String(value ?? "").trim().replace(/^[a-z]+:/i, "");
  return /^\d{5,25}$/.test(text) ? text : "";
}

export function pixelIdsInText(value: string): string[] {
  return [...String(value ?? "").matchAll(/(?:^|[?&#])(?:fbp|pixel|pixel_id|px)=(\d{6,25})(?!\d)/gi)].map((match) => match[1]);
}

export function findIncrementalColumn(headers: string[]): string {
  return headers.find((header) => /increment/i.test(header)) ?? "";
}

export function parseAttributionSpec(raw: string): AttributionWindow[] | null {
  const text = String(raw ?? "").trim();
  if (!text) return [];
  try {
    const spec = JSON.parse(text);
    if (!Array.isArray(spec)) return null;
    return spec.filter((item) => item && typeof item === "object").map((item) => {
      const eventType = String(item.event_type ?? "").toUpperCase();
      const kind = eventType === "CLICK_THROUGH" ? "click" : eventType === "VIEW_THROUGH" ? "view" : eventType === "ENGAGED_VIDEO_VIEW" ? "engaged" : "other";
      return { kind, eventType, days: Number(item.window_days) || 0 } as AttributionWindow;
    });
  } catch {
    return null;
  }
}

function cell(headers: string[], header: string) {
  const index = headers.indexOf(header);
  return (row: string[]) => (index >= 0 ? String(row[index] ?? "").trim() : "");
}

function counted<T>(byAdSet: Map<string, T>): Counted<T>[] {
  const counts = new Map<T, number>();
  for (const value of byAdSet.values()) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].map(([value, adSets]) => ({ value, adSets })).sort((a, b) => b.adSets - a.adSets);
}

// What the file says of its ad sets. `source` is the file as uploaded, before the
// cleanup emptied the pixel columns; rows keep their order, so row i is row i.
export function readAdSetSummary(csv: ParsedCsv, source: ParsedCsv | null): AdSetSummary {
  const adSet = cell(csv.headers, AD_SET_COLUMN);
  const event = cell(csv.headers, EVENT_COLUMN);
  const goal = cell(csv.headers, GOAL_COLUMN);
  const attribution = cell(csv.headers, ATTRIBUTION_COLUMN);
  const incrementalColumn = findIncrementalColumn(csv.headers);
  const incremental = cell(csv.headers, incrementalColumn);
  const events = new Map<string, string>();
  const attributions = new Map<string, string>();
  const incrementals = new Map<string, string>();
  const conversion = new Set<string>();
  csv.rows.forEach((row, index) => {
    const key = adSet(row) || `#${index}`;
    const eventValue = event(row).toUpperCase();
    if (eventValue && !events.has(key)) events.set(key, eventValue);
    if (eventValue || goal(row).toUpperCase() === "OFFSITE_CONVERSIONS") conversion.add(key);
    const windows = attribution(row);
    if (windows && !attributions.has(key)) attributions.set(key, windows);
    const flag = incremental(row);
    if (incrementalColumn && flag && !incrementals.has(key)) incrementals.set(key, flag);
  });
  const oldPixelIds = new Set<string>();
  const from = source ?? csv;
  const pixelCells = PIXEL_COLUMNS.map((header) => cell(from.headers, header));
  const linkCells = LINK_PIXEL_COLUMNS.map((header) => cell(from.headers, header));
  for (const row of from.rows) {
    for (const read of pixelCells) { const id = bareId(read(row)); if (id) oldPixelIds.add(id); }
    for (const read of linkCells) pixelIdsInText(read(row)).forEach((id) => oldPixelIds.add(id));
  }
  const names = new Set(csv.rows.map((row, index) => adSet(row) || `#${index}`));
  return {
    adSets: names.size,
    oldPixelIds: [...oldPixelIds],
    events: counted(events),
    attributions: counted(attributions),
    incrementalColumn,
    incremental: counted(incrementals),
    conversionAdSets: conversion.size,
  };
}

// The chosen pixel into both pixel columns of every row, the chosen event into
// every row that optimises for one, and — when asked — the new pixel in place of
// the old one inside Link and URL Tags. Nothing else of the row changes; an empty
// choice leaves its column as it is.
export function applyAdSetSettings(headers: string[], rows: string[][], choice: AdSetChoice): { rows: string[][]; report: AdSetReport } {
  const report: AdSetReport = { pixelCells: 0, eventCells: 0, linkPixelCells: 0 };
  const pixelId = bareId(choice.pixelId);
  const event = String(choice.event ?? "").trim().toUpperCase();
  const pixelIndexes = PIXEL_COLUMNS.map((header) => headers.indexOf(header)).filter((index) => index >= 0);
  const eventIndex = headers.indexOf(EVENT_COLUMN);
  const goalIndex = headers.indexOf(GOAL_COLUMN);
  const linkIndexes = LINK_PIXEL_COLUMNS.map((header) => headers.indexOf(header)).filter((index) => index >= 0);
  const oldIds = choice.replaceLinkPixels && pixelId ? [...new Set(choice.oldPixelIds.map(bareId).filter((id) => id && id !== pixelId))] : [];
  const oldPattern = oldIds.length ? new RegExp(`(?<!\\d)(?:${oldIds.join("|")})(?!\\d)`, "g") : null;
  if (!pixelId && !event) return { rows, report };
  const output = rows.map((source) => {
    const row = [...source];
    if (pixelId) {
      for (const index of pixelIndexes) {
        const value = `tp:${pixelId}`;
        if (row[index] !== value) { row[index] = value; report.pixelCells += 1; }
      }
    }
    if (event && eventIndex >= 0) {
      const current = String(row[eventIndex] ?? "").trim();
      const optimises = current || (goalIndex >= 0 && String(row[goalIndex] ?? "").trim().toUpperCase() === "OFFSITE_CONVERSIONS");
      if (optimises && current.toUpperCase() !== event) { row[eventIndex] = event; report.eventCells += 1; }
    }
    if (oldPattern) {
      for (const index of linkIndexes) {
        const current = String(row[index] ?? "");
        const next = current.replace(oldPattern, pixelId);
        if (next !== current) { row[index] = next; report.linkPixelCells += 1; }
      }
    }
    return row;
  });
  return { rows: output, report };
}

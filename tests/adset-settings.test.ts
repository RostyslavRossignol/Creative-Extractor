import assert from "node:assert/strict";
import test from "node:test";
import {
  applyAdSetSettings, bareId, findIncrementalColumn, parseAttributionSpec, pixelIdsInText, readAdSetSummary,
} from "../app/lib/adset-settings.ts";
import { cleanMetaExport, type ParsedCsv } from "../app/lib/mapper.ts";

// The columns of a real Ads Manager export (see tests/integrations/clonizer-csv.test.ts).
const HEADERS = [
  "Campaign ID", "Campaign Name", "Ad Set ID", "Ad Set Name", "Optimized Conversion Tracking Pixels", "Optimized Event",
  "Link", "Optimization Goal", "Attribution Spec", "Ad ID", "Ad Name", "Conversion Tracking Pixels", "URL Tags",
];
const SPEC = '[{"event_type":"CLICK_THROUGH","window_days":7},{"event_type":"VIEW_THROUGH","window_days":1},{"event_type":"ENGAGED_VIDEO_VIEW","window_days":1}]';
const OLD = "1157248562912025";

function row(adSet: string, ad: string, event: string, extra: Partial<Record<string, string>> = {}) {
  const values: Record<string, string> = {
    "Campaign ID": "cg:120248175255150570", "Campaign Name": "Goldbet_Reg", "Ad Set ID": `c:${adSet.length}0248175255230570`,
    "Ad Set Name": adSet, "Optimized Conversion Tracking Pixels": `tp:${OLD}`, "Optimized Event": event,
    "Link": `https://top.apple-game.com/?fbp=${OLD}&ad_id={{ad.id}}`, "Optimization Goal": "OFFSITE_CONVERSIONS",
    "Attribution Spec": SPEC, "Ad ID": "a:120248175255170570", "Ad Name": ad, "Conversion Tracking Pixels": `tp:${OLD}`,
    "URL Tags": `pixel=${OLD}&sub=1${OLD}9`, ...extra,
  };
  return HEADERS.map((header) => values[header] ?? "");
}

function file(rows: string[][], headers = HEADERS): ParsedCsv {
  return { fileName: "campaign.csv", headers, rows, encoding: "utf-16le", delimiter: "\t", warnings: [] } as ParsedCsv;
}

test("ids are read bare of their type prefix, and pixels out of a link's parameters", () => {
  assert.equal(bareId("tp:1157248562912025"), "1157248562912025");
  assert.equal(bareId("cg:120248175255150570"), "120248175255150570");
  assert.equal(bareId("not an id"), "");
  assert.deepEqual(pixelIdsInText("https://x.com/?fbp=111111111&a=1&pixel_id=2222222&px=333"), ["111111111", "2222222"]);
});

test("the attribution windows are read from Attribution Spec, and a broken spec is said to be one", () => {
  assert.deepEqual(parseAttributionSpec(SPEC)?.map((window) => `${window.days}${window.kind}`), ["7click", "1view", "1engaged"]);
  assert.deepEqual(parseAttributionSpec(""), []);
  assert.equal(parseAttributionSpec("[{"), null);
});

test("the summary counts ad sets, not rows: their events, windows and the old campaign's pixel", () => {
  const source = file([row("KG", "KG_1", "COMPLETE_REGISTRATION"), row("KG", "KG_2", "COMPLETE_REGISTRATION"), row("TJ", "TJ_1", "PURCHASE")]);
  const cleaned = cleanMetaExport(source).csv;
  const summary = readAdSetSummary(cleaned, source);
  assert.equal(summary.adSets, 2);
  assert.deepEqual(summary.events, [{ value: "COMPLETE_REGISTRATION", adSets: 1 }, { value: "PURCHASE", adSets: 1 }]);
  assert.deepEqual(summary.attributions, [{ value: SPEC, adSets: 2 }]);
  assert.deepEqual(summary.oldPixelIds, [OLD]);
  assert.equal(summary.conversionAdSets, 2);
  assert.equal(summary.incrementalColumn, "");
});

test("a column of the export that names incremental attribution is found and its values kept per ad set", () => {
  const headers = [...HEADERS, "Incremental Attribution"];
  assert.equal(findIncrementalColumn(headers), "Incremental Attribution");
  const rows = [[...row("KG", "KG_1", "COMPLETE_REGISTRATION"), "true"], [...row("TJ", "TJ_1", "PURCHASE"), "false"], [...row("UZ", "UZ_1", "PURCHASE"), "true"]];
  const summary = readAdSetSummary(file(rows, headers), null);
  assert.equal(summary.incrementalColumn, "Incremental Attribution");
  assert.deepEqual(summary.incremental, [{ value: "true", adSets: 2 }, { value: "false", adSets: 1 }]);
});

test("the chosen pixel goes into both pixel columns, the event into ad sets that optimise, the old pixel out of the links", () => {
  const headers = HEADERS;
  const rows = [row("KG", "KG_1", "COMPLETE_REGISTRATION"), row("Reach", "R_1", "", { "Optimization Goal": "REACH" })];
  const { rows: output, report } = applyAdSetSettings(headers, rows, { pixelId: "tp:9988776655", event: "PURCHASE", replaceLinkPixels: true, oldPixelIds: [OLD] });
  const at = (index: number, header: string) => output[index][headers.indexOf(header)];
  assert.equal(at(0, "Optimized Conversion Tracking Pixels"), "tp:9988776655");
  assert.equal(at(0, "Conversion Tracking Pixels"), "tp:9988776655");
  assert.equal(at(0, "Optimized Event"), "PURCHASE");
  assert.equal(at(1, "Optimized Event"), "", "an ad set that does not optimise for an event gets none");
  assert.equal(at(0, "Link"), "https://top.apple-game.com/?fbp=9988776655&ad_id={{ad.id}}");
  assert.equal(at(0, "URL Tags"), `pixel=9988776655&sub=1${OLD}9`, "a longer number that only contains the old id stays");
  assert.deepEqual(report, { pixelCells: 4, eventCells: 1, linkPixelCells: 4 });
  assert.equal(rows[0][headers.indexOf("Optimized Event")], "COMPLETE_REGISTRATION", "the input rows are not changed");
});

test("nothing chosen changes nothing, and the links keep the old pixel unless asked", () => {
  const rows = [row("KG", "KG_1", "COMPLETE_REGISTRATION")];
  assert.deepEqual(applyAdSetSettings(HEADERS, rows, { pixelId: "", event: "", replaceLinkPixels: true, oldPixelIds: [OLD] }).rows, rows);
  const kept = applyAdSetSettings(HEADERS, rows, { pixelId: "9988776655", event: "", replaceLinkPixels: false, oldPixelIds: [OLD] });
  assert.equal(kept.rows[0][HEADERS.indexOf("Link")], rows[0][HEADERS.indexOf("Link")]);
  assert.equal(kept.report.eventCells, 0);
});

test("the account's pixels are read with the token's ordinary rights, and a refusal is said in those words", async () => {
  const { fetchAccountPixels } = await import("../app/lib/catalog-api.ts");
  const calls: string[] = [];
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(`${url.pathname}${url.search}`);
    return url.pathname.includes("act_123456789")
      ? reply({ data: [{ id: "1675295097723880", name: "2_PIXEL_FG", last_fired_time: "2026-12-02T21:56:33+0000", is_unavailable: false }] })
      : reply({ error: { message: "Unsupported get request.", code: 100, error_subcode: 33 } }, 400);
  }) as typeof fetch;
  const context = { token: "secret-token", version: "v26.0", fetchImpl };
  const pixels = await fetchAccountPixels(context, "act_123456789");
  assert.deepEqual(pixels.map((pixel) => pixel.name), ["2_PIXEL_FG"]);
  assert.match(calls[0], /\/act_123456789\/adspixels\?fields=id%2Cname%2Clast_fired_time%2Cis_unavailable%2Cowner_business%7Bid%2Cname%7D&limit=100/);
  await assert.rejects(fetchAccountPixels(context, "987654321"), /не показывает пиксели кабинета act_987654321: у токена нет доступа/);
  await assert.rejects(fetchAccountPixels(context, ""), /Укажите ID рекламного кабинета/);
});

test("the attribution windows and the event reach the finished file as they were; nothing chosen leaves the file as it was", async () => {
  const { serializeCsv, parseCsvFile } = await import("../app/lib/mapper.ts");
  const source = file([row("KG", "KG_1", "COMPLETE_REGISTRATION"), row("KG", "KG_2", "COMPLETE_REGISTRATION"), row("TJ", "TJ_1", "PURCHASE")]);
  const cleaned = cleanMetaExport(source).csv;
  const summary = readAdSetSummary(cleaned, source);
  const untouched = applyAdSetSettings(cleaned.headers, cleaned.rows, { pixelId: "", event: "", replaceLinkPixels: true, oldPixelIds: summary.oldPixelIds });
  assert.equal(serializeCsv(cleaned, untouched.rows), serializeCsv(cleaned, cleaned.rows));
  const done = applyAdSetSettings(cleaned.headers, cleaned.rows, { pixelId: "9988776655", event: "", replaceLinkPixels: true, oldPixelIds: summary.oldPixelIds });
  const back = await parseCsvFile(new File([serializeCsv(cleaned, done.rows)], "out.csv"), "auto");
  const column = (header: string) => back.rows.map((cells: string[]) => cells[back.headers.indexOf(header)]);
  assert.deepEqual(column("Attribution Spec"), [SPEC, SPEC, SPEC]);
  assert.deepEqual(column("Optimized Event"), ["COMPLETE_REGISTRATION", "COMPLETE_REGISTRATION", "PURCHASE"]);
  assert.deepEqual(column("Optimized Conversion Tracking Pixels"), ["tp:9988776655", "tp:9988776655", "tp:9988776655"]);
});

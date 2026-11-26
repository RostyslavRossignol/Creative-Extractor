import assert from "node:assert/strict";
import test from "node:test";
import { analyzeName, createReportCsv, LANGUAGE_DEFINITIONS, type ParsedCsv, type RowMapping } from "../app/lib/mapper.ts";
import {
  applyLinks, buildLinkPlan, checkLink, countFilledCells, defaultLanguageSlug, detectLinkColumns,
  detectRowLanguages, existingLanguageSegment, insertLanguage,
} from "../app/lib/pwa-links.ts";

const KNOWN = LANGUAGE_DEFINITIONS.map((definition) => defaultLanguageSlug(definition.code));
const FAKEPLAY_LINK = "https://domain.com/?pixel=123456&ad_name={{ad.name}}&campaign_name={{campaign.name}}&campaign_id={{campaign.id}}&adset_id={{adset.id}}&ad_id={{ad.id}}&adset_name={{adset.name}}&utm_placement={{placement}}";

function csvOf(headers: string[], rows: string[][]): ParsedCsv {
  return { fileName: "meta.csv", headers, rows, delimiter: ",", linebreak: "\r\n", hadBom: true, encoding: "utf-8", warnings: [] };
}

test("puts the language right after the domain and keeps Meta macros untouched", () => {
  const link = insertLanguage(FAKEPLAY_LINK, "de", KNOWN);
  assert.equal(link, FAKEPLAY_LINK.replace("domain.com/?", "domain.com/de?"));
  assert.ok(link.includes("{{ad.name}}") && link.includes("{{placement}}"));
  assert.equal(insertLanguage("https://sub.domain.com?pixel=1", "pl", KNOWN), "https://sub.domain.com/pl?pixel=1");
  assert.equal(insertLanguage("https://domain.com", "fr", KNOWN), "https://domain.com/fr");
});

test("replaces a language already in the link and keeps the rest of the path", () => {
  assert.equal(insertLanguage("https://domain.com/pl?pixel=1", "de", KNOWN), "https://domain.com/de?pixel=1");
  assert.equal(insertLanguage("https://domain.com/en-gb/?pixel=1", "it", KNOWN), "https://domain.com/it/?pixel=1");
  assert.equal(insertLanguage("https://domain.com/app/start?pixel=1", "es", KNOWN), "https://domain.com/es/app/start?pixel=1");
  assert.equal(existingLanguageSegment("https://domain.com/pl?pixel=1", KNOWN), "pl");
  assert.equal(existingLanguageSegment("https://domain.com/app?pixel=1", KNOWN), null);
});

test("uses {lang} as an explicit position and ignores Meta-style {{lang}}", () => {
  assert.equal(insertLanguage("https://domain.com/go/{lang}?pixel=1&l={lang}", "sk", KNOWN), "https://domain.com/go/sk?pixel=1&l=sk");
  assert.equal(insertLanguage("https://domain.com/?x={{lang}}", "sk", KNOWN), "https://domain.com/sk?x={{lang}}");
});

test("checks the pasted link", () => {
  const pasted = checkLink("domain.com/pl?\npixel=777&ad_name={{ad.name}}\n&campaign_id={{campaign.id}}", "template");
  assert.equal(pasted.error, null);
  assert.equal(pasted.value, "https://domain.com/pl?pixel=777&ad_name={{ad.name}}&campaign_id={{campaign.id}}");
  assert.ok(pasted.warnings.some((warning) => warning.includes("https://")));
  assert.match(checkLink("domain.com/pl?pixel=ТВОЙ_ПИКСЕЛЬ_АКК", "template").error ?? "", /пиксел/i);
  assert.ok(checkLink("", "template").error);
  assert.ok(checkLink("ftp://domain.com/", "template").error);
  assert.ok(checkLink("https://localhost/?pixel=1", "template").error);
  assert.ok(checkLink("https://domain.com/?ad={{ad.name}", "template").warnings.some((warning) => warning.includes("{{")));
  assert.ok(checkLink("https://domain.com/?ad={{ad.name}}", "template").warnings.some((warning) => warning.includes("pixel=")));
});

test("detects the language of each ad, falling back to the ad set and campaign names", () => {
  const csv = csvOf(["Campaign Name", "Ad Set Name", "Ad Name", "Link"], [
    ["Glitzbets_16_08", "AdSet 1", "Glitzbets_AGENT_Pur150_Italian_3_258", ""],
    ["Glitzbets_16_08", "Polish", "Glitzbets_boy_1", ""],
    ["Glitzbets_16_08", "AdSet 3", "Glitzbets_girl_2", ""],
    ["Glitzbets_16_08", "AdSet 4", "", ""],
    ["Glitzbets_16_08", "AdSet 5", "Promo_IT_ES_1", ""],
  ]);
  const rows = detectRowLanguages(csv, "Ad Name", analyzeName);
  assert.deepEqual(rows.map((row) => [row.code, row.source]), [["IT", "ad"], ["PL", "adSet"], [null, null], [null, null], [null, null]]);
  assert.deepEqual(rows[4].ambiguous, ["IT", "ES"]);

  const plan = buildLinkPlan(rows, { template: FAKEPLAY_LINK, slugs: {}, overrides: {}, knownSlugs: KNOWN });
  assert.deepEqual(plan.languages.map((language) => [language.code, language.count, language.slug]), [["IT", 1, "it"], ["PL", 1, "pl"]]);
  assert.ok(plan.linkByRow[0].startsWith("https://domain.com/it?pixel=123456"));
  assert.ok(plan.linkByRow[1].startsWith("https://domain.com/pl?pixel=123456"));
  assert.equal(plan.linkByRow[2], undefined);
  assert.deepEqual(plan.unresolved.map((row) => row.sheetRow), [4, 6]);
});

test("applies custom paths and per-language links", () => {
  const csv = csvOf(["Ad Name"], [["Brazilian_1"], ["German_1"], ["German_2"], ["Czech_1"]]);
  const rows = detectRowLanguages(csv, "Ad Name", analyzeName);
  const plan = buildLinkPlan(rows, {
    template: "https://domain.com/?pixel=1",
    slugs: { "PT-BR": "pt" },
    overrides: { CS: "other.com/cz?pixel=2" },
    knownSlugs: KNOWN,
  });
  assert.equal(plan.linkByRow[0], "https://domain.com/pt?pixel=1");
  assert.equal(plan.linkByRow[1], "https://domain.com/de?pixel=1");
  assert.equal(plan.linkByRow[2], "https://domain.com/de?pixel=1");
  assert.equal(plan.linkByRow[3], "https://other.com/cz?pixel=2");
  assert.equal(plan.languages.find((language) => language.code === "DE")?.count, 2);

  const noTemplate = buildLinkPlan(rows, { template: "", slugs: {}, overrides: { CS: "https://other.com/cz" }, knownSlugs: KNOWN });
  assert.equal(noTemplate.linkByRow[3], "https://other.com/cz");
  assert.equal(noTemplate.linkByRow[1], undefined);
  assert.ok(noTemplate.languages.find((language) => language.code === "DE")?.error);

  const badSlug = buildLinkPlan(rows, { template: "https://domain.com/", slugs: { DE: "de/x" }, overrides: {}, knownSlugs: KNOWN });
  assert.ok(badSlug.languages.find((language) => language.code === "DE")?.error);
  assert.equal(badSlug.linkByRow[1], undefined);
});

test("writes links into the Link column and clears URL Tags on request", () => {
  const headers = ["Ad Name", "Link", "URL Tags"];
  const csv = csvOf(headers, [["German_1", "", "sub1={{ad.id}}"], ["", "", "x=1"]]);
  const columns = detectLinkColumns(headers);
  assert.deepEqual(columns, { link: "Link", urlTags: "URL Tags" });
  assert.equal(countFilledCells(csv, columns.urlTags), 2);
  const links = { 0: "https://domain.com/de?pixel=1" };
  assert.deepEqual(applyLinks(headers, csv.rows, columns, links, true), [["German_1", "https://domain.com/de?pixel=1", ""], ["", "", "x=1"]]);
  assert.deepEqual(applyLinks(headers, csv.rows, columns, links, false)[0], ["German_1", "https://domain.com/de?pixel=1", "sub1={{ad.id}}"]);
  assert.deepEqual(applyLinks(headers, csv.rows, { link: "", urlTags: "" }, links, true), csv.rows);
});

test("adds the link to the mapping report only in Fakeplay mode", () => {
  const mapping = { rowIndex: 0, sheetRow: 2, sourceName: "German_1", analysis: analyzeName("German_1"), file: null, candidates: [], status: "missing", reason: "" } satisfies RowMapping;
  assert.ok(!createReportCsv([mapping]).includes("Link"));
  const report = createReportCsv([mapping], { 0: "https://domain.com/de?ad={{ad.name}}" });
  assert.ok(report.split("\r\n")[0].endsWith(",Link"));
  assert.ok(report.includes("https://domain.com/de?ad={{ad.name}}"));
});

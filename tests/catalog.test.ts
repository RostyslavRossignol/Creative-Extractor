import assert from "node:assert/strict";
import test from "node:test";
import { analyzeName, LANGUAGE_DEFINITIONS, type ParsedCsv } from "../app/lib/mapper.ts";
import {
  applyCatalogToRows, buildCatalogPlan, buildCatalogSlots, catalogCarryOver, catalogIdsInFile, catalogOutputFileName,
  countCatalogRows, createCatalogReportCsv, describeProductSet, detectCatalogColumns, parseObjectId, readCatalogRows,
  restoreSourceColumns,
} from "../app/lib/catalog.ts";
import { checkCatalogAccess, explainCatalogError, fetchAccountProductSets, fetchCatalogs, type GraphContext } from "../app/lib/catalog-api.ts";

const languages = LANGUAGE_DEFINITIONS.map(({ code, label }) => ({ code, label }));
const headers = ["Campaign Name", "Product Catalog ID", "Ad Set Name", "Ad Name", "Product Set ID", "Link", "URL Tags", "Deep link to website"];
const csvOf = (rows: string[][]): ParsedCsv => ({ fileName: "GoldBet Catalog.csv", headers, rows, delimiter: ",", linebreak: "\r\n", hadBom: true, encoding: "utf-8", warnings: [] });
const row = (adSet: string, ad: string, set: string, catalog = "") => ["GoldBet_Catalog_SD_21_11_Reg", catalog, adSet, ad, set, "https://x.example/?id={{product.retailer_id}}", "fbp=1234567890", "x.example"];

test("Kyrgyz and Tajik are known languages; bare TG stays Telegram", () => {
  assert.equal(analyzeName("Bot_Pinko_Farm_Catalog_Pur_03_12_Kyrgyz_1").languageCode, "KY");
  assert.equal(analyzeName("Pur_03_12_Tajik").languageCode, "TG");
  assert.equal(analyzeName("Pinko_Farm_KG1").languageCode, "KY");
  assert.equal(analyzeName("Pinko_Farm_TJ1").languageCode, "TG");
  assert.equal(analyzeName("TG_bot_funnel").languageCode, null);
});

test("finds the catalog columns and reads IDs in every notation", () => {
  assert.deepEqual(detectCatalogColumns(headers), { catalog: "Product Catalog ID", productSet: "Product Set ID" });
  assert.equal(parseObjectId("p:3561521827359240"), "3561521827359240");
  assert.equal(parseObjectId(" 3561521827359240 "), "3561521827359240");
  assert.equal(parseObjectId("https://business.facebook.com/commerce/catalogs/29545595068414605/sets/29244995688484545"), "29244995688484545");
  assert.equal(parseObjectId("https://business.facebook.com/x?product_set_id=1822925568750758&a=1"), "1822925568750758");
  assert.equal(parseObjectId("Kyrgyz set"), "");
  const csv = csvOf([row("AS", "Ad Kyrgyz 1", "p:111111111"), row("AS", "", ""), row("AS", "Ad Tajik 1", "", "29545595068414605")]);
  assert.equal(countCatalogRows(csv, detectCatalogColumns(headers)), 1);
  assert.deepEqual(catalogIdsInFile(csv, detectCatalogColumns(headers)), ["29545595068414605"]);
});

test("the language of an ad comes from the ad, then the ad set, then the campaign", () => {
  const csv = csvOf([row("Adset_Kazakh", "Ad_1", "p:100000001"), row("Adset", "Ad_Uzbek_2", "p:100000002"), row("Adset", "", "")]);
  const { rows, rowsWithoutAd } = readCatalogRows(csv, detectCatalogColumns(headers), "Ad Name", analyzeName);
  assert.equal(rowsWithoutAd, 1);
  assert.deepEqual(rows.map((item) => [item.languageCode, item.languageSource, item.oldSetId]), [["KK", "adSet", "100000001"], ["UZ", "ad", "100000002"]]);
});

test("a set's language comes from its name, its GEO code, its ads or its products", () => {
  const byName = describeProductSet({ id: "1", name: "Kyrgyz set", source: "catalog" }, analyzeName, languages);
  assert.equal(byName.languageCode, "KY");
  const byGeo = describeProductSet({ id: "2", name: "Pinko_Farm_KZ2 and 2 more", source: "catalog" }, analyzeName, languages);
  assert.deepEqual([byGeo.languageCode, byGeo.variant], ["KK", 2]);
  const byAds = describeProductSet({ id: "3", source: "ads", adNames: ["Pur_Tajik_1", "Pur_Tajik_2", "Other"] }, analyzeName, languages);
  assert.deepEqual([byAds.languageCode, byAds.languageFrom], ["TG", "ads"]);
  const byProducts = describeProductSet({ id: "4", name: "Set 4", productNames: ["Ozbek o'yin", "Uzbek bonus"], source: "catalog" }, analyzeName, languages);
  assert.deepEqual([byProducts.languageCode, byProducts.languageFrom], ["UZ", "products"]);
  const unknown = describeProductSet({ id: "5", name: "All products", source: "catalog" }, analyzeName, languages);
  assert.equal(unknown.languageCode, null);
});

const plannedFile = () => {
  const csv = csvOf([
    row("AS_AZ", "Ad Azerbaijani 1", "p:900001"), row("AS_AZ", "Ad Azerbaijani 2", "p:900001"),
    row("AS_KZ", "Ad Kazakh 1", "p:900002"), row("AS_KG", "Ad Kyrgyz 1", "p:900003"),
    row("AS_X", "Ad Lorem", "p:900004"),
  ]);
  const columns = detectCatalogColumns(headers);
  const { rows } = readCatalogRows(csv, columns, "Ad Name", analyzeName);
  const sets = [
    describeProductSet({ id: "700001", name: "Pinko_Farm_AZ2 and 2 more", source: "catalog" }, analyzeName, languages),
    describeProductSet({ id: "700002", name: "Pinko_Farm_KZ2 and 2 more", source: "catalog" }, analyzeName, languages),
    describeProductSet({ id: "700003", name: "Pinko_Farm_KG1 and 2 more", source: "catalog" }, analyzeName, languages),
    describeProductSet({ id: "700004", name: "Pinko_Farm_KG2 and 2 more", source: "catalog" }, analyzeName, languages),
  ];
  return { csv, columns, rows, sets };
};

test("every old set gets the new set of its language; doubtful ones wait for a person", () => {
  const { rows, sets } = plannedFile();
  const plan = buildCatalogPlan(buildCatalogSlots(rows), sets, { rowsWithoutAd: 0 });
  const bySlot = Object.fromEntries(plan.slots.map((slot) => [slot.oldSetId, [slot.status, slot.set?.id ?? null]]));
  assert.deepEqual(bySlot["900001"], ["auto", "700001"]);
  assert.deepEqual(bySlot["900002"], ["auto", "700002"]);
  // Two Kyrgyz sets and one Kyrgyz group: the variant decides (Kyrgyz 1 → KG1).
  assert.deepEqual(bySlot["900003"], ["auto", "700003"]);
  assert.deepEqual(bySlot["900004"], ["no-language", null]);
  assert.equal(plan.blocking.length, 1);
  assert.equal(plan.setByRow[0], "700001");
  assert.equal(plan.setByRow[1], "700001");
});

test("a manual choice wins, kept sets stay, a missing language says so", () => {
  const { rows, sets } = plannedFile();
  const slots = buildCatalogSlots(rows);
  const lorem = slots.find((slot) => slot.oldSetId === "900004")!;
  const manual = buildCatalogPlan(slots, sets, { overrides: { [lorem.key]: "700004" } });
  assert.equal(manual.slots.find((slot) => slot.key === lorem.key)?.status, "manual");
  assert.equal(manual.blocking.length, 0);
  const kept = buildCatalogPlan(slots, [], { keepFileSets: true });
  assert.ok(kept.slots.every((slot) => slot.status === "kept"));
  const missing = buildCatalogPlan(slots, sets.filter((set) => set.languageCode !== "AZ"));
  assert.equal(missing.slots.find((slot) => slot.oldSetId === "900001")?.status, "missing");
});

test("more groups than sets share them; ambiguous sets are not guessed", () => {
  const { rows } = plannedFile();
  const azRows = rows.filter((item) => item.languageCode === "AZ").map((item, index) => ({ ...item, oldSetId: `80000${index}`, variant: null }));
  const one = [describeProductSet({ id: "1", name: "Azerbaijani", source: "catalog" }, analyzeName, languages)];
  assert.ok(buildCatalogPlan(buildCatalogSlots(azRows), one).slots.every((slot) => slot.status === "shared" && slot.set?.id === "1"));
  const three = ["A", "B", "C"].map((name, index) => describeProductSet({ id: String(index + 10), name: `Azerbaijani ${name}`, source: "catalog" }, analyzeName, languages));
  assert.ok(buildCatalogPlan(buildCatalogSlots(azRows), three).slots.every((slot) => slot.status === "ambiguous" && !slot.set));
});

test("writing keeps the p: notation, fills the catalog and restores the Link", () => {
  const { csv, columns, rows, sets } = plannedFile();
  const slots = buildCatalogSlots(rows);
  const lorem = slots.find((slot) => slot.oldSetId === "900004")!;
  const plan = buildCatalogPlan(slots, sets, { overrides: { [lorem.key]: "700004" } });
  const written = applyCatalogToRows(csv.headers, csv.rows, columns, plan, { id: "29545595068414605", write: true });
  assert.equal(written.rows[0][4], "p:700001");
  assert.equal(written.rows[4][4], "p:700004");
  assert.ok(written.rows.every((item) => item[1] === "29545595068414605"));
  assert.equal(written.changedSets, 5);
  const notWritten = applyCatalogToRows(csv.headers, csv.rows.map((item) => { const copy = [...item]; copy[1] = "111111111"; return copy; }), columns, plan, { id: "", write: false });
  assert.ok(notWritten.clearedCatalog);
  assert.ok(notWritten.rows.every((item) => item[1] === ""));
  const cleaned = csv.rows.map((item) => { const copy = [...item]; copy[5] = ""; return copy; });
  const restored = restoreSourceColumns(csv.headers, cleaned, csv);
  assert.equal(restored.restored, 5);
  assert.equal(restored.rows[0][5], "https://x.example/?id={{product.retailer_id}}");
  assert.deepEqual(catalogCarryOver(csv), { domains: ["x.example"], pixels: ["1234567890"] });
  assert.match(createCatalogReportCsv(rows, plan), /Ad Azerbaijani 1,AZ,ad,900001,700001/);
  assert.equal(catalogOutputFileName("GoldBet Catalog.csv"), "GoldBet Catalog_catalog.csv");
});

type FakeReply = { status?: number; body: unknown };
function fakeContext(routes: Record<string, FakeReply>): GraphContext & { calls: string[] } {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/v\d+\.\d+\//, "");
    calls.push(`${path}${url.search}`);
    const reply = routes[path] ?? { status: 400, body: { error: { message: "Unsupported get request.", code: 100, error_subcode: 33 } } };
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
  }) as typeof fetch;
  return { token: "secret-token", version: "v26.0", fetchImpl, calls };
}

test("the token check says exactly what is missing", async () => {
  const missing = await checkCatalogAccess(fakeContext({
    me: { body: { id: "1", name: "Extractor system user" } },
    "me/permissions": { body: { data: [{ permission: "ads_management", status: "granted" }, { permission: "ads_read", status: "granted" }] } },
  }));
  assert.equal(missing.state, "missing");
  assert.match(missing.message, /catalog_management/);
  assert.equal(missing.identity?.name, "Extractor system user");
  const ok = await checkCatalogAccess(fakeContext({
    me: { body: { id: "1" } },
    "me/permissions": { body: { data: [{ permission: "catalog_management", status: "granted" }] } },
  }));
  assert.equal(ok.state, "ok");
  const invalid = await checkCatalogAccess(fakeContext({ me: { status: 400, body: { error: { message: "Error validating access token", code: 190 } } } }));
  assert.equal(invalid.state, "invalid");
});

test("catalog errors are explained in Russian", () => {
  assert.match(explainCatalogError({ message: "(#100) This application has not been approved to use this api", code: 100 }, 400), /catalog_management/);
  assert.match(explainCatalogError({ message: "Unsupported get request", code: 100, error_subcode: 33 }, 400, "каталог 1"), /не назначен системному пользователю/);
  assert.match(explainCatalogError({ message: "x", code: 1, error_subcode: 1487831 }, 400), /Набор товаров не загружается/);
  assert.match(explainCatalogError({ message: "x", code: 190 }, 400), /недействителен/);
});

test("catalogs come from every source, and one failure does not hide the rest", async () => {
  const context = fakeContext({
    "me/assigned_product_catalogs": { body: { data: [{ id: "29545595068414605", name: "Pinko Farm", product_count: 12 }] } },
    act_725339008611071: { body: { business: { id: "555", name: "BM" } } },
    "555/owned_product_catalogs": { status: 400, body: { error: { message: "(#100) This application has not been approved to use this api", code: 100 } } },
    "555/client_product_catalogs": { body: { data: [{ id: "1822925568750758", name: "GoldBet" }] } },
  });
  const result = await fetchCatalogs(context, { accountId: "act_725339008611071", fileCatalogIds: ["29545595068414605"] });
  assert.deepEqual(result.catalogs.map((item) => [item.id, item.source]), [["1822925568750758", "client"], ["29545595068414605", "assigned"]]);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /catalog_management/);
  assert.ok(context.calls.every((call) => !call.includes("secret-token")));
});

test("sets used by an account's ads are read with ads_read", async () => {
  const context = fakeContext({
    act_1846523676395905: { body: {} },
    "act_1846523676395905/ads": { body: { data: [
      { name: "Pur_Kyrgyz_1", creative: { product_set_id: "29244995688484545" }, campaign: { promoted_object: { product_catalog_id: "29545595068414605" } } },
      { name: "Pur_Kyrgyz_2", creative: { product_set_id: "29244995688484545" } },
      { name: "Plain ad", creative: {} },
    ] } },
  });
  const { sets } = await fetchAccountProductSets(context, "1846523676395905");
  assert.deepEqual(sets, [{ id: "29244995688484545", adNames: ["Pur_Kyrgyz_1", "Pur_Kyrgyz_2"], catalogId: "29545595068414605" }]);
});

test("one landing link goes into every ad row, and only into ad rows", async () => {
  const { applyLandingLink, isLandingLink, linksInFile, normalizeLandingLink, cleanOutputFileName } = await import("../app/lib/mapper.ts");
  assert.equal(normalizeLandingLink("site.com/?pixel=1"), "https://site.com/?pixel=1");
  assert.ok(isLandingLink("https://site.com/de?pixel=1"));
  assert.ok(!isLandingLink("site"));
  assert.ok(!isLandingLink("https://site.com/ a"));
  const csv = csvOf([row("AS", "Ad Kazakh 1", "p:900000000001"), row("AS", "", "")]);
  const result = applyLandingLink(csv, csv.rows, "site.com/kz", "Ad Name");
  assert.equal(result.filled, 1);
  assert.equal(result.rows[0][5], "https://site.com/kz");
  assert.equal(result.rows[1][5], csv.rows[1][5]);
  const noLink = { ...csv, headers: headers.filter((name) => name !== "Link"), rows: csv.rows.map((item) => item.filter((_, index) => index !== 5)) };
  const appended = applyLandingLink(noLink, noLink.rows, "https://site.com", "Ad Name");
  assert.equal(appended.headers.at(-1), "Link");
  assert.equal(appended.rows[0].at(-1), "https://site.com");
  assert.deepEqual(applyLandingLink(csv, csv.rows, "not a link", "Ad Name").filled, 0);
  assert.deepEqual(linksInFile(csv), ["https://x.example/?id={{product.retailer_id}}"]);
  assert.equal(cleanOutputFileName("Campaign.csv"), "Campaign_clean.csv");
});

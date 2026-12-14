import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeName,
  buildMappings,
  cleanMetaExport,
  createCreativeFile,
  createOutputRows,
  detectColumns,
  LANGUAGE_DEFINITIONS,
  META_CLEANUP_COLUMNS,
  normalizeForTokens,
  parseCsvFile,
  replaceInNamingColumns,
  serializeCsv,
  type MappingOptions,
  type ParsedCsv,
} from "../app/lib/mapper.ts";
import JSZip from "jszip";
import { createMetaImportKit, metaImportKitFileName } from "../app/lib/import-package.ts";
import { extractAdAccountId, fetchAllAdImages, inferAdAccountIds, matchFilesToMetaImages, runWithConcurrency, uploadAdImage, verifyAdAccountAccess } from "../app/lib/meta-api.ts";

const options: MappingOptions = {
  sequentialFallback: false,
  clearImageHash: true,
  clearOtherMedia: true,
  overwriteExisting: true,
};

test("reads the original UTF-16 LE tab-separated Meta export", async () => {
  const source = "Campaign ID\tCampaign Name\tAd Name\r\ncg:123\tCampaign_16_08\tAd_16_08_123\r\n";
  const encoded = Buffer.from(source, "utf16le");
  const bytes = new Uint8Array(encoded.length + 2);
  bytes.set([0xff, 0xfe]);
  bytes.set(encoded, 2);
  const file = { name: "export.csv", arrayBuffer: async () => bytes.buffer } as File;
  const parsed = await parseCsvFile(file);
  assert.equal(parsed.encoding, "utf-16le");
  assert.equal(parsed.delimiter, "\t");
  assert.equal(parsed.rows[0][1], "Campaign_16_08");
});

test("cleans only the 15 verified technical Meta columns and normalizes the output", () => {
  const headers = [...META_CLEANUP_COLUMNS, "Campaign Name", "Campaign Daily Budget", "Countries", "Body"];
  const csv: ParsedCsv = {
    fileName: "export.csv",
    headers,
    rows: [headers.map((header) => header === "Campaign Name" ? "Glitzbets_16_08" : header === "Campaign Daily Budget" ? "500" : header === "Countries" ? "IT, ES" : header === "Body" ? "Text" : `old:${header}`)],
    delimiter: "\t", linebreak: "\r\n", hadBom: true, encoding: "utf-16le", warnings: [],
  };
  const cleaned = cleanMetaExport(csv);
  for (const header of META_CLEANUP_COLUMNS) assert.equal(cleaned.csv.rows[0][headers.indexOf(header)], "");
  assert.equal(cleaned.csv.rows[0][headers.indexOf("Campaign Name")], "Glitzbets_16_08");
  assert.equal(cleaned.csv.rows[0][headers.indexOf("Campaign Daily Budget")], "500");
  assert.equal(cleaned.csv.rows[0][headers.indexOf("Countries")], "IT, ES");
  assert.equal(cleaned.csv.rows[0][headers.indexOf("Body")], "Text");
  assert.equal(cleaned.report.cleanedCells, 15);
  assert.equal(cleaned.report.repairedCreativeTypes, 0);
  assert.equal(cleaned.report.clearedDeletedCreativeTypes, 0);
  assert.equal(cleaned.csv.delimiter, ",");
  assert.equal(cleaned.csv.encoding, "utf-8");
});

test("repairs POST_DELETED Creative Type from a valid sibling without changing other fields", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Campaign Name", "Ad Set Name", "Ad Name", "Creative Type", "Body"],
    rows: [
      ["Campaign", "Italian", "Ad 1", "Link Page Post Ad", "Text 1"],
      ["Campaign", "Italian", "Ad 2", "POST_DELETED", "Text 2"],
      ["Campaign", "French", "Ad 3", "POST_DELETED", "Text 3"],
    ],
    delimiter: "\t", linebreak: "\r\n", hadBom: true, encoding: "utf-16le", warnings: [],
  };
  const cleaned = cleanMetaExport(csv);
  assert.deepEqual(cleaned.csv.rows.map((row) => row[3]), ["Link Page Post Ad", "Link Page Post Ad", "Link Page Post Ad"]);
  assert.deepEqual(cleaned.csv.rows.map((row) => row[4]), ["Text 1", "Text 2", "Text 3"]);
  assert.equal(cleaned.report.repairedCreativeTypes, 2);
  assert.equal(cleaned.report.clearedDeletedCreativeTypes, 0);
});

test("clears POST_DELETED when a valid Creative Type is ambiguous", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Campaign Name", "Ad Set Name", "Ad Name", "Creative Type"],
    rows: [
      ["Campaign", "Italian", "Ad 1", "Link Page Post Ad"],
      ["Campaign", "Italian", "Ad 2", "Video Page Post Ad"],
      ["Campaign", "Italian", "Ad 3", "POST_DELETED"],
    ],
    delimiter: "\t", linebreak: "\r\n", hadBom: true, encoding: "utf-16le", warnings: [],
  };
  const cleaned = cleanMetaExport(csv);
  assert.equal(cleaned.csv.rows[2][3], "");
  assert.equal(cleaned.report.repairedCreativeTypes, 0);
  assert.equal(cleaned.report.clearedDeletedCreativeTypes, 1);
  assert.equal(cleaned.csv.rows.flat().includes("POST_DELETED"), false);
});

test("find and replace is limited to the three naming columns", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Campaign Name", "Ad Set Name", "Ad Name", "Body", "Link"],
    rows: [["Campaign_16_08", "AdSet_16_08", "Ad_16_08_123", "Text 16_08", "https://site/16_08"]],
    delimiter: ",", linebreak: "\r\n", hadBom: true, encoding: "utf-8", warnings: [],
  };
  const replaced = replaceInNamingColumns(csv, "16_08", "17_08", ["campaign", "adSet", "ad"]);
  assert.deepEqual(replaced.csv.rows[0], ["Campaign_17_08", "AdSet_17_08", "Ad_17_08_123", "Text 16_08", "https://site/16_08"]);
  assert.equal(replaced.report.totalReplacements, 3);
  assert.equal(replaced.report.changedRows, 1);

  const account = replaceInNamingColumns(replaced.csv, "123", "999", ["ad"]);
  assert.equal(account.csv.rows[0][0], "Campaign_17_08");
  assert.equal(account.csv.rows[0][2], "Ad_17_08_999");
});

test("recognizes English, Ukrainian, Russian and code aliases without case sensitivity", () => {
  assert.deepEqual(analyzeName("Glitzbets_AGENT_Pur150_Italian_3_2584265315371042"), {
    languageCode: "IT",
    languageLabel: "Итальянский",
    variant: 3,
    matchedAlias: "italian",
    ambiguousLanguages: [],
  });
  assert.equal(analyzeName("Creo_ІТАЛІЙСЬКА_v2.png").languageCode, "IT");
  assert.equal(analyzeName("Креатив_ПОЛЬСКИЙ-01.jpg").languageCode, "PL");
  assert.equal(analyzeName("asset_cz_3.jpg").languageCode, "CS");
});

test("recognizes Swedish regardless of case and accepts standard and common codes", () => {
  const ad = analyzeName("Gamboria_2_17-08_pur150_Swedish_1_1010735508109581");
  const file = analyzeName("swedish_1_uniq_623973.jpg");
  assert.equal(ad.languageCode, "SV");
  assert.equal(ad.variant, 1);
  assert.equal(file.languageCode, "SV");
  assert.equal(file.variant, 1);
  assert.equal(analyzeName("CREO_SV_2.jpg").languageCode, "SV");
  assert.equal(analyzeName("creative_SE_3.jpg").languageCode, "SV");
  assert.equal(analyzeName("asset_swe_v4.jpg").languageCode, "SV");
  assert.equal(analyzeName("баннер_ШВЕДСЬКА_5.jpg").languageCode, "SV");
});

test("matches an arbitrary language marker without case sensitivity", () => {
  const file = createCreativeFile("klingon_4_gb_uniq5TE$rVU(3n4v_428356.jpg", 100)!;
  assert.equal(file.languageCode, "KLINGON");
  assert.equal(file.variant, 4);

  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Ad Name", "Image File Name", "Image Hash"],
    rows: [["GOLD_FG_mReg_80fs[play]_Klingon_4_1422146908876280", "", ""]],
    delimiter: ",", linebreak: "\r\n", hadBom: true, encoding: "utf-8", warnings: [],
  };
  const mappings = buildMappings(csv, [file], detectColumns(csv.headers), options);
  assert.equal(mappings[0].analysis.languageCode, "KLINGON");
  assert.equal(mappings[0].analysis.variant, 4);
  assert.equal(mappings[0].status, "ready");
  assert.equal(mappings[0].file?.name, file.name);
});

test("recognizes Catalan as a known language in the uploaded ad and file names", () => {
  const file = createCreativeFile("catalan_4_gb_uniq5TE$rVU(3n4v_428356.jpg", 100)!;
  assert.equal(file.languageCode, "CA");
  assert.equal(file.variant, 4);
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Ad Name", "Image File Name", "Image Hash"],
    rows: [["GOLD_FG_mReg_80fs[play]_Catalan_4_1422146908876280", "", ""], ["GOLD_FG_CA_4_1422146908876280", "", ""]],
    delimiter: ",", linebreak: "\r\n", hadBom: true, encoding: "utf-8", warnings: [],
  };
  const mappings = buildMappings(csv, [file], detectColumns(csv.headers), options);
  assert.deepEqual(mappings.map((mapping) => mapping.status), ["ready", "ready"]);
  assert.deepEqual(mappings.map((mapping) => mapping.file?.name), [file.name, file.name]);
});

test("treats a capital code, an English name and any Russian or Ukrainian form of a language as the same language", () => {
  for (const name of ["Promo_SK_1", "Promo_Slovak_1", "Promo_slovakian_1", "Словацкий_1", "словацкое_1", "СЛОВАЦКАЯ_1", "словацком_1", "словацька_1", "Slovakia_1", "Словакия_1", "slk_1"]) {
    assert.deepEqual([analyzeName(name).languageCode, analyzeName(name).variant], ["SK", 1], name);
  }
  for (const name of ["Promo_SL_2", "Slovenian_2", "Словенский_2", "словенское_2", "Словения_2", "Slovenia_2"]) {
    assert.equal(analyzeName(name).languageCode, "SL", name);
  }
  assert.equal(analyzeName("Итальянское_3").languageCode, "IT");
  assert.equal(analyzeName("Италия_3").languageCode, "IT");
  assert.equal(analyzeName("німецькою_3").languageCode, "DE");
  assert.equal(analyzeName("Germany_3").languageCode, "DE");
  assert.equal(analyzeName("Icelandic_1").languageCode, "IS");
  assert.equal(analyzeName("Belarusian_1").languageCode, "BE");
  assert.equal(analyzeName("Irish_1").languageCode, "GA");
  for (const name of ["romansh_uniq_428356.jpg", "Rumantsch_2", "Ретороманский_3"]) assert.equal(analyzeName(name).languageCode, "RM", name);
});

test("maps an ad and a creative that name the same language differently", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Ad Name", "Image File Name"],
    rows: [["Brand_SK_1_1010735508109581", ""], ["Brand_Slovak_2_1010735508109581", ""], ["Brand_Словацкий_3_1010735508109581", ""]],
    delimiter: ",", linebreak: "\n", hadBom: false, encoding: "utf-8", warnings: [],
  };
  const files = ["словацкое_1_uniq_1.jpg", "SK-2.png", "slovakia_3.jpg"].map((name) => createCreativeFile(name, 1)!);
  const mappings = buildMappings(csv, files, detectColumns(csv.headers), options);
  assert.deepEqual(mappings.map((mapping) => mapping.file?.name), ["словацкое_1_uniq_1.jpg", "SK-2.png", "slovakia_3.jpg"]);
});

test("reads Meta locale names, regional variants and a variant glued to the language", () => {
  assert.equal(analyzeName("English (UK)").languageCode, "EN");
  assert.equal(analyzeName("English_US_2").languageCode, "EN");
  assert.equal(analyzeName("Spanish (Spain)").languageCode, "ES");
  assert.equal(analyzeName("French (Canada)").languageCode, "FR");
  assert.equal(analyzeName("Norwegian (bokmal)").languageCode, "NO");
  assert.equal(analyzeName("Portuguese (Brazil)").languageCode, "PT-BR");
  assert.equal(analyzeName("Portuguese_Brasil_1").languageCode, "PT-BR");
  assert.deepEqual([analyzeName("Slovak2.jpg").languageCode, analyzeName("Slovak2.jpg").variant], ["SK", 2]);
  assert.deepEqual([analyzeName("creo_SK01.jpg").languageCode, analyzeName("creo_SK01.jpg").variant], ["SK", 1]);
});

test("accepts short codes that are ordinary words only when written in capitals", () => {
  assert.equal(analyzeName("creative_IS_1.jpg").languageCode, "IS");
  assert.equal(analyzeName("creative_CA_1.jpg").languageCode, "CA");
  assert.equal(analyzeName("this_is_new_1.jpg").languageCode, null);
  assert.equal(analyzeName("cat_1.jpg").languageCode, null);
  assert.equal(analyzeName("promo_geo_1.jpg").languageCode, null);
});

test("prefers a language name over a stray code or a country", () => {
  assert.equal(analyzeName("Brand_UA_Russian_1").languageCode, "RU");
  assert.equal(analyzeName("Brand_ES_Italian_3").languageCode, "IT");
  assert.equal(analyzeName("Brand_Spain_Catalan_1").languageCode, "CA");
  assert.equal(analyzeName("Brand_US_Spanish_2").languageCode, "ES");
  assert.deepEqual(analyzeName("Brand_IT_ES_1").ambiguousLanguages, ["IT", "ES"]);
});

// Ticket #25 (14.12): Punjabi was unknown, so UA2 -- the BM's label (BM_UA2_Myron_s008_04_12), read as the code UA with the
// variant 2 glued to it -- made these ads Ukrainian, and each was paired with the Ukrainian creative and called ready.
const punjabiSheet = (): ParsedCsv => ({
  fileName: "meta.csv",
  headers: ["Ad Name", "Image File Name", "Image Hash"],
  rows: [1, 2, 3, 4, 5].map((n) => [`West_UA2_maxDEP_100fs_12-12_Punjabi_${n}_262891035087275${n}`, "", ""]),
  delimiter: ",", linebreak: "\r\n", hadBom: true, encoding: "utf-8", warnings: [],
});
const punjabiFiles = () => [5, 3, 1, 4, 2].map((n) => createCreativeFile(`punjabi_${n}_west3cr_uniq#R{(gnfehte4erfd_41799${n}.jpg`, 100)!);
const ukrainianFile = () => createCreativeFile("ukrainian_2_west3cr_uniq#R{(gnfehte4erfd_417994.jpg", 100)!;

test("Punjabi is a language it knows, however it is written, and no short code stands for it", () => {
  for (const name of ["Brand_Punjabi_1", "Brand_PANJABI_1", "Brand_ਪੰਜਾਬੀ_1", "Brand_پنجابی_1", "Brand_Панджаби_1", "Brand_пенджаби_1",
    "Brand_панджабі_1", "Brand_пенджабі_1", "Brand_Пенджабский_1", "Brand_пенджабское_1", "Brand_пенджабська_1", "Brand_панджабский_1", "Punjabi1.jpg"]) {
    const found = analyzeName(name);
    assert.deepEqual([found.languageCode, found.variant, found.languageLabel], ["PA", 1, "Панджаби"], name);
  }
  // PA is Panama or Pennsylvania (and PA2 would read like UA2), pan a word and Panama's three letters.
  for (const name of ["Brand_PA_1", "Brand_PA2", "Peter_Pan_1", "Brand_PAN_1"]) assert.equal(analyzeName(name).languageCode, null, name);
});

test("a language written out beats the BM label UA2 beside it", () => {
  punjabiSheet().rows.forEach(([name], index) => assert.deepEqual([analyzeName(name).languageCode, analyzeName(name).variant], ["PA", index + 1], name));
  assert.deepEqual([analyzeName("West_UA_2_maxDEP_Punjabi_1").languageCode, analyzeName("West_UA_2_maxDEP_Punjabi_1").variant], ["PA", 1]);
});

test("the Punjabi ads of ticket #25 get the Punjabi creatives by number", () => {
  for (const sequentialFallback of [true, false]) {
    const csv = punjabiSheet();
    const mappings = buildMappings(csv, punjabiFiles(), detectColumns(csv.headers), { ...options, sequentialFallback });
    assert.deepEqual(mappings.map((mapping) => mapping.status), ["ready", "ready", "ready", "ready", "ready"]);
    assert.deepEqual(mappings.map((mapping) => mapping.file?.name.slice(0, 9)), ["punjabi_1", "punjabi_2", "punjabi_3", "punjabi_4", "punjabi_5"]);
    assert.ok(mappings.every((mapping) => mapping.analysis.languageCode === "PA" && mapping.reason === "Язык и вариант совпали"));
  }
});

test("a Punjabi ad is never given the Ukrainian creative, alone or among the Punjabi ones", () => {
  assert.deepEqual([ukrainianFile().languageCode, ukrainianFile().variant], ["UK", 2]);
  for (const sequentialFallback of [true, false]) {
    const csv = punjabiSheet();
    const alone = buildMappings(csv, [ukrainianFile()], detectColumns(csv.headers), { ...options, sequentialFallback });
    for (const mapping of alone) {
      assert.equal(mapping.status, "missing", `${mapping.sourceName}: ${mapping.reason}`);
      assert.equal(mapping.file, null);
    }
    assert.equal(alone[1].reason, "Нет файла для PA:2");
    const mixed = buildMappings(csv, [ukrainianFile(), ...punjabiFiles()], detectColumns(csv.headers), { ...options, sequentialFallback });
    assert.ok(mixed.every((mapping) => mapping.status === "ready" && mapping.file?.name.startsWith("punjabi_")), sequentialFallback ? "sequential" : "strict");
  }
});

// Owner 14.12: after ticket #25, every language of South and South-East Asia and the Horn of Africa it did not know.
const NEW_LANGUAGES: Array<[string, string, string[]]> = [
  ["TA", "tamil", ["Tamil", "TAMIL", "தமிழ்", "Тамильский", "тамильская", "тамільська", "TAM"]],
  ["NE", "nepali", ["Nepali", "nepalese", "नेपाली", "Непальский", "непальська", "NEP"]],
  ["SI", "sinhala", ["Sinhala", "Sinhalese", "singhalese", "සිංහල", "Сингальский", "сингальська", "сінгальська", "сингалезский"]],
  ["KM", "khmer", ["Khmer", "cambodian", "ខ្មែរ", "Кхмерский", "кхмерська", "KHM"]],
  ["LO", "lao", ["Lao", "laotian", "ລາວ", "Лаосский", "лаоська"]],
  ["MY", "burmese", ["Burmese", "Myanmar", "မြန်မာ", "Бирманский", "бірманська", "мьянманский", "MYA"]],
  ["AM", "amharic", ["Amharic", "አማርኛ", "Амхарский", "амхарська", "AMH"]],
  ["MN", "mongolian", ["Mongolian", "Монгол", "Монгольский", "монгольська"]],
  ["GU", "gujarati", ["Gujarati", "gujrati", "ગુજરાતી", "Гуджарати", "гуджараті", "GUJ"]],
  ["TE", "telugu", ["Telugu", "telegu", "తెలుగు", "Телугу"]],
  ["MR", "marathi", ["Marathi", "मराठी", "Маратхи", "маратхі"]],
];

test("the languages added after ticket #25 are known however they are written", () => {
  for (const [code, , spellings] of NEW_LANGUAGES) {
    for (const spelling of spellings) {
      for (const [name, variant] of [[`Brand_${spelling}_3`, 3], [`${spelling} 12`, 12], [`Brand_${spelling}_17-08_2_123`, 2]] as const) {
        const found = analyzeName(name);
        assert.deepEqual([found.languageCode, found.variant], [code, variant], name);
      }
    }
  }
  assert.deepEqual([analyzeName("Tamil4.jpg").languageCode, analyzeName("Tamil4.jpg").variant], ["TA", 4]);
  assert.deepEqual([analyzeName("Brand_GUJ02").languageCode, analyzeName("Brand_GUJ02").variant], ["GU", 2]);
});

test("no two-letter code stands for the new languages, and their words stay words", () => {
  for (const code of ["TA", "NE", "KM", "LO", "MY", "MN", "GU", "TE", "MR"]) {
    assert.equal(analyzeName(`Brand_${code}_1`).languageCode, null, code);
    assert.equal(analyzeName(`Brand_${code}2`).languageCode, null, `${code}2`);
  }
  // SI was Slovenian before, and AM is Armenia's country code: neither changes.
  assert.equal(analyzeName("Brand_SI_1").languageCode, "SL");
  assert.equal(analyzeName("Brand_AM_1").languageCode, "HY");
  for (const name of ["Bono_sin_deposito_1", "Promo_mon_1", "Brand_tel_1", "Brand_mar_1", "Brand_bur_1"]) assert.equal(analyzeName(name).languageCode, null, name);
});

test("a country names the new language only when no language is written", () => {
  for (const [name, code] of [["Promo_Nepal_1", "NE"], ["Promo_Cambodia_1", "KM"], ["Promo_Laos_1", "LO"], ["Promo_Burma_1", "MY"],
    ["Promo_Ethiopia_1", "AM"], ["Promo_Mongolia_1", "MN"], ["Promo_NP_1", "NE"], ["Promo_KH_1", "KM"], ["Promo_MM_1", "MY"]] as const) {
    assert.equal(analyzeName(name).languageCode, code, name);
  }
  assert.equal(analyzeName("Promo_Nepal_Hindi_1").languageCode, "HI");
  assert.equal(analyzeName("Promo_Ethiopia_English_1").languageCode, "EN");
});

test("the BM label UA2 never makes one of the new languages Ukrainian", () => {
  for (const [code, file, [spelling]] of NEW_LANGUAGES) {
    const csv: ParsedCsv = {
      fileName: "meta.csv",
      headers: ["Ad Name", "Image File Name", "Image Hash"],
      rows: [1, 2, 3].map((n) => [`West_UA2_maxDEP_100fs_12-12_${spelling}_${n}_26289103508727${n}`, "", ""]),
      delimiter: ",", linebreak: "\r\n", hadBom: true, encoding: "utf-8", warnings: [],
    };
    const own = [3, 1, 2].map((n) => createCreativeFile(`${file}_${n}_west3cr_uniq#R{(gnfehte4erfd_41799${n}.jpg`, 100)!);
    assert.ok(own.every((creative) => creative.languageCode === code), file);
    for (const sequentialFallback of [true, false]) {
      const mappings = buildMappings(csv, [ukrainianFile(), ...own], detectColumns(csv.headers), { ...options, sequentialFallback });
      assert.deepEqual(mappings.map((mapping) => [mapping.status, mapping.file?.name.split("_").slice(0, 2).join("_")]),
        [["ready", `${file}_1`], ["ready", `${file}_2`], ["ready", `${file}_3`]], `${code} ${sequentialFallback}`);
      const alone = buildMappings(csv, [ukrainianFile()], detectColumns(csv.headers), { ...options, sequentialFallback });
      assert.ok(alone.every((mapping) => mapping.status === "missing" && mapping.file === null), `${code} alone ${sequentialFallback}`);
    }
  }
});

test("ignores dates and keeps dots inside ad names", () => {
  assert.deepEqual([analyzeName("Brand_Italian_17-08_3_123").languageCode, analyzeName("Brand_Italian_17-08_3_123").variant], ["IT", 3]);
  assert.deepEqual([analyzeName("Brand v1.2 Italian 3").languageCode, analyzeName("Brand v1.2 Italian 3").variant], ["IT", 3]);
  assert.equal(analyzeName("Brand_Italian_1-3").variant, 1);
});

test("keeps the alias table unambiguous", () => {
  const exact = new Map<string, string>();
  const stems: Array<{ stem: string; code: string }> = [];
  for (const definition of LANGUAGE_DEFINITIONS) {
    for (const raw of [...definition.aliases, ...(definition.countries ?? [])]) {
      const text = normalizeForTokens(raw.replace(/^=|\*$/g, ""));
      if (raw.endsWith("*")) {
        assert.ok([...text].length >= 4, `stem too short: ${raw}`);
        stems.push({ stem: text, code: definition.code });
        continue;
      }
      const owner = exact.get(text);
      assert.ok(!owner || owner === definition.code, `alias ${raw} belongs to ${owner} and ${definition.code}`);
      exact.set(text, definition.code);
    }
  }
  for (const a of stems) for (const b of stems) {
    if (a.code !== b.code) assert.ok(!a.stem.startsWith(b.stem), `stem ${a.stem} (${a.code}) overlaps ${b.stem} (${b.code})`);
  }
});

test("matches any word shared by an ad and a creative and gives each ad its own creative", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Ad Name", "Image File Name"],
    rows: [["Promo_бой_1_1010735508109581", ""], ["Promo_бой_2_1010735508109581", ""], ["Promo_бой_3_1010735508109581", ""]],
    delimiter: ",", linebreak: "\n", hadBom: false, encoding: "utf-8", warnings: [],
  };
  const files = ["бой_a.jpg", "бой_b.jpg", "бой_c.jpg"].map((name) => createCreativeFile(name, 1)!);
  const mappings = buildMappings(csv, files, detectColumns(csv.headers), { ...options, sequentialFallback: true });
  assert.deepEqual(mappings.map((mapping) => mapping.status), ["ready", "ready", "ready"]);
  assert.equal(new Set(mappings.map((mapping) => mapping.file?.id)).size, 3);
  assert.match(mappings[0].reason, /бой/);
  assert.equal(mappings[0].analysis.languageCode, "БОЙ");

  const strict = buildMappings(csv, files, detectColumns(csv.headers), options);
  assert.deepEqual(strict.map((mapping) => mapping.status), ["ambiguous", "ambiguous", "ambiguous"]);
  assert.match(strict[0].reason, /бой.*3/);
});

test("matches a shared word even when it is not right before the number", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Ad Name", "Image File Name"],
    rows: [["Gamboria_2_boy_1_1010735508109581", ""], ["Gamboria_2_boy_2_1010735508109581", ""], ["Gamboria_2_girl_1_1010735508109581", ""]],
    delimiter: ",", linebreak: "\n", hadBom: false, encoding: "utf-8", warnings: [],
  };
  const files = ["boy-final-2.jpg", "BOY final 1.jpg", "girl-1-copy.jpg"].map((name) => createCreativeFile(name, 1)!);
  const mappings = buildMappings(csv, files, detectColumns(csv.headers), options);
  assert.deepEqual(mappings.map((mapping) => mapping.file?.name), ["BOY final 1.jpg", "boy-final-2.jpg", "girl-1-copy.jpg"]);
});

test("uses extra shared words to choose between files of one language", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Ad Name", "Image File Name"],
    rows: [["Brand_Slovak_girl_1", ""], ["Brand_Slovak_boy_1", ""], ["Brand_Slovak_boy", ""], ["Brand_Slovak_girl", ""]],
    delimiter: ",", linebreak: "\n", hadBom: false, encoding: "utf-8", warnings: [],
  };
  const files = ["sk_boy_1.jpg", "sk_girl_1.jpg"].map((name) => createCreativeFile(name, 1)!);
  const mappings = buildMappings(csv, files, detectColumns(csv.headers), options);
  assert.deepEqual(mappings.map((mapping) => mapping.file?.name), ["sk_girl_1.jpg", "sk_boy_1.jpg", "sk_boy_1.jpg", "sk_girl_1.jpg"]);
});

test("pairs rows and files by shared words before sequential order", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Ad Name", "Image File Name"],
    rows: [["Brand_Slovak_girl_1", ""], ["Brand_Slovak_boy_2", ""]],
    delimiter: ",", linebreak: "\n", hadBom: false, encoding: "utf-8", warnings: [],
  };
  const files = ["slovak_boy.jpg", "slovak_girl.jpg"].map((name) => createCreativeFile(name, 1)!);
  const mappings = buildMappings(csv, files, detectColumns(csv.headers), { ...options, sequentialFallback: true });
  assert.deepEqual(mappings.map((mapping) => mapping.file?.name), ["slovak_girl.jpg", "slovak_boy.jpg"]);
});

test("does not give a recognised language row an unrelated file through shared words", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Ad Name", "Image File Name"],
    rows: [["Gamboria_Slovak_1", ""], ["Gamboria_Slovak_2", ""], ["Gamboria_Slovak_3", ""]],
    delimiter: ",", linebreak: "\n", hadBom: false, encoding: "utf-8", warnings: [],
  };
  const files = ["slovak_1.jpg", "slovak_2.jpg", "gamboria_logo.jpg"].map((name) => createCreativeFile(name, 1)!);
  const mappings = buildMappings(csv, files, detectColumns(csv.headers), { ...options, sequentialFallback: true });
  assert.deepEqual(mappings.map((mapping) => mapping.status), ["ready", "ready", "missing"]);
  assert.equal(mappings[2].file, null);
});

test("does not treat common structural words as arbitrary languages", () => {
  assert.equal(analyzeName("creative_4.jpg").languageCode, null);
  assert.equal(analyzeName("banner_v2.png").languageCode, null);
});

test("recognizes curated two-letter, three-letter and localized language aliases", () => {
  assert.equal(analyzeName("creative_SPA_1.jpg").languageCode, "ES");
  assert.equal(analyzeName("creative_SP_2.jpg").languageCode, "ES");
  assert.equal(analyzeName("creative_DEU_3.jpg").languageCode, "DE");
  assert.equal(analyzeName("creative_ČEŠTINA_1.jpg").languageCode, "CS");
  assert.equal(analyzeName("creative_TÜRKÇE_1.jpg").languageCode, "TR");
  assert.equal(analyzeName("creative_ΕΛΛΗΝΙΚΆ_1.jpg").languageCode, "EL");
});

test("keeps Brazilian Portuguese distinct from Portugal Portuguese", () => {
  const brazil = analyzeName("promo_PT-BR_v2.mp4");
  const portugal = analyzeName("promo_Portuguese_2.mp4");
  assert.equal(brazil.languageCode, "PT-BR");
  assert.equal(brazil.variant, 2);
  assert.equal(portugal.languageCode, "PT");
});

test("does not match a short language code inside another word", () => {
  assert.equal(analyzeName("deposit_winner_1.jpg").languageCode, null);
  assert.equal(analyzeName("credit_title_2.jpg").languageCode, null);
});

test("maps by language and variant and changes only media columns", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Campaign Name", "Ad Name", "Image Hash", "Image File Name", "Video File Name", "Body"],
    rows: [["Campaign", "Glitzbets_Italian_3_123", "oldhash", "old.jpg", "", "Text, with comma"]],
    delimiter: ",",
    linebreak: "\r\n",
    hadBom: true,
    encoding: "utf-8",
    warnings: [],
  };
  const creative = createCreativeFile("folder/unique_IT_3_a91.jpg", 100)!;
  const columns = detectColumns(csv.headers);
  const mappings = buildMappings(csv, [creative], columns, options);
  assert.equal(mappings[0].status, "ready");
  const output = createOutputRows(csv, mappings, columns, options);
  assert.deepEqual(output[0], ["Campaign", "Glitzbets_Italian_3_123", "", "unique_IT_3_a91.jpg", "", "Text, with comma"]);
  const rendered = serializeCsv(csv, output);
  assert.ok(rendered.startsWith("\ufeff"));
  assert.ok(rendered.includes('"Text, with comma"'));
});

test("writes the verified account-prefixed image hash into the CSV", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Ad Name", "Image Hash", "Image File Name"],
    rows: [["Glitzbets_Italian_1_1330165429102103", "old", "old.jpg"]],
    delimiter: ",", linebreak: "\n", hadBom: false, encoding: "utf-8", warnings: [],
  };
  const creative = createCreativeFile("Italian_GLITZ_1.jpg", 100)!;
  const columns = detectColumns(csv.headers);
  const mappings = buildMappings(csv, [creative], columns, options);
  const output = createOutputRows(csv, mappings, columns, options, {
    [creative.id]: "1330165429102103:756cb17df20ac112cb20ce1833c61bda",
  });
  assert.equal(output[0][1], "1330165429102103:756cb17df20ac112cb20ce1833c61bda");
  assert.equal(output[0][2], "Italian_GLITZ_1.jpg");
});

test("infers one ad account ID from the terminal token in ad names", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv", headers: ["Ad Name"],
    rows: [["Glitzbets_Italian_1_1330165429102103"], ["Glitzbets_Polish_2_1330165429102103"]],
    delimiter: ",", linebreak: "\n", hadBom: false, encoding: "utf-8", warnings: [],
  };
  assert.deepEqual(inferAdAccountIds(csv, "Ad Name"), ["1330165429102103"]);
});

test("matches a ZIP image only when AdImage.name is unique", () => {
  const creative = createCreativeFile("folder/Italian_GLITZ_1.JPG", 100)!;
  const matched = matchFilesToMetaImages([creative], [
    { name: "Italian_GLITZ_1.jpg", hash: "aaa" },
    { name: "Polish_GLITZ_1.jpg", hash: "bbb" },
  ]);
  assert.equal(matched[0].status, "matched");
  assert.equal(matched[0].image?.hash, "aaa");

  const ambiguous = matchFilesToMetaImages([creative], [
    { name: "Italian_GLITZ_1.jpg", hash: "aaa" },
    { name: "Italian_GLITZ_1.JPG", hash: "ccc" },
  ]);
  assert.equal(ambiguous[0].status, "ambiguous");
  assert.equal(ambiguous[0].image, null);
});

test("matches the numeric suffix Meta appends after the image extension", () => {
  const creative = createCreativeFile("Italian_GLITZ_2_uniq_121207.jpg", 100)!;
  const matched = matchFilesToMetaImages([creative], [
    { name: "Italian_GLITZ_2_uniq_121207.jpg_105", hash: "meta-hash" },
  ]);
  assert.equal(matched[0].status, "matched");
  assert.equal(matched[0].image?.hash, "meta-hash");
  assert.match(matched[0].reason, /суффикса Meta/);
});

test("matches the exact Polish filename and random Meta suffix shown in the API log", () => {
  const creative = createCreativeFile("Polish_GLITZ_2_uniq_745759.jpg", 100)!;
  const matched = matchFilesToMetaImages([creative], [
    { name: "Polish_GLITZ_2_uniq_745759.jpg_105", hash: "bf06e2577be7a82df21ebae9a262eeb1" },
  ]);
  assert.equal(matched[0].status, "matched");
  assert.equal(matched[0].image?.hash, "bf06e2577be7a82df21ebae9a262eeb1");
});

test("normalizes invisible characters, jpeg aliases and arbitrary Meta suffix numbers", () => {
  const creative = createCreativeFile("Polish_GLITZ_2_uniq_745759.jpeg", 100)!;
  const matched = matchFilesToMetaImages([creative], [
    { name: "Polish_\u200BGLITZ_2_uniq_745759.jpg_987654", hash: "normalized" },
  ]);
  assert.equal(matched[0].status, "matched");
  assert.equal(matched[0].image?.hash, "normalized");
});

test("reports a conflict when several Meta suffix variants point to different hashes", () => {
  const creative = createCreativeFile("Italian_GLITZ_2_uniq_121207.jpg", 100)!;
  const ambiguous = matchFilesToMetaImages([creative], [
    { name: "Italian_GLITZ_2_uniq_121207.jpg_105", hash: "first" },
    { name: "Italian_GLITZ_2_uniq_121207.jpg_106", hash: "second" },
  ]);
  assert.equal(ambiguous[0].status, "ambiguous");
  assert.equal(ambiguous[0].candidates.length, 2);
});

test("does not strip numbers that are part of the filename before its extension", () => {
  const creative = createCreativeFile("Italian_GLITZ_105.jpg", 100)!;
  const matched = matchFilesToMetaImages([creative], [
    { name: "Italian_GLITZ_105.jpg_105", hash: "correct" },
    { name: "Italian_GLITZ.jpg_105", hash: "wrong" },
  ]);
  assert.equal(matched[0].status, "matched");
  assert.equal(matched[0].image?.hash, "correct");
});

test("reads every Meta pagination page and sends the token only in Authorization", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; authorization: string | null }> = [];
  const logs: unknown[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const authorization = new Headers(init?.headers).get("Authorization");
    calls.push({ url, authorization });
    const body = calls.length === 1
      ? { data: [{ name: "Italian_GLITZ_1.jpg", hash: "aaa" }], paging: { next: "https://graph.facebook.com/v26.0/next-page?after=cursor&access_token=secret-token" } }
      : { data: [{ name: "Polish_GLITZ_1.jpg", hash: "bbb" }] };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const images = await fetchAllAdImages({ accountId: "1330165429102103", token: "secret-token", onLog: (entry) => logs.push(entry) });
    assert.equal(images.length, 2);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].authorization, "Bearer secret-token");
    assert.equal(calls[0].url.includes("secret-token"), false);
    assert.equal(calls[1].url.includes("secret-token"), false);
    assert.equal(logs.length, 2);
    assert.equal(JSON.stringify(logs).includes("secret-token"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("uploads an image as multipart data and returns the Meta Image Hash", async () => {
  const originalFetch = globalThis.fetch;
  const logs: unknown[] = [];
  let capturedUrl = "";
  let capturedAuthorization: string | null = null;
  let capturedBody: FormData | null = null;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedAuthorization = new Headers(init?.headers).get("Authorization");
    capturedBody = init?.body as FormData;
    return new Response(JSON.stringify({ images: { "creative.jpg": { hash: "uploaded-hash", name: "creative.jpg" } } }), { status: 200 });
  }) as typeof fetch;
  try {
    const file = new File([new Uint8Array([1, 2, 3])], "creative.jpg", { type: "image/jpeg" });
    const image = await uploadAdImage({ accountId: "act_1330165429102103", token: "secret-token", file, onLog: (entry) => logs.push(entry) });
    assert.equal(image.hash, "uploaded-hash");
    assert.equal(capturedUrl, "https://graph.facebook.com/v26.0/act_1330165429102103/adimages");
    assert.equal(capturedAuthorization, "Bearer secret-token");
    const multipart = capturedBody as unknown as FormData;
    assert.equal(multipart.get("filename") instanceof File, true);
    assert.equal((multipart.get("filename") as File).name, "creative.jpg");
    assert.equal(JSON.stringify(logs).includes("secret-token"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("extracts only the act parameter from an Ads Manager URL", () => {
  const url = "https://adsmanager.facebook.com/adsmanager/manage/campaigns?global_scope_id=415037337992011&business_id=415037337992011&act=1763452808338012&nav_entry_point=am_global_scope_selector";
  assert.equal(extractAdAccountId(url), "1763452808338012");
  assert.equal(extractAdAccountId("act_1763452808338012"), "1763452808338012");
  assert.equal(extractAdAccountId("1763452808338012"), "1763452808338012");
  assert.equal(extractAdAccountId("business_id=415037337992011"), "");
});

test("checks ad account access before upload and explains an inaccessible account", async () => {
  const originalFetch = globalThis.fetch;
  const logs: unknown[] = [];
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(JSON.stringify({
      error: {
        message: "Unsupported post request. Object with ID does not exist or is missing permissions.",
        type: "GraphMethodException",
        code: 100,
        error_subcode: 33,
      },
    }), { status: 400, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    await assert.rejects(
      verifyAdAccountAccess({ accountId: "415037337992011", token: "secret-token", onLog: (entry) => logs.push(entry) }),
      /Токен не имеет доступа.*act_415037337992011.*неверный ID/,
    );
    assert.equal(calls, 1);
    assert.equal(logs.length, 1);
    assert.equal(JSON.stringify(logs).includes("secret-token"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("limits parallel Meta uploads to the configured concurrency", async () => {
  let active = 0;
  let maximum = 0;
  const completed: number[] = [];
  await runWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (item) => {
    active += 1;
    maximum = Math.max(maximum, active);
    await new Promise((resolve) => setTimeout(resolve, 2));
    completed.push(item);
    active -= 1;
  });
  assert.equal(maximum, 3);
  assert.deepEqual([...completed].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7]);
});

test("refuses to guess when two files have the same matching key", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Ad Name", "Image File Name"],
    rows: [["Ad_Spanish_1", ""]],
    delimiter: ",",
    linebreak: "\n",
    hadBom: false,
    encoding: "utf-8",
    warnings: [],
  };
  const files = [createCreativeFile("ES_1_a.jpg", 1)!, createCreativeFile("ES_1_b.jpg", 1)!];
  const mappings = buildMappings(csv, files, detectColumns(csv.headers), options);
  assert.equal(mappings[0].status, "ambiguous");
  assert.equal(mappings[0].file, null);
});

test("automatically uses the only remaining language file when its variant number is absent", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Ad Name", "Image File Name"],
    rows: [
      ["Gamboria_Slovenian_1_1010735508109581", ""],
      ["Gamboria_Slovenian_2_1010735508109581", ""],
      ["Gamboria_Slovenian_3_1010735508109581", ""],
    ],
    delimiter: ",", linebreak: "\n", hadBom: false, encoding: "utf-8", warnings: [],
  };
  const files = [
    createCreativeFile("slovenian__uniq_213308.jpg", 1)!,
    createCreativeFile("slovenian_2_uniq_231469.jpg", 1)!,
    createCreativeFile("slovenian_3_uniq_980977.jpg", 1)!,
  ];
  const mappings = buildMappings(csv, files, detectColumns(csv.headers), { ...options, sequentialFallback: true });
  assert.deepEqual(mappings.map((mapping) => mapping.status), ["ready", "ready", "ready"]);
  assert.equal(mappings[0].file?.name, "slovenian__uniq_213308.jpg");
});

test("maps the exact Slovenian and Swedish names from the uploaded campaign and ZIP", () => {
  const csv: ParsedCsv = {
    fileName: "export_20260817_2340.csv",
    headers: ["Ad Name", "Image File Name"],
    rows: [
      ["Gambloria_2_10-08_pur150_Slovene_3_1010735508109581", ""],
      ["Gambloria_2_10-08_pur150_Slovenian_2_1010735508109581", ""],
      ["Gambloria_2_10-08_Slovenian_1_1010735508109581", ""],
      ["Gambloria_2_10-08_pur150_Swedish_1_1010735508109581", ""],
      ["Gambloria_2_10-08_pur150_Swedish_2_1010735508109581", ""],
      ["Gambloria_2_10-08_pur150_Swedish_3_1010735508109581", ""],
    ],
    delimiter: "\t", linebreak: "\r\n", hadBom: true, encoding: "utf-16le", warnings: [],
  };
  const files = [
    "slovenian__uniq_469782.jpg", "slovenian_2_uniq_283831.jpg", "slovenian_3_uniq_833759.jpg",
    "swedish_1_uniq_680302.jpg", "swedish_2_uniq_772541.jpg", "swedish_3_uniq_308456.jpg",
  ].map((name) => createCreativeFile(name, 1)!);
  const mappings = buildMappings(csv, files, detectColumns(csv.headers), { ...options, sequentialFallback: true });
  assert.deepEqual(mappings.map((mapping) => mapping.status), ["ready", "ready", "ready", "ready", "ready", "ready"]);
  assert.equal(mappings[2].file?.name, "slovenian__uniq_469782.jpg");
  assert.deepEqual(mappings.slice(3).map((mapping) => mapping.analysis.languageCode), ["SV", "SV", "SV"]);
});

test("uses a unique missing-number leftover even when sequential fallback is disabled", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv", headers: ["Ad Name", "Image File Name"],
    rows: [["Ad_Slovenian_1", ""], ["Ad_Slovenian_2", ""], ["Ad_Slovenian_3", ""]],
    delimiter: ",", linebreak: "\n", hadBom: false, encoding: "utf-8", warnings: [],
  };
  const files = [
    createCreativeFile("slovenian__uniq_469782.jpg", 1)!,
    createCreativeFile("slovenian_2_uniq_283831.jpg", 1)!,
    createCreativeFile("slovenian_3_uniq_833759.jpg", 1)!,
  ];
  const mappings = buildMappings(csv, files, detectColumns(csv.headers), options);
  assert.deepEqual(mappings.map((mapping) => mapping.status), ["ready", "ready", "ready"]);
  assert.equal(mappings[0].file?.name, "slovenian__uniq_469782.jpg");
});

test("sequential fallback is deterministic for equal no-number groups and rejects explicit conflicts", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Ad Name", "Image File Name"],
    rows: [["Ad_Swedish", ""], ["Ad_SV", ""]],
    delimiter: ",", linebreak: "\n", hadBom: false, encoding: "utf-8", warnings: [],
  };
  const files = [createCreativeFile("swedish_beta.jpg", 1)!, createCreativeFile("swedish_alpha.jpg", 1)!];
  const mappings = buildMappings(csv, files, detectColumns(csv.headers), { ...options, sequentialFallback: true });
  assert.deepEqual(mappings.map((mapping) => mapping.file?.name), ["swedish_alpha.jpg", "swedish_beta.jpg"]);

  const conflictCsv = { ...csv, rows: [["Ad_Swedish_1", ""]] };
  const conflict = buildMappings(conflictCsv, [createCreativeFile("swedish_2.jpg", 1)!], detectColumns(csv.headers), { ...options, sequentialFallback: true });
  assert.equal(conflict[0].status, "missing");
  assert.equal(conflict[0].file, null);
});

test("assigns unnumbered creatives when a language has more files than ads", () => {
  const ad = (language: string, variant: number) => [`Zeppelin_USA_25_09_Reg_100FS_[Multy]_${language}_${variant}_2585637576863981`, ""];
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Ad Name", "Image File Name"],
    rows: [ad("Luxembourgish", 2), ad("Luxembourgish", 3), ad("Luxembourgish", 1), ad("Norwegian", 1), ad("Portuguese", 1), ad("Portuguese", 3), ad("Portuguese", 2)],
    delimiter: ",", linebreak: "\n", hadBom: false, encoding: "utf-8", warnings: [],
  };
  const files = [
    "Luxembourgish_uniq_479439.jpg", "Luxembourgish_uniq_977507.jpg", "Luxembourgish_uniq_120001.jpg",
    "Norwegian_uniq_106547.jpg", "Norwegian_uniq_382435.jpg", "Norwegian_uniq_937150.jpg",
    "Portuguese_uniq_111111.jpg", "Portuguese_uniq_222222.jpg", "Portuguese_uniq_333333.jpg",
  ].map((name) => createCreativeFile(name, 1)!);
  const mappings = buildMappings(csv, files, detectColumns(csv.headers), { ...options, sequentialFallback: true });
  assert.deepEqual(mappings.map((mapping) => mapping.status), Array(7).fill("ready"));
  assert.equal(mappings[3].analysis.languageCode, "NO");
  assert.equal(mappings[3].file?.name, "Norwegian_uniq_106547.jpg");
  assert.match(mappings[3].reason, /файлов больше, чем объявлений/);
  // Groups with equal counts keep the previous sheet-order assignment.
  assert.deepEqual(mappings.slice(0, 3).map((mapping) => mapping.file?.name), ["Luxembourgish_uniq_120001.jpg", "Luxembourgish_uniq_479439.jpg", "Luxembourgish_uniq_977507.jpg"]);
});

test("gives the same ad repeated in several ad sets the same creative", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Ad Name", "Image File Name"],
    rows: [1, 2, 3, 1, 2, 3].map((variant) => [`Brand_Norwegian_${variant}_1010735508109581`, ""]),
    delimiter: ",", linebreak: "\n", hadBom: false, encoding: "utf-8", warnings: [],
  };
  const files = ["norwegian_uniq_z.jpg", "norwegian_uniq_x.jpg", "norwegian_uniq_y.jpg"].map((name) => createCreativeFile(name, 1)!);
  assert.deepEqual(files.map((file) => file.variant), [null, null, null]);
  const mappings = buildMappings(csv, files, detectColumns(csv.headers), { ...options, sequentialFallback: true });
  const names = mappings.map((mapping) => mapping.file?.name);
  assert.deepEqual(names.slice(0, 3), ["norwegian_uniq_x.jpg", "norwegian_uniq_y.jpg", "norwegian_uniq_z.jpg"]);
  assert.deepEqual(names.slice(3), names.slice(0, 3));
});

test("leaves ads without a creative for manual choice when files run out", () => {
  const csv: ParsedCsv = {
    fileName: "meta.csv",
    headers: ["Ad Name", "Image File Name"],
    rows: [1, 2, 3].map((variant) => [`Brand_Norwegian_${variant}_1010735508109581`, ""]),
    delimiter: ",", linebreak: "\n", hadBom: false, encoding: "utf-8", warnings: [],
  };
  const files = ["norwegian_uniq_a.jpg", "norwegian_uniq_b.jpg"].map((name) => createCreativeFile(name, 1)!);
  const mappings = buildMappings(csv, files, detectColumns(csv.headers), { ...options, sequentialFallback: true });
  assert.deepEqual(mappings.map((mapping) => mapping.status), ["ready", "ready", "missing"]);
  assert.notEqual(mappings[0].file?.id, mappings[1].file?.id);
});

test("builds a Meta import kit with a flat image ZIP and raw videos", async () => {
  const source = new JSZip();
  source.file("nested/Italian_GLITZ_1.jpg", new Uint8Array([1, 2, 3]));
  source.file("nested/Spanish_GLITZ_2.mp4", new Uint8Array([4, 5, 6]));
  const sourceBytes = await source.generateAsync({ type: "uint8array" });
  const image = createCreativeFile("nested/Italian_GLITZ_1.jpg", 3)!;
  const video = createCreativeFile("nested/Spanish_GLITZ_2.mp4", 3)!;

  const kit = await createMetaImportKit({
    sourceZip: sourceBytes.buffer as ArrayBuffer,
    csvContent: "Ad Name,Image File Name\r\nAd_Italian_1,Italian_GLITZ_1.jpg",
    csvFileName: "campaign_with_creatives.csv",
    sourceCsvFileName: "campaign.csv",
    creatives: [image, video, image],
  });

  assert.equal(kit.fileName, metaImportKitFileName("campaign.csv"));
  assert.equal(kit.imageCount, 1);
  assert.equal(kit.videoCount, 1);
  const outer = await JSZip.loadAsync(kit.bytes);
  assert.ok(outer.file("01_campaign_with_creatives.csv"));
  assert.ok(outer.file("README_RU.txt"));
  assert.ok(outer.file("03_videos_for_Meta/Spanish_GLITZ_2.mp4"));
  const imageZipBytes = await outer.file("02_images_for_Meta.zip")!.async("uint8array");
  const images = await JSZip.loadAsync(imageZipBytes);
  assert.ok(images.file("Italian_GLITZ_1.jpg"));
  assert.equal(images.file("nested/Italian_GLITZ_1.jpg"), null);
});

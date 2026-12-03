import assert from "node:assert/strict";
import test from "node:test";
import { analyzeName, buildMappings, createCreativeFile, detectColumns, type CreativeFile, type MappingOptions, type ParsedCsv } from "../app/lib/mapper.ts";
import { COUNTRY_NAME_TRAPS, COUNTRY_TRAPS, countryCopyCodes, NAMING_EXAMPLES, NAMING_MISTAKES } from "../app/lib/naming-examples.ts";

// The naming cheat-sheet promises a buyer that each example works: the promise is kept here through the real matching,
// in both positions of the page's «Последовательное распределение» switch.
const modes: MappingOptions[] = [true, false].map((sequentialFallback) => ({ sequentialFallback, clearImageHash: true, clearOtherMedia: true, overwriteExisting: true }));
const headers = ["Ad Name", "Image File Name", "Image Hash", "Video File Name"];
const sheet = (ads: string[]): ParsedCsv => ({ fileName: "meta.csv", headers, rows: ads.map((ad) => [ad, "", "", ""]), delimiter: ",", linebreak: "\r\n", hadBom: true, encoding: "utf-8", warnings: [] });
const files = (names: string[]) => names.map((name) => createCreativeFile(name, 100) as CreativeFile);

test("there are about ten examples, in different languages and formats", () => {
  assert.ok(NAMING_EXAMPLES.length >= 10);
  assert.equal(new Set(NAMING_EXAMPLES.map((example) => example.rule)).size, NAMING_EXAMPLES.length);
  const languages = NAMING_EXAMPLES.map((example) => example.language).filter(Boolean);
  assert.equal(new Set(languages).size, languages.length);
});

test("every example's ad gets its own file, alone", () => {
  for (const options of modes) for (const example of NAMING_EXAMPLES) {
    const [mapping] = buildMappings(sheet([example.ad]), files([example.file]), detectColumns(headers), options);
    assert.equal(mapping.status, "ready", `${example.ad} ↔ ${example.file}: ${mapping.reason}`);
    assert.equal(mapping.file?.name, example.file);
    if (example.language) assert.equal(mapping.analysis.languageCode, example.language, example.ad);
  }
});

test("every example's ad gets its own file in one batch, as a buyer would load them", () => {
  for (const options of modes) {
    const mappings = buildMappings(sheet(NAMING_EXAMPLES.map((example) => example.ad)), files(NAMING_EXAMPLES.map((example) => example.file)), detectColumns(headers), options);
    mappings.forEach((mapping, index) => {
      assert.equal(mapping.status, "ready", `${mapping.sourceName}: ${mapping.reason}`);
      assert.equal(mapping.file?.name, NAMING_EXAMPLES[index].file, mapping.sourceName);
    });
  }
});

test("each mistake fails the way the cheat-sheet says, and its fix mends it", () => {
  for (const options of modes) for (const mistake of NAMING_MISTAKES) {
    const columns = detectColumns(headers);
    if (mistake.kind === "same-name") {
      // The page refuses two files of one name (case aside) before matching anything.
      const names = files(mistake.files).map((file) => file.name.toLocaleLowerCase());
      assert.notEqual(new Set(names).size, names.length);
      const mended = files([mistake.files[0], mistake.fix]);
      assert.equal(new Set(mended.map((file) => file.name.toLocaleLowerCase())).size, 2);
      const [mapping] = buildMappings(sheet([mistake.ad]), mended, columns, options);
      assert.equal(mapping.file?.path, mistake.fix);
      continue;
    }
    if (mistake.kind === "country-copies") {
      // Three files for one German ad: the row stops at «Подходят несколько файлов» in both positions of the switch -- the
      // sequential assignment must not quietly take the Austrian one -- and the naming card can name the countries.
      const [broken] = buildMappings(sheet([mistake.ad]), files(mistake.files), columns, options);
      assert.equal(broken.status, "ambiguous", `${broken.status} ${broken.reason}`);
      assert.deepEqual(countryCopyCodes(broken.candidates.map((file) => file.path)), ["AT", "CH", "DE"]);
      // The owner's case: three German ads, nine creatives by country.
      const ads = [1, 2, 3].map((n) => mistake.ad.replace(/_1$/, `_${n}`));
      const nine = ["AT", "CH", "DE"].flatMap((country) => [1, 2, 3].map((n) => `German_${country}_${n}.png`));
      const rows = buildMappings(sheet(ads), files(nine), columns, options);
      for (const row of rows) {
        assert.equal(row.status, "ambiguous", `${row.sourceName}: ${row.status} ${row.reason}`);
        assert.deepEqual(countryCopyCodes(row.candidates.map((file) => file.path)), ["AT", "CH", "DE"], row.sourceName);
      }
      const [mended] = buildMappings(sheet([mistake.ad]), files([mistake.fix]), columns, options);
      assert.equal(mended.status, "ready");
      assert.equal(mended.reason, "Язык и вариант совпали");
      continue;
    }
    const [broken] = buildMappings(sheet([mistake.ad]), files(mistake.files), columns, options);
    assert.equal(broken.file, null, `${mistake.kind}: ${broken.status} ${broken.reason}`);
    assert.equal(broken.status, mistake.kind === "no-language" ? "no-language" : mistake.kind === "two-languages" ? "ambiguous" : "missing", mistake.kind);
    const [mended] = mistake.kind === "no-file"
      ? buildMappings(sheet([mistake.ad]), files([...mistake.files, mistake.fix]), columns, options)
      : buildMappings(sheet([mistake.fix]), files(mistake.files), columns, options);
    assert.equal(mended.status, "ready", `${mistake.kind} mended: ${mended.reason}`);
  }
});

test("a country code never gives the creative's language, the language written instead does", () => {
  // Owner 03.12: AT, CH and DE are one language, German; UK is Ukrainian, AR Arabic, CY Welsh -- not Britain, Argentina, Cyprus.
  for (const trap of COUNTRY_TRAPS) {
    assert.notEqual(analyzeName(`Goldbet_23_09_Reg_${trap.code}_1`).languageCode, trap.language, trap.code);
    assert.equal(analyzeName(`Goldbet_23_09_Reg_${trap.write}_1`).languageCode, trap.language, trap.write);
    assert.equal(analyzeName(`Goldbet_23_09_Reg_${trap.language}_1`).languageCode, trap.language, trap.language);
  }
  // Whole names too: "в названиях вообще даже длинных".
  for (const country of COUNTRY_NAME_TRAPS) assert.equal(analyzeName(`Goldbet_23_09_Reg_${country}_1`).languageCode, null, country);
});

test("creatives made per country are told apart from other look-alike files", () => {
  assert.deepEqual(countryCopyCodes(["German_AT_1.png", "German_CH_1.png", "German_DE_1.png"]), ["AT", "CH", "DE"]);
  assert.deepEqual(countryCopyCodes(["at/German_1.png", "ch/German_1.png"]), ["at", "ch"]);
  assert.deepEqual(countryCopyCodes(["German_Austria_1.png", "German_Switzerland_1.png", "German_Germany_1.png"]), ["Austria", "Switzerland", "Germany"]);
  assert.deepEqual(countryCopyCodes(["English_UK_2.jpg", "English_US_2.jpg"]), ["UK", "US"]);
  // Not countries, or not alike but for one word: someone else's trouble, the card stays general.
  assert.equal(countryCopyCodes(["boy/Czech_1.png", "girl/Czech_1.png"]), null);
  assert.equal(countryCopyCodes(["Czech_1_HD.png", "Czech_1_FB.png"]), null);
  assert.equal(countryCopyCodes(["German_1.png", "German_AT_1.png"]), null);
  assert.equal(countryCopyCodes(["German_AT_1.png", "German_CH_2.png"]), null);
  assert.equal(countryCopyCodes(["German_AT_1.png"]), null);
});

test("a word of the buyer's own meets itself whether the batch or the name alone found it", () => {
  // girl_2.png read alone is ~girl:2; the ad's marker is found by the batch. Before 03.12 the file said GIRL and never met it.
  for (const options of modes) {
    const ads = ["Goldbet_05_11_Reg_Girl_1", "Goldbet_05_11_Reg_Girl_2", "Goldbet_05_11_Reg_Boy_1"];
    const mappings = buildMappings(sheet(ads), files(["girl_1.png", "girl_2.png", "boy_1.png"]), detectColumns(headers), options);
    assert.deepEqual(mappings.map((mapping) => mapping.file?.name), ["girl_1.png", "girl_2.png", "boy_1.png"]);
    // Most ads say girl, so the batch cannot use it as a marker: both sides then fall back to "word + number" alike.
    const many = buildMappings(sheet(["Brand_Girl_1", "Brand_Girl_2", "Brand_Girl_3"]), files(["girl_1.png", "boy_1.png", "boy_2.png"]), detectColumns(headers), options);
    assert.equal(many[0].file?.name, "girl_1.png");
  }
});

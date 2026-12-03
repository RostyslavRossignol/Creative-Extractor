import assert from "node:assert/strict";
import test from "node:test";
import { buildMappings, createCreativeFile, detectColumns, type CreativeFile, type ParsedCsv } from "../app/lib/mapper.ts";

// What the cheat-sheet's «Ещё в этой версии» card promises on this page only (the service's older copy does not read these):
// a number glued to the language, dates that are not numbers, and a country standing in for a missing language.
const headers = ["Ad Name", "Image File Name", "Image Hash", "Video File Name"];
const sheet = (ad: string): ParsedCsv => ({ fileName: "meta.csv", headers, rows: [[ad, "", "", ""]], delimiter: ",", linebreak: "\r\n", hadBom: true, encoding: "utf-8", warnings: [] });

test("glued numbers, dates and countries pair as the cheat-sheet says", () => {
  const pairs: [string, string][] = [
    ["Goldbet_Reg_Slovak2", "SK_2.png"],
    ["Goldbet_Reg_SK01", "slovak_1.jpg"],
    ["Goldbet_Czech_23.09_1", "Czech_1.png"],
    ["Goldbet_Czech_2026-09-23_v2", "Czech_2.png"],
    ["Goldbet_Reg_Brazil_1", "PT-BR_1.png"],
  ];
  for (const sequentialFallback of [true, false]) for (const [ad, file] of pairs) {
    const [mapping] = buildMappings(sheet(ad), [createCreativeFile(file, 1) as CreativeFile], detectColumns(headers), { sequentialFallback, clearImageHash: true, clearOtherMedia: true, overwriteExisting: true });
    assert.equal(mapping.status, "ready", `${ad} ↔ ${file}: ${mapping.reason}`);
  }
});

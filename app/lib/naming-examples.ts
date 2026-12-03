/**
 * The naming cheat-sheet's examples: "Не работает экстрактор? Проверь название неймингов … какие примеры нейминга объявления
 * и нейминга креатива, чтобы прям вот классно соответствовало … штук 10 примеров разных … разные языки показывать" (owner,
 * 03.12). Every pair below is matched "ready" by buildMappings in the tests, one by one and all in one batch, so a buyer who
 * copies an example copies something that works; every mistake is shown failing the way the page says it does.
 *
 * The same file lives in both copies of the extractor (the standalone repo's app/lib and the service's features/extractor/lib):
 * change both together. Data, and one small reader that spots creatives made per country; the page writes the words.
 */

/** Which format an example shows; the page names it in the buyer's language. */
export type NamingRule =
  | "english" | "code" | "native" | "russian" | "ukrainian" | "prefix" | "regional"
  | "before" | "marks" | "script" | "single" | "word";

/** `language` is the code the extractor reads from both names; empty for a word of the buyer's own. */
export type NamingExample = { rule: NamingRule; language: string; ad: string; file: string };

export const NAMING_EXAMPLES: NamingExample[] = [
  { rule: "english", language: "CS", ad: "Goldbet_23_09_Reg_30EUR_short_[Multy]_Czech_1", file: "Czech_1.png" },
  { rule: "code", language: "SK", ad: "Goldbet_23_09_Reg_30EUR_short_[Multy]_SK_2", file: "slovak_2.jpg" },
  { rule: "native", language: "DE", ad: "Spinmama_01_10_Dep_FTD_Deutsch_3", file: "German_3.png" },
  { rule: "russian", language: "PL", ad: "Vavada_15_10_Reg_Polish_01", file: "польский_1.jpg" },
  { rule: "ukrainian", language: "UK", ad: "Vavada_15_10_Reg_Ukrainian_v2", file: "українська_2.png" },
  { rule: "prefix", language: "IT", ad: "Goldbet_20_10_Reg_Italian_cr3", file: "IT_3.jpg" },
  { rule: "regional", language: "PT-BR", ad: "Betano_02_11_Reg_Brazilian_Portuguese_1", file: "PT-BR_1.png" },
  { rule: "before", language: "HU", ad: "Goldbet_02_11_Reg_1_Hungarian", file: "HU_1.jpg" },
  { rule: "marks", language: "FR", ad: "Goldbet 05.11 Reg French 02", file: "Français 2.png" },
  { rule: "script", language: "EL", ad: "Goldbet_05_11_Reg_Greek_1", file: "Ελληνικά_1.png" },
  { rule: "single", language: "SV", ad: "Goldbet_05_11_Reg_Swedish", file: "SV.png" },
  { rule: "word", language: "", ad: "Goldbet_05_11_Reg_Girl_2", file: "girl_2.png" },
];

/**
 * What stops the finished file. The first three are errors of the matching table (buildMappings leaves the row without a
 * file); `country-copies` is a creative made per country where one per language was wanted, so every ad of the language
 * has several files; `same-name` is the archive check: two files of one name in different folders, which the page refuses
 * outright. `fix` is the name that mends it: the ad's for the first two, the file's for the rest.
 */
export type NamingMistakeKind = "no-language" | "two-languages" | "no-file" | "country-copies" | "same-name";
export type NamingMistake = { kind: NamingMistakeKind; ad: string; files: string[]; fix: string };

export const NAMING_MISTAKES: NamingMistake[] = [
  { kind: "no-language", ad: "Goldbet_Reg_30EUR_short_[Multy]", files: ["Czech_1.png"], fix: "Goldbet_Reg_30EUR_short_[Multy]_Czech_1" },
  { kind: "two-languages", ad: "Goldbet_IT_ES_1", files: ["Italian_1.png", "Spanish_1.png"], fix: "Goldbet_Italian_1" },
  { kind: "no-file", ad: "Goldbet_Reg_Czech_3", files: ["Czech_1.png", "Czech_2.png"], fix: "Czech_3.png" },
  { kind: "country-copies", ad: "Goldbet_23_09_Reg_German_1", files: ["German_AT_1.png", "German_CH_1.png", "German_DE_1.png"], fix: "German_1.png" },
  { kind: "same-name", ad: "Goldbet_Reg_Czech_2", files: ["boy/Czech_1.png", "girl/Czech_1.png"], fix: "girl/Czech_2.png" },
];

/**
 * The language, not the country (owner 03.12): "не путали название страны и языка … вставлял AT, то есть Австрия, DE
 * Германия … и Швейцария … на самом деле там один язык немецкий … объявление три на немецком, а креативов … девять". A name
 * carries the language the creative is made in; the geo belongs to the ad set. Each trap is a country code buyers write
 * where the language belongs: on its own it never gives the creative's language (the tests prove it in both copies), and
 * `write` does. `country` is the ISO region the page names in the reader's language.
 */
export type CountryTrap = { code: string; country: string; language: string; write: string };

export const COUNTRY_TRAPS: CountryTrap[] = [
  { code: "AT", country: "AT", language: "DE", write: "German" },
  { code: "CH", country: "CH", language: "DE", write: "German" },
  { code: "UK", country: "GB", language: "EN", write: "English" },
  { code: "AR", country: "AR", language: "ES", write: "Spanish" },
  { code: "CA", country: "CA", language: "FR", write: "French" },
  { code: "BE", country: "BE", language: "FR", write: "French" },
  { code: "CY", country: "CY", language: "EL", write: "Greek" },
];

/** Whole country names written for the language: none of them gives one (the tests prove it in both copies). */
export const COUNTRY_NAME_TRAPS = ["Austria", "Switzerland", "Belgium", "Canada", "Argentina", "Cyprus"];

let regionNames: Map<string, string> | null = null;

/** A two-letter country code (AT, CH, UK) or a one-word English country name (Austria), as the ISO regions know it. */
function isCountry(token: string): boolean {
  const upper = token.toUpperCase();
  if (typeof Intl === "undefined" || typeof Intl.DisplayNames !== "function") return /^[A-Z]{2}$/.test(upper);
  const regions = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
  if (/^[A-Z]{2}$/.test(upper)) return Boolean(regions.of(upper));
  if (!regionNames) {
    regionNames = new Map();
    for (let first = 65; first <= 90; first += 1) for (let second = 65; second <= 90; second += 1) {
      const code = String.fromCharCode(first, second);
      const name = regions.of(code);
      if (name && /^\p{L}+$/u.test(name)) regionNames.set(name.toLowerCase(), code);
    }
  }
  return regionNames.has(token.toLowerCase());
}

/**
 * Creatives made per country for one ad — the owner's case: German_AT_1, German_CH_1 and German_DE_1 for German_1, or
 * AT/German_1.png and CH/German_1.png. The paths are alike but for one word, and that word is a country in each: the
 * countries are returned as written, so the page can say «AT, CH, DE — это страны». Null when the files differ otherwise.
 */
export function countryCopyCodes(paths: string[]): string[] | null {
  if (paths.length < 2) return null;
  const words = paths.map((path) => path.replace(/\.[^./\\]+$/, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  if (words.some((list) => list.length !== words[0].length)) return null;
  const differing = words[0].map((_, index) => index).filter((index) => new Set(words.map((list) => list[index].toLowerCase())).size > 1);
  if (differing.length !== 1) return null;
  const countries = words.map((list) => list[differing[0]]);
  return countries.every(isCountry) ? countries : null;
}

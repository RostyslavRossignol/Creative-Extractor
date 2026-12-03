/**
 * The naming cheat-sheet's examples: "Не работает экстрактор? Проверь название неймингов … какие примеры нейминга объявления
 * и нейминга креатива, чтобы прям вот классно соответствовало … штук 10 примеров разных … разные языки показывать" (owner,
 * 03.12). Every pair below is matched "ready" by buildMappings in the tests, one by one and all in one batch, so a buyer who
 * copies an example copies something that works; every mistake is shown failing the way the page says it does.
 *
 * The same file lives in both copies of the extractor (the standalone repo's app/lib and the service's features/extractor/lib):
 * change both together. Only data here: the page writes the words around it.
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
 * file); `same-name` is the archive check: two files of one name in different folders, which the page refuses outright.
 * `fix` is the name that mends it: the ad's for the first two, the file's for the last two.
 */
export type NamingMistakeKind = "no-language" | "two-languages" | "no-file" | "same-name";
export type NamingMistake = { kind: NamingMistakeKind; ad: string; files: string[]; fix: string };

export const NAMING_MISTAKES: NamingMistake[] = [
  { kind: "no-language", ad: "Goldbet_Reg_30EUR_short_[Multy]", files: ["Czech_1.png"], fix: "Goldbet_Reg_30EUR_short_[Multy]_Czech_1" },
  { kind: "two-languages", ad: "Goldbet_IT_ES_1", files: ["Italian_1.png", "Spanish_1.png"], fix: "Goldbet_Italian_1" },
  { kind: "no-file", ad: "Goldbet_Reg_Czech_3", files: ["Czech_1.png", "Czech_2.png"], fix: "Czech_3.png" },
  { kind: "same-name", ad: "Goldbet_Reg_Czech_2", files: ["boy/Czech_1.png", "girl/Czech_1.png"], fix: "girl/Czech_2.png" },
];

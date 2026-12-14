"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ArrowRight, Check, CheckCircle2, Copy, FileSearch, Globe, Languages, ListChecks, Search, Tags, X, XCircle } from "lucide-react";
import { analyzeName, buildMappings, createCreativeFile, detectColumns, LANGUAGE_DEFINITIONS, type NameAnalysis, type RowMapping } from "./lib/mapper";
import { COUNTRY_NAME_TRAPS, COUNTRY_TRAPS, countryCopyCodes, NAMING_EXAMPLES, NAMING_MISTAKES, type NamingMistakeKind, type NamingRule } from "./lib/naming-examples";

// The page is in Russian: the service's copy (features/extractor/NamingHelp.tsx) takes the same words from its messages in
// three languages. Keep the two components alike.
const RU = {
  "pxNothingFound": "Ничего не найдено",
  "nhCardBadge": "Шпаргалка",
  "nhCardTitle": "Какие нейминги использовать в объявлении и в названии креатива",
  "nhCardButton": "Форматы и примеры",
  "nhAlertBadge": "Нужна проверка",
  "nhAlertTitle": "Не работает экстрактор? Проверьте нейминги",
  "nhAlertButton": "Проверить нейминги",
  "nhKicker": "Шпаргалка по неймингам",
  "nhTitle": "Как назвать объявление и креатив, чтобы они нашли друг друга",
  "nhClose": "Закрыть шпаргалку",
  "nhDone": "Понятно",
  "nhAdLabel": "Название объявления (Ad Name)",
  "nhFileLabel": "Файл креатива в ZIP",
  "nhFormulaAny": "Бренд_дата_оффер_…_",
  "nhMainText": "Главное правило: в конце названия объявления — язык и номер варианта, в имени файла креатива — тот же язык и тот же номер. Всё, что стоит перед языком (бренд, дата, оффер, ID, [Multy]), экстрактор пропускает.",
  "nhFormats": "Форматы, которые понимает экстрактор",
  "nhFmtLanguage": "Язык — как удобно",
  "nhFmtLanguageText": "Код (CS, CZ), по-английски (Czech), на самом языке (Čeština), по-русски (Чешский) или по-украински (Чеська). В объявлении и в файле можно по-разному: SK_2 ↔ slovak_2.jpg.",
  "nhFmtNumber": "Номер варианта",
  "nhFmtNumberText": "1, 01, v1, ver1, cr1, creo1, creative1, ad1 — от 1 до 999. Сразу после языка (можно через одно-два слова) или прямо перед ним: 1_Hungarian.",
  "nhFmtSingle": "Один креатив на язык",
  "nhFmtSingleText": "Номер можно не писать: …_Swedish ↔ SV.png. Если креативов языка несколько, номер нужен и в объявлении, и в файле.",
  "nhFmtWord": "Своё слово вместо языка",
  "nhFmtWordText": "Одно и то же слово с тем же номером в объявлении и в файле: …_Girl_2 ↔ girl_2.png. Служебные слова (creative, banner, image, video, final, copy, new, promo, ad) меткой не считаются.",
  "nhFmtFree": "Остальное не мешает",
  "nhFmtFreeText": "Регистр, разделители (_ - пробел точка), диакритика (Français = francais), бренд, дата, оффер и ID в начале названия.",
  "nhFmtFiles": "Файлы",
  "nhFmtFilesText": "PNG или JPG в ZIP-архиве, папки внутри не мешают. Имена файлов не должны повторяться — даже в разных папках.",
  "nhExamples": "Примеры, которые точно сработают ({0})",
  "nhExamplesNote": "Каждый пример проверен настоящей логикой экстрактора — и по одному, и все вместе в одной загрузке. Скопируйте подходящий и подставьте свой бренд и оффер.",
  "nhCopy": "Скопировать",
  "nhCopyAll": "Скопировать все примеры",
  "nhCopied": "Скопировано",
  "nhOwnWord": "своё слово",
  "nhRuleEnglish": "Язык по-английски и номер",
  "nhRuleCode": "Код в объявлении, название в файле",
  "nhRuleNative": "Название на самом языке",
  "nhRuleRussian": "По-русски в файле, 01 = 1",
  "nhRuleUkrainian": "По-украински в файле, номер v2",
  "nhRulePrefix": "Номер с cr: cr3 = 3",
  "nhRuleBefore": "Номер перед языком",
  "nhRuleMarks": "Пробелы, точки и диакритика",
  "nhRuleScript": "Письменность самого языка",
  "nhRuleSingle": "Один креатив — без номера",
  "nhRuleWord": "Своё слово с номером",
  "nhMistakes": "Почему готовый файл не скачивается",
  "nhMistakeNoLanguage": "«Язык не найден»",
  "nhMistakeNoLanguageText": "В названии объявления нет ни языка, ни своего слова с номером. Допишите язык и номер в конец.",
  "nhMistakeTwoLanguages": "«Найдено несколько языков»",
  "nhMistakeTwoLanguagesText": "Два языка или кода в одном названии — часто это гео рядом с языком. Оставьте один язык.",
  "nhMistakeNoFile": "«Нет файла для CS:3»",
  "nhMistakeNoFileText": "Номер в объявлении есть, а креатива с этим языком и номером в архиве нет — там только {0}. Добавьте файл или исправьте номер.",
  "nhMistakeSameName": "«Одинаковые имена»",
  "nhMistakeSameNameText": "Два файла с одним именем в разных папках архива. Переименуйте один из них.",
  "nhManualTip": "Не сходится одно-два объявления? Файл можно выбрать вручную в таблице сопоставления, в колонке «Файл креатива».",
  "nhChecker": "Проверить свой нейминг",
  "nhCheckerNote": "Вставьте название объявления и имя файла — экстрактор сразу покажет, найдут ли они друг друга.",
  "nhCheckerAd": "Например, Goldbet_23_09_Reg_Czech_1",
  "nhCheckerFile": "Например, Czech_1.png",
  "nhCheckOk": "Найдут друг друга: {0}",
  "nhCheckFail": "Не найдут друг друга: {0}",
  "nhCheckReads": "Объявление читается как {0}, файл — как {1}.",
  "nhNoNumber": "без номера",
  "nhUnknown": "язык не найден",
  "nhLanguages": "Языки, которые знает экстрактор ({0})",
  "nhLanguagesSearch": "Найти язык: Czech, чешский, CS…",
  "nhLanguagesNote": "Наведите на язык — покажутся все его написания, которые понимает экстрактор.",
  "nhCardText": "Не работает экстрактор? Чаще всего дело в неймингах. Важно: в названии — язык креатива, а не страна (AT, CH и DE — это всё немецкий). Здесь все форматы и {0} готовых примеров на разных языках — их можно скопировать.",
  "nhAlertText": "Объявлений без креатива: {0}. Готовый файл не скачается, пока каждое объявление не найдёт свой файл, — так он не выйдет битым. Проверьте: язык и номер совпадают в названии объявления и в имени файла, и в нейминге стоит язык, а не страна (AT, CH, DE — всё German, один креатив на язык и номер).",
  "nhFmtRegional": "Вариант языка — тот же язык",
  "nhFmtRegionalText": "Австрийский и швейцарский немецкий — это немецкий (DE-AT, DE-CH → DE), мексиканский испанский — испанский, канадский французский — французский. Отдельно читается только бразильский португальский: PT-BR или Brazilian_Portuguese, а не просто PT.",
  "nhRuleRegional": "Бразильский португальский целиком",
  "nhCountryTitle": "Пишите язык креатива, а не страну",
  "nhCountryText": "Гео задаётся в адсете, а в нейминге — язык, на котором сделан креатив. Германия, Австрия и Швейцария — это один язык, немецкий. На три немецких объявления нужны три немецких креатива, а не девять по странам: иначе на каждое объявление придётся по три файла, экстрактор увидит дубли и остановится на «Подходят несколько файлов».",
  "nhCountryWrong": "9 креативов по странам на 3 объявления — дубли",
  "nhCountryRight": "3 немецких креатива — по одному на объявление",
  "nhTrapCode": "Код в нейминге",
  "nhTrapCountry": "Это страна",
  "nhTrapReads": "Экстрактор прочитает",
  "nhTrapWrite": "Креатив на языке — пишите",
  "nhTrapReadsNone": "не язык — не прочитает",
  "nhTrapReadsAs": "другой язык: {0}",
  "nhOr": "или",
  "nhCountryNote": "Полные названия — та же ловушка: {0} — это страны, языка экстрактор в них не найдёт. В многоязычных странах (Швейцария, Бельгия, Канада) пишите язык конкретного креатива: German, French, Italian, Dutch. И для страны с одним языком — тоже язык: Czech, а не Czechia; Polish, а не Poland.",
  "nhMistakeCountryCopies": "«Подходят несколько файлов (3)»",
  "nhMistakeCountryCopiesText": "Креативы сделаны по странам, а язык один: на немецкое объявление German_1 нашлось три файла — для Австрии, Швейцарии и Германии. Нужен один креатив на язык и номер.",
  "nhAlertCountry": "Похоже, креативы сделаны по странам: на «{0}» подходят {1}. {2} — это страны, а не языки. Нужен один креатив на язык и номер, гео задаётся в адсете.",
  "nhFmtStandalone": "Ещё в этой версии",
  "nhFmtStandaloneText": "Номер можно приклеить к языку: Slovak2, SK01. Даты (23.09, 2026-09-23) номером не считаются. Если языка в названии нет, страна с одним языком служит подсказкой (Brazil_1 → PT-BR), но надёжнее писать язык."
} as const;
type MessageKey = keyof typeof RU;
const I18N = {
  locale: "ru",
  t: (id: MessageKey, ...values: unknown[]) => RU[id].replace(/\{(\d+)\}/g, (_: string, index: string) => String(values[Number(index)] ?? "")),
  text: (value: string) => value,
};
const useExtractorI18n = () => I18N;

/*
 * The naming cheat-sheet (owner, 03.12): "чтобы появлялась карточка типа с вопросом, не работает экстрактор? Проверь название
 * неймингов. И чтобы открыть можно было карточку и посмотреть, какие примеры нейминга объявления и нейминга креатива … можно
 * это добавить сверху, такую карточку мерцающую". A card at the top always; when matching errors block the finished file it
 * turns into the question, and the same question stands above the matching table. Both open one dialog: the formats, the
 * examples (lib/naming-examples, each proven by the tests), the mistakes that block the file, a checker running the real
 * matching on the buyer's own pair, and every language the extractor knows.
 */

const RULE_LABELS: Record<NamingRule, MessageKey> = {
  english: "nhRuleEnglish", code: "nhRuleCode", native: "nhRuleNative", russian: "nhRuleRussian", ukrainian: "nhRuleUkrainian",
  prefix: "nhRulePrefix", regional: "nhRuleRegional", before: "nhRuleBefore", marks: "nhRuleMarks", script: "nhRuleScript",
  single: "nhRuleSingle", word: "nhRuleWord",
};
const MISTAKES: Record<NamingMistakeKind, [MessageKey, MessageKey]> = {
  "no-language": ["nhMistakeNoLanguage", "nhMistakeNoLanguageText"],
  "two-languages": ["nhMistakeTwoLanguages", "nhMistakeTwoLanguagesText"],
  "no-file": ["nhMistakeNoFile", "nhMistakeNoFileText"],
  "country-copies": ["nhMistakeCountryCopies", "nhMistakeCountryCopiesText"],
  "same-name": ["nhMistakeSameName", "nhMistakeSameNameText"],
};
/** Mistakes shown by their files rather than by the ad name. */
const SHOWN_BY_FILES = new Set<NamingMistakeKind>(["country-copies", "same-name"]);
const FORMATS: [MessageKey, MessageKey][] = [
  ["nhFmtLanguage", "nhFmtLanguageText"], ["nhFmtNumber", "nhFmtNumberText"], ["nhFmtRegional", "nhFmtRegionalText"],
  ["nhFmtSingle", "nhFmtSingleText"], ["nhFmtWord", "nhFmtWordText"], ["nhFmtFree", "nhFmtFreeText"], ["nhFmtFiles", "nhFmtFilesText"],
  ["nhFmtStandalone", "nhFmtStandaloneText"],
];

async function copyText(value: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(value); return true; } catch {
    const area = document.createElement("textarea");
    area.value = value; area.style.cssText = "position:fixed;left:-9999px;opacity:0";
    document.body.appendChild(area); area.select();
    const done = document.execCommand("copy");
    area.remove();
    return done;
  }
}

function CopyButton({ value, label }: { value: string; label?: string }) {
  const { t } = useExtractorI18n();
  const [done, setDone] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return <button type="button" className={`naming-copy${done ? " is-done" : ""}${label ? " has-label" : ""}`} title={done ? t("nhCopied") : t("nhCopy")} aria-label={`${t("nhCopy")}: ${value}`}
    onClick={async () => { if (await copyText(value)) { setDone(true); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setDone(false), 1600); } }}>
    {done ? <Check size={14} /> : <Copy size={14} />}{label && <span>{done ? t("nhCopied") : label}</span>}
  </button>;
}

/** Creatives made per country for one ad, as the page found them: the ad, its files and the countries they carry. */
export type CountryCopies = { ad: string; files: string[]; countries: string[] };

/** The first ad that several files fit, alike but for a country (German_AT_1, German_CH_1, German_DE_1). */
export function findCountryCopies(mappings: RowMapping[]): CountryCopies | null {
  for (const mapping of mappings) {
    if (mapping.status !== "ambiguous" || mapping.candidates.length < 2) continue;
    const files = mapping.candidates.map((file) => file.path);
    const countries = countryCopyCodes(files);
    if (countries) return { ad: mapping.sourceName, files, countries };
  }
  return null;
}

/**
 * The flashing card: the cheat-sheet's door, and the question once matching errors block the file. When the errors are
 * creatives made per country, the card says so in those very names (owner 03.12: "Нужно тоже про такое напоминать").
 */
export function NamingHelpCard({ errors, inline, onOpen, countryCopies }: { errors: number; inline?: boolean; onOpen: () => void; countryCopies?: CountryCopies | null }) {
  const { t } = useExtractorI18n();
  const alert = errors > 0;
  return <section className={`naming-card${alert ? " is-alert" : ""}${inline ? " naming-card--inline" : ""}`} role={alert ? "alert" : undefined} aria-label={alert ? t("nhAlertTitle") : t("nhCardTitle")}>
    <span className="naming-card-badge">{alert ? t("nhAlertBadge") : t("nhCardBadge")}</span>
    <span className="naming-card-icon">{alert ? <AlertTriangle size={20} /> : <Tags size={20} />}</span>
    <div><strong>{alert ? t("nhAlertTitle") : t("nhCardTitle")}</strong><span>{alert ? t("nhAlertText", errors) : t("nhCardText", NAMING_EXAMPLES.length)}</span>
      {alert && countryCopies && <span className="naming-card-country"><Globe size={14} /><span>{t("nhAlertCountry", countryCopies.ad, countryCopies.files.join(", "), countryCopies.countries.join(", "))}</span></span>}</div>
    <button type="button" onClick={onOpen}><FileSearch size={15} /> {alert ? t("nhAlertButton") : t("nhCardButton")}</button>
  </section>;
}

/** A language as the page's reader names it: the Russian label in Russian, its English name otherwise. */
function languageName(definition: { code: string; label: string; aliases: string[] }, locale: string) {
  if (locale === "ru") return definition.label;
  const english = definition.aliases.find((alias) => /^[a-z ]{4,}$/.test(alias) || /^\+[a-z]+$/.test(alias))?.replace(/^\+/, "") ?? definition.code;
  return english.replace(/\b\p{L}/gu, (letter) => letter.toLocaleUpperCase());
}

const readsAs = (analysis: Pick<NameAnalysis, "languageCode" | "languageLabel" | "variant">, t: (key: MessageKey) => string) => {
  if (!analysis.languageCode) return t("nhUnknown");
  const language = analysis.languageCode.startsWith("~") ? `«${analysis.languageLabel}»` : analysis.languageCode;
  return `${language} · ${analysis.variant ?? t("nhNoNumber")}`;
};

function NamingChecker() {
  const { t, text } = useExtractorI18n();
  const [ad, setAd] = useState("");
  const [file, setFile] = useState("");
  const verdict = useMemo(() => {
    const adName = ad.trim();
    const typed = file.trim().split(/[\\/]/).pop() ?? "";
    if (!adName || !typed) return null;
    const creative = createCreativeFile(/\.(?:jpe?g|png|mp4|mov|m4v)$/i.test(typed) ? typed : `${typed}.png`, 1);
    if (!creative) return null;
    const headers = ["Ad Name", "Image File Name", "Image Hash", "Video File Name"];
    const [mapping] = buildMappings({ fileName: "check.csv", headers, rows: [[adName, "", "", ""]], delimiter: ",", linebreak: "\n", hadBom: false, encoding: "utf-8", warnings: [] },
      [creative], detectColumns(headers), { sequentialFallback: true, clearImageHash: true, clearOtherMedia: true, overwriteExisting: true });
    const seen = mapping.file ?? mapping.candidates[0] ?? creative;
    return { ok: mapping.status === "ready", mapping, ad: readsAs(mapping.analysis, t), file: readsAs(seen, t) };
  }, [ad, file, t]);
  return <div className="naming-checker">
    <div className="naming-checker-fields">
      <label><span>{t("nhAdLabel")}</span><input value={ad} spellCheck={false} placeholder={t("nhCheckerAd")} onChange={(event) => setAd(event.target.value)} /></label>
      <ArrowRight size={18} aria-hidden="true" />
      <label><span>{t("nhFileLabel")}</span><input value={file} spellCheck={false} placeholder={t("nhCheckerFile")} onChange={(event) => setFile(event.target.value)} /></label>
    </div>
    {verdict && <div className={`naming-verdict ${verdict.ok ? "is-ok" : "is-bad"}`} role="status">
      {verdict.ok ? <CheckCircle2 size={17} /> : <XCircle size={17} />}
      <span><b>{verdict.ok ? t("nhCheckOk", verdict.ad) : t("nhCheckFail", text(verdict.mapping.reason))}</b>
        <small>{t("nhCheckReads", verdict.ad, verdict.file)}</small></span>
    </div>}
  </div>;
}

/**
 * The language, not the country (owner 03.12: an assistant made AT, CH and DE creatives -- nine for three German ads -- and
 * the extractor saw duplicates). What each trap reads as is asked of this page's own mapper, so the table never claims more
 * than it does.
 */
function CountryTraps() {
  const { t, locale } = useExtractorI18n();
  const regions = useMemo(() => { try { return new Intl.DisplayNames([locale], { type: "region" }); } catch { return null; } }, [locale]);
  const definitionOf = (code: string) => LANGUAGE_DEFINITIONS.find((definition) => definition.code === code);
  return <section className="naming-country" aria-labelledby="naming-country-title">
    <div className="naming-country-head"><span className="naming-country-icon"><Globe size={19} /></span>
      <div><h3 id="naming-country-title">{t("nhCountryTitle")}</h3><p>{t("nhCountryText")}</p></div></div>
    <div className="naming-mistake-pair naming-country-pair">
      <span className="is-wrong"><XCircle size={14} /><code>German_AT_1 · German_CH_1 · German_DE_1 · German_AT_2 · …</code><small>{t("nhCountryWrong")}</small></span>
      <span className="is-right"><CheckCircle2 size={14} /><code>German_1 · German_2 · German_3</code><small>{t("nhCountryRight")}</small></span>
    </div>
    <div className="naming-traps" role="table" aria-label={t("nhCountryTitle")}>
      <div className="naming-trap is-head" role="row"><span role="columnheader">{t("nhTrapCode")}</span><span role="columnheader">{t("nhTrapCountry")}</span><span role="columnheader">{t("nhTrapReads")}</span><span role="columnheader">{t("nhTrapWrite")}</span></div>
      {COUNTRY_TRAPS.map((trap) => {
        const reads = analyzeName(`Goldbet_${trap.code}_1`);
        const read = reads.languageCode ? definitionOf(reads.languageCode) : undefined;
        const language = definitionOf(trap.language);
        return <div key={trap.code} className="naming-trap" role="row">
          <span role="cell"><b className="naming-language-code">{trap.code}</b></span>
          <span role="cell">{regions?.of(trap.country) ?? trap.country}</span>
          <span role="cell" className={read ? "is-other" : "is-none"}>{read ? t("nhTrapReadsAs", languageName(read, locale)) : t("nhTrapReadsNone")}</span>
          <span role="cell" className="naming-trap-write"><span>{language ? languageName(language, locale) : trap.language}:</span><code>{trap.write}</code><span>{t("nhOr")}</span><code>{trap.language}</code><CopyButton value={trap.write} /></span>
        </div>;
      })}
    </div>
    <p className="naming-country-note">{t("nhCountryNote", COUNTRY_NAME_TRAPS.join(", "))}</p>
  </section>;
}

function LanguageList() {
  const { t, locale } = useExtractorI18n();
  const [query, setQuery] = useState("");
  const languages = useMemo(() => LANGUAGE_DEFINITIONS.map((definition) => {
    const spellings = [...new Set(definition.aliases.map((alias) => alias.replace(/^[=+]/, "").replace(/\*$/, "…")))];
    return { code: definition.code, name: languageName(definition, locale), spellings, haystack: [definition.code, definition.label, ...spellings].join(" ").toLocaleLowerCase() };
  }), [locale]);
  const needle = query.trim().toLocaleLowerCase().normalize("NFKD").replace(/\p{M}+/gu, "");
  const shown = needle ? languages.filter((language) => language.haystack.normalize("NFKD").replace(/\p{M}+/gu, "").includes(needle)) : languages;
  return <div className="naming-languages">
    <div className="naming-languages-head"><div className="search-box"><Search size={15} /><input value={query} placeholder={t("nhLanguagesSearch")} onChange={(event) => setQuery(event.target.value)} /></div><small>{t("nhLanguagesNote")}</small></div>
    <div className="naming-language-chips">{shown.map((language) => <span key={language.code} className="naming-language" title={language.spellings.join(", ")}>
      <b>{language.code}</b>{language.name}{needle && <small>{language.spellings.filter((spelling) => spelling.normalize("NFKD").replace(/\p{M}+/gu, "").includes(needle)).slice(0, 3).join(", ")}</small>}
    </span>)}{!shown.length && <span className="naming-empty">{t("pxNothingFound")}</span>}</div>
  </div>;
}

export function NamingHelpDialog({ onClose }: { onClose: () => void }) {
  const { t, locale } = useExtractorI18n();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const nameOf = (code: string) => { const definition = LANGUAGE_DEFINITIONS.find((item) => item.code === code); return definition ? languageName(definition, locale) : ""; };
  const allExamples = NAMING_EXAMPLES.map((example) => `${example.ad}\t${example.file}`).join("\n");
  return createPortal(<div className="instructions-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="instructions-dialog naming-dialog" role="dialog" aria-modal="true" aria-labelledby="naming-help-title">
      <div className="instructions-head"><div className="instructions-heading-icon"><Tags size={22} /></div><div><span>{t("nhKicker")}</span><h2 id="naming-help-title">{t("nhTitle")}</h2></div><button type="button" onClick={onClose} aria-label={t("nhClose")}><X size={19} /></button></div>

      <div className="naming-formula">
        <div><small>{t("nhAdLabel")}</small><code><i>{t("nhFormulaAny")}</i><b className="is-language">Czech</b><b className="is-number">_1</b></code></div>
        <span className="naming-formula-link" aria-hidden="true">↔</span>
        <div><small>{t("nhFileLabel")}</small><code><b className="is-language">Czech</b><b className="is-number">_1</b><i>.png</i></code></div>
        <p>{t("nhMainText")}</p>
      </div>

      <CountryTraps />

      <h3 className="naming-section-title"><ListChecks size={17} /> {t("nhFormats")}</h3>
      <div className="naming-formats">{FORMATS.map(([title, body]) => <div key={title} className="naming-format"><b>{t(title)}</b><span>{t(body)}</span></div>)}</div>

      <div className="naming-section-row"><h3 className="naming-section-title"><CheckCircle2 size={17} /> {t("nhExamples", NAMING_EXAMPLES.length)}</h3><CopyButton value={allExamples} label={t("nhCopyAll")} /></div>
      <p className="naming-note">{t("nhExamplesNote")}</p>
      <div className="naming-examples">{NAMING_EXAMPLES.map((example) => <div key={example.rule} className="naming-example">
        <div className="naming-example-rule"><span className="naming-language-code">{example.language || t("nhOwnWord")}</span><small>{t(RULE_LABELS[example.rule])}{example.language && nameOf(example.language) ? ` · ${nameOf(example.language)}` : ""}</small></div>
        <div className="naming-example-name"><small>{t("nhAdLabel")}</small><span><code title={example.ad}>{example.ad}</code><CopyButton value={example.ad} /></span></div>
        <ArrowRight className="naming-example-arrow" size={16} aria-hidden="true" />
        <div className="naming-example-name"><small>{t("nhFileLabel")}</small><span><code title={example.file}>{example.file}</code><CopyButton value={example.file} /></span></div>
      </div>)}</div>

      <h3 className="naming-section-title"><AlertTriangle size={17} /> {t("nhMistakes")}</h3>
      <div className="naming-mistakes">{NAMING_MISTAKES.map((mistake) => {
        const [title, body] = MISTAKES[mistake.kind];
        return <div key={mistake.kind} className="naming-mistake">
          <b>{t(title)}</b><span>{t(body, mistake.files.join(", "))}</span>
          <div className="naming-mistake-pair">
            <span className="is-wrong"><XCircle size={14} /><code>{SHOWN_BY_FILES.has(mistake.kind) ? mistake.files.join(" · ") : mistake.ad}</code></span>
            <span className="is-right"><CheckCircle2 size={14} /><code>{mistake.fix}</code><CopyButton value={mistake.fix.split("/").pop() ?? mistake.fix} /></span>
          </div>
        </div>;
      })}</div>
      <p className="naming-note naming-note--tip">{t("nhManualTip")}</p>

      <h3 className="naming-section-title"><FileSearch size={17} /> {t("nhChecker")}</h3>
      <p className="naming-note">{t("nhCheckerNote")}</p>
      <NamingChecker />

      <h3 className="naming-section-title"><Languages size={17} /> {t("nhLanguages", LANGUAGE_DEFINITIONS.length)}</h3>
      <LanguageList />

      <button className="instructions-primary" type="button" onClick={onClose}>{t("nhDone")}</button>
    </section>
  </div>, document.querySelector(".creative-extractor-portals") || document.body);
}

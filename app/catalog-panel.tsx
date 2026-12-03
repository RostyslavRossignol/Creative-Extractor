"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle, BadgeCheck, CheckCircle2, ChevronDown, Code2, Database, Download, FileSpreadsheet,
  KeyRound, Layers, Link2, Loader2, PackageSearch, RefreshCw, RotateCcw, ShieldAlert, ShoppingBag, Trash2,
  TriangleAlert,
} from "lucide-react";
import { analyzeName, LANGUAGE_DEFINITIONS, serializeCsv, type ParsedCsv } from "./lib/mapper";
import type { GraphVersion, MetaApiLogEntry } from "./lib/meta-api";
import {
  applyCatalogToRows, buildCatalogPlan, buildCatalogSlots, CATALOG_STATUS_LABELS, catalogCarryOver, catalogIdsInFile,
  catalogOutputFileName, countCatalogRows, createCatalogReportCsv, describeProductSet, detectCatalogColumns,
  parseObjectId, readCatalogRows, restoreSourceColumns, type ProductSetOption, type SlotPlan,
} from "./lib/catalog";
import {
  CATALOG_PERMISSION, CATALOG_TOKEN_STEPS, checkCatalogAccess, fetchAccountProductSets, fetchCatalogs, fetchProductNames,
  fetchProductSets, type CatalogAccessCheck, type CatalogInfo, type GraphContext,
} from "./lib/catalog-api";
import { runWithConcurrency } from "./lib/meta-api";

const LANGUAGES = LANGUAGE_DEFINITIONS.map(({ code, label }) => ({ code, label }));
const PRODUCT_SAMPLE_SETS = 40;
const CATALOG_SOURCE_LABELS: Record<CatalogInfo["source"], string> = {
  assigned: "назначен системному пользователю", owned: "каталог бизнеса", client: "клиентский каталог", file: "из файла",
};

function download(content: string, fileName: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url; link.download = fileName; document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
}

const plural = (count: number, one: string, few: string, many: string) => {
  const tens = count % 100; const units = count % 10;
  return `${count} ${units === 1 && tens !== 11 ? one : units >= 2 && units <= 4 && (tens < 12 || tens > 14) ? few : many}`;
};
const errorText = (reason: unknown, fallback: string) => reason instanceof Error ? reason.message : fallback;

// The one condition the whole mode depends on, said before anything else and
// re-checked every time a token is pasted.
function CatalogPermissionBanner({ token, access, checking, onRecheck }: {
  token: string; access: CatalogAccessCheck | null; checking: boolean; onRecheck: () => void;
}) {
  const ok = Boolean(token && access?.state === "ok");
  const [showSteps, setShowSteps] = useState(false);
  const stepsOpen = !ok || showSteps;
  return <section className={`catalog-alert ${ok ? "is-ok" : "is-danger"}`} role={ok ? "status" : "alert"} aria-live="polite">
    <div className="catalog-alert-shine" aria-hidden="true" />
    <div className="catalog-alert-head">
      <span className="catalog-alert-icon">{ok ? <BadgeCheck size={26} /> : <ShieldAlert size={26} />}</span>
      <div>
        <span className="catalog-alert-kicker">Обязательное условие</span>
        <strong>Без разрешения <code>{CATALOG_PERMISSION}</code> у системного пользователя каталог работать не будет</strong>
        <p>Токен должен быть выпущен с галочкой <code>{CATALOG_PERMISSION}</code>, а сам каталог — назначен этому системному пользователю. Иначе Meta не отдаст ни каталоги, ни наборы товаров, и экстрактор не сможет подставить их в объявления.</p>
      </div>
    </div>
    <div className={`catalog-token-state is-${!token ? "none" : checking ? "checking" : access?.state ?? "checking"}`}>
      {!token ? <><TriangleAlert size={17} /><span><b>Токен не подключён.</b> Вставьте ниже токен системного пользователя, выпущенный с <code>{CATALOG_PERMISSION}</code> — сервис сразу проверит его.</span></>
        : checking || !access ? <><Loader2 className="spin" size={17} /><span><b>Проверяем токен…</b> Смотрим, какие разрешения Meta выдала этому токену.</span></>
          : <>{access.state === "ok" ? <CheckCircle2 size={17} /> : <AlertCircle size={17} />}<span>
            <b>{access.message}</b>{access.identity?.name ? ` Системный пользователь: ${access.identity.name}.` : ""}
            {access.details && <small>{access.details}</small>}
          </span><button type="button" onClick={onRecheck} title="Проверить токен ещё раз"><RefreshCw size={14} /> Проверить</button></>}
    </div>
    {ok && <button type="button" className="catalog-alert-toggle" onClick={() => setShowSteps((value) => !value)}>{showSteps ? "Скрыть инструкцию" : "Как выпустить такой токен"} <ChevronDown size={14} className={showSteps ? "rotated" : ""} /></button>}
    {stepsOpen && <div className="catalog-alert-steps"><b>Что сделать:</b><ol>{CATALOG_TOKEN_STEPS.map((step) => <li key={step}>{step}</li>)}</ol></div>}
  </section>;
}

function SetPicker({ slot, sets, chosen, onChoose }: {
  slot: SlotPlan; sets: ProductSetOption[]; chosen?: string; onChoose: (id: string) => void;
}) {
  const [manual, setManual] = useState("");
  const others = sets.filter((set) => !slot.candidates.some((candidate) => candidate.id === set.id));
  const label = (set: ProductSetOption) => `${set.name}${set.languageCode ? ` · ${set.languageCode}` : ""}${set.productCount !== undefined ? ` · ${set.productCount} тов.` : ""} · ${set.id}`;
  const value = chosen && sets.some((set) => set.id === chosen) ? chosen : "";
  return <div className="catalog-set-picker">
    <div className="select-wrap"><select value={value} aria-label={`Набор для ${slot.languageLabel ?? "объявлений"}`} onChange={(event) => onChoose(event.target.value)}>
      <option value="">{slot.set && !chosen ? `Авто: ${slot.set.name}` : "Выберите набор…"}</option>
      {slot.candidates.length > 0 && <optgroup label={`Язык ${slot.languageLabel ?? ""}`}>{slot.candidates.map((set) => <option key={set.id} value={set.id}>{label(set)}</option>)}</optgroup>}
      {others.length > 0 && <optgroup label="Другие наборы">{others.map((set) => <option key={set.id} value={set.id}>{label(set)}</option>)}</optgroup>}
    </select><ChevronDown size={15} /></div>
    <div className="catalog-manual-id">
      <input value={manual} placeholder="или ID / ссылка набора" aria-label="ID набора вручную"
        onChange={(event) => setManual(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter") { const id = parseObjectId(manual); if (id) { onChoose(id); setManual(""); } } }} />
      <button type="button" disabled={!parseObjectId(manual)} onClick={() => { onChoose(parseObjectId(manual)); setManual(""); }}>OK</button>
      {chosen && <button type="button" className="catalog-reset" title="Вернуть автоматический выбор" onClick={() => onChoose("")}><RotateCcw size={13} /></button>}
    </div>
  </div>;
}

export default function CatalogPanel({ csv, sourceCsv, sourceColumn, token, onTokenChange, onClearToken, accountId, accountHint, onAccountInput, graphVersion, onGraphVersionChange, serialize }: {
  csv: ParsedCsv;
  sourceCsv: ParsedCsv | null;
  sourceColumn: string;
  token: string;
  onTokenChange: (value: string) => void;
  onClearToken: () => void;
  accountId: string;
  accountHint: string;
  onAccountInput: (value: string) => void;
  graphVersion: GraphVersion;
  onGraphVersionChange: (value: GraphVersion) => void;
  // The page's own finish (the pixel and the event the buyer chose), else the rows as they are.
  serialize?: (csv: ParsedCsv, rows: string[][]) => string;
}) {
  const [access, setAccess] = useState<{ token: string; version: string; result: CatalogAccessCheck } | null>(null);
  const [recheck, setRecheck] = useState(0);
  const [busy, setBusy] = useState<"catalogs" | "sets" | "account" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [catalogs, setCatalogs] = useState<CatalogInfo[]>([]);
  const [catalogErrors, setCatalogErrors] = useState<string[]>([]);
  const [catalogsLoaded, setCatalogsLoaded] = useState(false);
  const [catalogId, setCatalogId] = useState("");
  const [manualCatalog, setManualCatalog] = useState("");
  const [catalogSets, setCatalogSets] = useState<ProductSetOption[]>([]);
  const [accountSets, setAccountSets] = useState<ProductSetOption[]>([]);
  const [setsNote, setSetsNote] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [writeCatalog, setWriteCatalog] = useState(true);
  const [keepFileSets, setKeepFileSets] = useState(false);
  const [restoreLink, setRestoreLink] = useState(true);
  const [logs, setLogs] = useState<MetaApiLogEntry[]>([]);
  const loadToken = useRef(0);

  const context = useCallback((signal?: AbortSignal): GraphContext => ({
    token, version: graphVersion, signal, onLog: (entry) => setLogs((current) => [...current.slice(-199), entry]),
  }), [token, graphVersion]);

  // Check the token every time it changes; the answer belongs to that token only.
  useEffect(() => {
    if (!token.trim()) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      let result: CatalogAccessCheck;
      try { result = await checkCatalogAccess(context(controller.signal)); }
      catch (reason) {
        if (controller.signal.aborted) return;
        result = { state: "error", granted: [], declined: [], identity: null, message: "Не удалось проверить токен.", details: errorText(reason, "") };
      }
      if (!controller.signal.aborted) setAccess({ token, version: graphVersion, result });
    }, 450);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [token, graphVersion, recheck, context]);
  const currentAccess = access && access.token === token && access.version === graphVersion ? access.result : null;
  const checking = Boolean(token.trim()) && !currentAccess;

  const columns = useMemo(() => detectCatalogColumns(csv.headers), [csv.headers]);
  const read = useMemo(() => readCatalogRows(csv, columns, sourceColumn, analyzeName), [csv, columns, sourceColumn]);
  const slots = useMemo(() => buildCatalogSlots(read.rows), [read.rows]);
  const sets = useMemo(() => {
    const byId = new Map<string, ProductSetOption>();
    for (const set of [...catalogSets, ...accountSets]) if (!byId.has(set.id)) byId.set(set.id, set);
    return [...byId.values()];
  }, [catalogSets, accountSets]);
  const plan = useMemo(() => buildCatalogPlan(slots, sets, { overrides, keepFileSets, rowsWithoutAd: read.rowsWithoutAd }), [slots, sets, overrides, keepFileSets, read.rowsWithoutAd]);
  const fileCatalogIds = useMemo(() => catalogIdsInFile(csv, columns), [csv, columns]);
  const fileSetRows = useMemo(() => countCatalogRows(csv, columns), [csv, columns]);
  const carry = useMemo(() => catalogCarryOver(csv), [csv]);
  const output = useMemo(() => {
    const applied = applyCatalogToRows(csv.headers, csv.rows, columns, plan, { id: catalogId, write: writeCatalog });
    const restored = restoreLink ? restoreSourceColumns(csv.headers, applied.rows, sourceCsv) : { rows: applied.rows, restored: 0 };
    return { ...applied, rows: restored.rows, restoredLinks: restored.restored };
  }, [csv, columns, plan, catalogId, writeCatalog, restoreLink, sourceCsv]);
  const statusCounts = useMemo(() => {
    const counts: Partial<Record<SlotPlan["status"], number>> = {};
    for (const slot of plan.slots) counts[slot.status] = (counts[slot.status] ?? 0) + 1;
    return counts;
  }, [plan.slots]);
  const blocked = !columns.productSet || plan.blocking.length > 0 || !read.rows.length;

  const describeAll = useCallback((raw: { id: string; name?: string; product_count?: number }[], catalog: string, names: Record<string, string[]> = {}) =>
    raw.map((set) => describeProductSet({ id: set.id, name: set.name, productCount: set.product_count, catalogId: catalog, productNames: names[set.id], source: "catalog" }, analyzeName, LANGUAGES)), []);

  const loadSets = useCallback(async (id: string) => {
    const ticket = (loadToken.current += 1);
    setBusy("sets"); setError(null); setSetsNote(null); setCatalogSets([]); setOverrides({});
    try {
      const { sets: raw, truncated } = await fetchProductSets(context(), id);
      if (ticket !== loadToken.current) return;
      setCatalogSets(describeAll(raw, id));
      // Sets whose name says no language: read a few product names.
      const unknown = describeAll(raw, id).filter((set) => !set.languageCode).slice(0, PRODUCT_SAMPLE_SETS);
      const names: Record<string, string[]> = {};
      await runWithConcurrency(unknown, 3, async (set) => {
        try { names[set.id] = await fetchProductNames(context(), set.id); } catch { /* the set stays without a language */ }
      });
      if (ticket !== loadToken.current) return;
      if (unknown.length) setCatalogSets(describeAll(raw, id, names));
      setSetsNote(`${raw.length} наборов в каталоге${truncated ? " (показаны первые 1000)" : ""}.${raw.length ? "" : " Каталог пуст — создайте наборы в Commerce Manager."}`);
    } catch (reason) {
      if (ticket === loadToken.current) setError(errorText(reason, "Не удалось получить наборы каталога."));
    } finally { if (ticket === loadToken.current) setBusy(null); }
  }, [context, describeAll]);

  const chooseCatalog = (id: string) => {
    setCatalogId(id);
    if (id) void loadSets(id); else { setCatalogSets([]); setSetsNote(null); }
  };

  const handleLoadCatalogs = async () => {
    setBusy("catalogs"); setError(null); setCatalogErrors([]);
    try {
      const result = await fetchCatalogs(context(), { accountId, fileCatalogIds });
      setCatalogs(result.catalogs); setCatalogErrors(result.errors); setCatalogsLoaded(true);
      if (!catalogId && result.catalogs.length === 1) chooseCatalog(result.catalogs[0].id);
      if (!result.catalogs.length) setError("Meta не вернула ни одного каталога. Проверьте catalog_management у токена и что каталог назначен системному пользователю.");
    } catch (reason) { setError(errorText(reason, "Не удалось получить каталоги.")); }
    finally { setBusy((value) => value === "catalogs" ? null : value); }
  };

  const handleAccountSets = async () => {
    if (!accountId) { setError("Укажите ID рекламного кабинета — наборы берутся из его объявлений."); return; }
    setBusy("account"); setError(null);
    try {
      const { sets: raw, truncated } = await fetchAccountProductSets(context(), accountId);
      setAccountSets(raw.map((set) => describeProductSet({ id: set.id, name: `Набор из объявлений (${set.adNames.length})`, catalogId: set.catalogId, adNames: set.adNames, source: "ads" }, analyzeName, LANGUAGES)));
      setSetsNote(`${raw.length} наборов найдено в объявлениях act_${accountId}${truncated ? " (прочитаны первые 2000 объявлений)" : ""}. Язык определён по названиям объявлений.`);
      if (!raw.length) setError("В объявлениях этого кабинета нет наборов товаров.");
    } catch (reason) { setError(errorText(reason, "Не удалось прочитать объявления кабинета.")); }
    finally { setBusy(null); }
  };

  const chooseSet = (slot: SlotPlan, id: string) => setOverrides((current) => {
    const next = { ...current };
    if (id) next[slot.key] = id; else delete next[slot.key];
    return next;
  });

  const handleDownload = () => {
    if (blocked) return;
    download((serialize ?? serializeCsv)(csv, output.rows), catalogOutputFileName(csv.fileName));
  };

  const tokenOk = currentAccess?.state === "ok";
  const selectedCatalog = catalogs.find((item) => item.id === catalogId);

  return <section className="catalog-panel">
    <CatalogPermissionBanner token={token.trim()} access={currentAccess} checking={checking} onRecheck={() => { setAccess(null); setRecheck((value) => value + 1); }} />

    <div className="api-panel-head catalog-head"><div><div className="section-kicker">Запуск каталогом</div><h2>Каталог и наборы товаров для каждого объявления</h2><p>Сервис прочитает из файла язык каждого объявления и подставит набор товаров (Product Set ID) того же языка из выбранного каталога — так же, как креативы подбираются по хэшу. ID каталогов и наборов у Meta общие для всех кабинетов, поэтому переносить их, как картинки, не нужно — нужен только доступ к каталогу.</p></div>
      <div className="catalog-file-facts">
        <span>{plural(read.rows.length, "объявление", "объявления", "объявлений")}</span>
        <span>{fileSetRows} с набором в файле</span>
        <span>{plural(plan.slots.length, "группа", "группы", "групп")} по набору</span>
      </div>
    </div>
    {!columns.productSet && <div className="notice notice--error"><AlertCircle size={18} /><span>В файле нет колонки <b>Product Set ID</b>. Выгрузите кампанию каталога из Ads Manager целиком (Export → Все колонки / All columns), чтобы в файле были Product Set ID и Product Catalog ID.</span></div>}

    <div className="api-form catalog-form">
      <label className="api-field"><span><Database size={15} /> ID рекламного кабинета</span><input value={accountId} autoComplete="off" placeholder="ID или ссылка из Ads Manager" onChange={(event) => onAccountInput(event.target.value)} /><small>{accountHint}</small></label>
      <label className="api-field api-field--token"><span className="api-field-heading"><span><KeyRound size={15} /> Access token с {CATALOG_PERMISSION}</span>{token && <button type="button" className="clear-token-button" onClick={onClearToken}><Trash2 size={13} /> Удалить</button>}</span><textarea value={token} autoComplete="off" spellCheck={false} placeholder={`Токен системного пользователя с ${CATALOG_PERMISSION}`} onChange={(event) => onTokenChange(event.target.value.trim())} /><small>{tokenOk ? "Проверен: catalog_management есть" : token ? "Проверяется при каждой вставке" : "Хранится только в этой вкладке"}</small></label>
      <label className="api-field"><span><Link2 size={15} /> Версия API</span><select value={graphVersion} onChange={(event) => onGraphVersionChange(event.target.value as GraphVersion)}><option value="v26.0">v26.0</option><option value="v25.0">v25.0</option></select><small>Обычно менять не нужно</small></label>
      <button className="start-button" type="button" disabled={!token || Boolean(busy)} onClick={handleLoadCatalogs}>{busy === "catalogs" ? <Loader2 className="spin" size={18} /> : <PackageSearch size={18} />}<span>{busy === "catalogs" ? "Ищем каталоги…" : "Найти каталоги"}</span></button>
    </div>

    {error && <div className="notice notice--error"><AlertCircle size={18} /><span>{error}</span></div>}
    {catalogErrors.length > 0 && <div className="catalog-errors"><b>Не всё удалось прочитать:</b><ul>{catalogErrors.map((item) => <li key={item}>{item}</li>)}</ul></div>}

    <div className="catalog-pick">
      <label className="api-field"><span><ShoppingBag size={15} /> Каталог для запуска</span>
        <div className="select-wrap"><select value={catalogs.some((item) => item.id === catalogId) ? catalogId : ""} disabled={!catalogs.length || Boolean(busy)} onChange={(event) => chooseCatalog(event.target.value)}>
          <option value="">{catalogsLoaded ? (catalogs.length ? "Выберите каталог…" : "Каталогов не найдено") : "Сначала нажмите «Найти каталоги»"}</option>
          {catalogs.map((item) => <option key={item.id} value={item.id}>{item.name}{item.productCount !== undefined ? ` · ${item.productCount} тов.` : ""} · {CATALOG_SOURCE_LABELS[item.source]} · {item.id}</option>)}
        </select><ChevronDown size={16} /></div>
        <small>{fileCatalogIds.length ? `В файле указан каталог ${fileCatalogIds.join(", ")}` : "В файле каталог не указан — Ads Manager выгружает его не всегда"}</small>
      </label>
      <label className="api-field"><span><Layers size={15} /> …или ID каталога вручную</span>
        <div className="catalog-manual-id catalog-manual-id--wide"><input value={manualCatalog} placeholder="ID или ссылка из Commerce Manager" onChange={(event) => setManualCatalog(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && parseObjectId(manualCatalog)) chooseCatalog(parseObjectId(manualCatalog)); }} />
          <button type="button" disabled={!token || !parseObjectId(manualCatalog) || Boolean(busy)} onClick={() => chooseCatalog(parseObjectId(manualCatalog))}>Загрузить наборы</button></div>
        <small>Commerce Manager → каталог → ID в адресе страницы</small>
      </label>
      <label className="api-field"><span><Database size={15} /> Без catalog_management</span>
        <button className="secondary-button" type="button" disabled={!token || !accountId || Boolean(busy)} onClick={handleAccountSets}>{busy === "account" ? <Loader2 className="spin" size={15} /> : <PackageSearch size={15} />} Наборы из объявлений кабинета</button>
        <small>Только наборы, которые уже крутились в этом кабинете (ads_read)</small>
      </label>
    </div>
    {busy === "sets" && <div className="catalog-note"><Loader2 className="spin" size={15} /> Загружаем наборы каталога{selectedCatalog ? ` «${selectedCatalog.name}»` : ""}…</div>}
    {setsNote && busy !== "sets" && <div className="catalog-note"><CheckCircle2 size={15} /> {setsNote}</div>}

    <div className="catalog-summary">
      {(Object.keys(CATALOG_STATUS_LABELS) as SlotPlan["status"][]).filter((status) => statusCounts[status]).map((status) => <span key={status} className={`status catalog-status--${status}`}>{CATALOG_STATUS_LABELS[status]}: {statusCounts[status]}</span>)}
      {read.rowsWithoutAd > 0 && <span className="status status--skipped">Строк без объявления: {read.rowsWithoutAd}</span>}
    </div>

    <div className="hash-table-wrap catalog-table-wrap"><table className="hash-table catalog-table"><thead><tr><th>Язык</th><th>Объявления</th><th>Набор в файле</th><th>Новый набор</th><th>Статус</th></tr></thead><tbody>
      {plan.slots.map((slot) => <tr key={slot.key} className={!slot.set ? "row--error" : ""}>
        <td><div className="key-cell">{slot.languageCode ?? "?"}</div><div className="secondary-cell">{slot.languageLabel ?? "не найден в названиях"}</div></td>
        <td><div className="primary-cell" title={slot.adNames.join("\n")}>{slot.adNames[0]}</div><div className="secondary-cell">{plural(slot.rows.length, "объявление", "объявления", "объявлений")}{slot.adNames.length > 1 ? ` · ещё ${plural(slot.adNames.length - 1, "название", "названия", "названий")}` : ""}</div></td>
        <td><code>{slot.oldSetId || "—"}</code></td>
        <td><SetPicker slot={slot} sets={sets} chosen={overrides[slot.key]} onChoose={(id) => chooseSet(slot, id)} />{slot.set && <div className="secondary-cell">→ {slot.set.source === "manual" ? "" : `${slot.set.name} · `}<code>{slot.set.id}</code></div>}</td>
        <td><span className={`status catalog-status--${slot.status}`}>{slot.set ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}{CATALOG_STATUS_LABELS[slot.status]}</span>{slot.status === "ambiguous" && <div className="secondary-cell">Наборов этого языка больше, чем групп: выберите нужный</div>}{slot.status === "shared" && <div className="secondary-cell">Наборов меньше, чем групп — один набор на несколько групп</div>}</td>
      </tr>)}
    </tbody></table>{!plan.slots.length && <div className="empty-table">В файле нет строк объявлений.</div>}</div>

    <div className="toggle-grid catalog-toggles">
      <label className="toggle-row"><input type="checkbox" checked={writeCatalog} onChange={(event) => setWriteCatalog(event.target.checked)} /><span><b>Записать ID каталога в Product Catalog ID</b><small>{catalogId ? `Во все строки: ${catalogId}` : "Выберите каталог; иначе старый каталог очистится, если наборы меняются"}</small></span></label>
      <label className="toggle-row"><input type="checkbox" checked={keepFileSets} onChange={(event) => setKeepFileSets(event.target.checked)} /><span><b>Оставить наборы из файла</b><small>Для запуска в том же каталоге: что не выбрано, остаётся как было</small></span></label>
      <label className="toggle-row"><input type="checkbox" checked={restoreLink} onChange={(event) => setRestoreLink(event.target.checked)} /><span><b>Вернуть Link из исходного файла</b><small>Шаблон ссылки каталога с макросами; очистка его стирает{output.restoredLinks ? ` · вернётся в ${output.restoredLinks} строк` : ""}</small></span></label>
    </div>
    {(carry.domains.length > 0 || carry.pixels.length > 0) && <div className="catalog-carry"><TriangleAlert size={16} /><span><b>Перенесётся из исходной кампании — проверьте:</b>{carry.domains.length > 0 && <> домен шаблона (Deep link to website) <code>{carry.domains.join(", ")}</code>;</>}{carry.pixels.length > 0 && <> пиксель в URL Tags <code>{carry.pixels.join(", ")}</code>.</>} Пиксель должен быть подключён к каталогу (Commerce Manager → Источники событий), а кабинет — иметь доступ к каталогу.</span></div>}

    <div className={`download-panel ${blocked ? "is-blocked" : ""}`}><div className="download-copy"><div className="download-icon">{blocked ? <AlertCircle size={22} /> : <CheckCircle2 size={22} />}</div><div><strong>{blocked ? "CSV каталога пока заблокирован" : "CSV с наборами товаров готов"}</strong><span>{!columns.productSet ? "В файле нет колонки Product Set ID." : !read.rows.length ? "В файле нет объявлений." : plan.blocking.length ? `Выберите набор для ${plan.blocking.length} ${plan.blocking.length === 1 ? "группы" : "групп"} (красные строки) или включите «Оставить наборы из файла».` : `Наборы изменятся в ${output.changedSets} строках${output.catalogCells ? `, каталог записан в ${output.catalogCells}` : ""}${output.clearedCatalog ? ", старый каталог очищен" : ""}.`}</span></div></div>
      <div className="download-actions"><button className="secondary-button" type="button" onClick={() => download(createCatalogReportCsv(read.rows, plan), "catalog_mapping_report.csv")}><Download size={16} /> Отчёт</button><button className="primary-button" type="button" disabled={blocked} onClick={handleDownload}><FileSpreadsheet size={16} /> Скачать CSV каталога</button></div></div>

    <section className="meta-steps"><div className="section-kicker">Импорт в Ads Manager</div><h2>Перед импортом</h2><div className="meta-step-grid">
      <div><b>1</b><span><strong>Доступ кабинета</strong><small>Commerce Manager → Настройки → Бизнес-ресурсы: рекламный кабинет подключён к каталогу.</small></span></div>
      <div><b>2</b><span><strong>Пиксель</strong><small>Пиксель из URL Tags подключён к каталогу как источник событий.</small></span></div>
      <div><b>3</b><span><strong>Import ads</strong><small>Загрузите CSV каталога и проверьте Preview: у каждого объявления свой набор.</small></span></div>
      <div><b>4</b><span><strong>Черновик</strong><small>Сохраните в черновик и опубликуйте после ручной проверки.</small></span></div>
    </div></section>

    {logs.length > 0 && <div className="catalog-log"><Code2 size={15} /> Запросов к Meta API: {logs.length} (токен в лог не попадает)<button type="button" onClick={() => download(JSON.stringify({ graph_version: graphVersion, entries: logs }, null, 2), "meta_catalog_api_log.json", "application/json;charset=utf-8")}><Download size={14} /> Скачать лог</button></div>}
  </section>;
}

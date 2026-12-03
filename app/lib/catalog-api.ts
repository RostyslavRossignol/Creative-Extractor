import type { MetaApiLogEntry } from "./meta-api";

// Catalog reads through the Graph API. Every call here is a GET: the extractor
// never changes a catalog. Reading catalogs and product sets needs the token's
// catalog_management permission AND the catalog assigned to the system user;
// ads_read alone sees only the set IDs that ads already use.

export type GraphContext = {
  token: string;
  version: string;
  signal?: AbortSignal;
  onLog?: (entry: MetaApiLogEntry) => void;
  fetchImpl?: typeof fetch;
};

export type GraphErrorBody = { message?: string; type?: string; code?: number; error_subcode?: number; error_user_msg?: string };

export class GraphRequestError extends Error {
  code: number | null;
  subcode: number | null;
  status: number | null;
  raw: string;
  constructor(message: string, error: GraphErrorBody | null, status: number | null) {
    super(message);
    this.name = "GraphRequestError";
    this.code = error?.code ?? null;
    this.subcode = error?.error_subcode ?? null;
    this.status = status;
    this.raw = error?.message ?? "";
  }
}

export const CATALOG_PERMISSION = "catalog_management";
export const CATALOG_TOKEN_STEPS = [
  "Business Settings (Настройки компании) → Пользователи → Системные пользователи → выберите системного пользователя, токен которого вставляете.",
  "«Назначить ресурсы» → Каталоги → отметьте нужный каталог и дайте право «Управлять каталогом» (или хотя бы «Реклама»).",
  "Там же нажмите «Создать токен», выберите приложение и при генерации обязательно отметьте catalog_management, а также ads_management, ads_read и business_management.",
  "Скопируйте новый токен и вставьте его сюда. Старый токен без catalog_management каталоги не увидит — его нужно перевыпустить, дописать разрешение в него нельзя.",
];

// Russian explanations for the errors that catalog reads actually return.
export function explainCatalogError(error: GraphErrorBody | null | undefined, status: number | null, subject = "каталог"): string {
  if (!error) return `Meta API вернул HTTP ${status ?? "без ответа"}.`;
  const message = error.message ?? "";
  const tail = [error.code ? `код ${error.code}` : "", error.error_subcode ? `подкод ${error.error_subcode}` : ""].filter(Boolean).join(", ");
  const said = `Ответ Meta: «${message || "без текста"}»${tail ? ` (${tail})` : ""}.`;
  if (error.code === 190) return `Токен недействителен или истёк — создайте новый токен системного пользователя с catalog_management. ${said}`;
  if (/not been approved to use this api|not approved|requires? .*catalog_management|catalog_management/i.test(message)) {
    return `У токена нет разрешения catalog_management, или приложение, через которое он выпущен, не допущено к API каталогов. Перевыпустите токен системного пользователя с галочкой catalog_management; если ошибка останется — добавьте catalog_management в приложение (App Review → Разрешения и функции). ${said}`;
  }
  if (error.error_subcode === 1487831) return `Набор товаров не загружается: он удалён или недоступен этому токену. Проверьте, что каталог назначен системному пользователю. ${said}`;
  if (error.code === 100 && error.error_subcode === 33) {
    return `Meta не показывает ${subject}: либо ID неверный, либо каталог не назначен системному пользователю, либо у токена нет catalog_management. Назначьте каталог системному пользователю и выпустите токен с catalog_management. ${said}`;
  }
  const code = error.code ?? 0;
  if (code === 10 || (code >= 200 && code < 300)) {
    return `Недостаточно прав: токену нужен catalog_management, а каталог должен быть назначен системному пользователю. ${said}`;
  }
  if ([4, 17, 32, 613, 80009, 80014].includes(code)) {
    return `Meta временно ограничила частоту запросов. Подождите пару минут и повторите. ${said}`;
  }
  return `${message || `Meta API вернул HTTP ${status}`}${tail ? ` (${tail})` : ""}`;
}

function withoutSecrets(url: string): string {
  return url.replace(/([?&](?:access_token|appsecret_proof)=)[^&]*/gi, "$1[REDACTED]");
}

let logPage = 0;

export async function graphGet<T>(context: GraphContext, pathOrUrl: string, params: Record<string, string> = {}, subject?: string): Promise<T> {
  const url = /^https?:\/\//i.test(pathOrUrl)
    ? withoutSecrets(pathOrUrl)
    : `https://graph.facebook.com/${context.version}/${pathOrUrl.replace(/^\//, "")}${Object.keys(params).length ? `?${new URLSearchParams(params)}` : ""}`;
  const doFetch = context.fetchImpl ?? fetch;
  const startedAt = Date.now();
  const page = (logPage += 1);
  const log = (status: number | null, statusText: string, ok: boolean, body: unknown) => context.onLog?.({
    page, timestamp: new Date().toISOString(), durationMs: Date.now() - startedAt,
    request: { method: "GET", url: withoutSecrets(url) }, response: { status, statusText, ok, body },
  });
  if (!context.token.trim()) throw new GraphRequestError("Токен не вставлен.", null, null);
  let response: Response;
  try {
    response = await doFetch(url, { method: "GET", headers: { Authorization: `Bearer ${context.token.trim()}` }, cache: "no-store", signal: context.signal });
  } catch (reason) {
    log(null, "NETWORK_ERROR", false, { error: reason instanceof Error ? reason.message : String(reason) });
    if (reason instanceof DOMException && reason.name === "AbortError") throw reason;
    throw new GraphRequestError("Не удалось связаться с Meta API — проверьте интернет и прокси.", null, null);
  }
  const text = await response.text();
  let payload: { error?: GraphErrorBody } & Record<string, unknown>;
  try { payload = JSON.parse(text); } catch {
    log(response.status, response.statusText, response.ok, { nonJsonBody: text.slice(0, 2000) });
    throw new GraphRequestError(`Meta API вернул не-JSON ответ (HTTP ${response.status}).`, null, response.status);
  }
  log(response.status, response.statusText, response.ok, payload);
  if (!response.ok || payload.error) {
    throw new GraphRequestError(explainCatalogError(payload.error ?? null, response.status, subject), payload.error ?? null, response.status);
  }
  return payload as T;
}

type GraphPage<T> = { data?: T[]; paging?: { next?: string } };

export async function graphCollect<T>(context: GraphContext, path: string, params: Record<string, string>, maxPages = 10, subject?: string): Promise<{ items: T[]; truncated: boolean }> {
  const items: T[] = [];
  let next: string | undefined = path;
  let first = true;
  const seen = new Set<string>();
  for (let pageNumber = 0; next && pageNumber < maxPages; pageNumber += 1) {
    if (seen.has(next)) break;
    seen.add(next);
    const page: GraphPage<T> = await graphGet<GraphPage<T>>(context, next, first ? params : {}, subject);
    first = false;
    items.push(...(page.data ?? []));
    next = page.paging?.next;
  }
  return { items, truncated: Boolean(next) };
}

// Meta's own words for the error, as the token check shows them.
function metaSaid(error: GraphRequestError): string {
  const tail = [error.code ? `код ${error.code}` : "", error.subcode ? `подкод ${error.subcode}` : ""].filter(Boolean).join(", ");
  return `Ответ Meta: «${error.raw || error.message}»${tail ? ` (${tail})` : ""}.`;
}

export type CatalogAccessState = "ok" | "missing" | "invalid" | "error";
export type CatalogAccessCheck = {
  state: CatalogAccessState;
  granted: string[];
  declined: string[];
  identity: { id: string; name?: string } | null;
  message: string;
  details: string | null;
};

// What the token can do, read from me/permissions: the one place Meta says
// whether catalog_management was ticked when the token was generated.
export async function checkCatalogAccess(context: GraphContext): Promise<CatalogAccessCheck> {
  let identity: CatalogAccessCheck["identity"] = null;
  try {
    identity = await graphGet<{ id: string; name?: string }>(context, "me", { fields: "id,name" }, "владельца токена");
  } catch (reason) {
    const error = reason instanceof GraphRequestError ? reason : null;
    if (error?.code === 190) return { state: "invalid", granted: [], declined: [], identity: null, message: "Токен недействителен или истёк. Создайте новый токен системного пользователя с catalog_management.", details: metaSaid(error) };
    if (!(error && error.code === 100)) return { state: "error", granted: [], declined: [], identity: null, message: "Не удалось проверить токен.", details: reason instanceof Error ? reason.message : String(reason) };
  }
  let permissions: { permission: string; status: string }[] = [];
  try {
    permissions = (await graphGet<{ data?: { permission: string; status: string }[] }>(context, "me/permissions", {}, "разрешения токена")).data ?? [];
  } catch (reason) {
    const error = reason instanceof GraphRequestError ? reason : null;
    if (error?.code === 190) return { state: "invalid", granted: [], declined: [], identity, message: "Токен недействителен или истёк. Создайте новый токен системного пользователя с catalog_management.", details: metaSaid(error) };
    return { state: "error", granted: [], declined: [], identity, message: "Meta не отдала список разрешений токена.", details: reason instanceof Error ? reason.message : String(reason) };
  }
  const granted = permissions.filter((item) => item.status === "granted").map((item) => item.permission).sort();
  const declined = permissions.filter((item) => item.status !== "granted").map((item) => item.permission).sort();
  if (!granted.includes(CATALOG_PERMISSION)) {
    return {
      state: "missing", granted, declined, identity,
      message: declined.includes(CATALOG_PERMISSION)
        ? "Разрешение catalog_management у этого токена отклонено. Каталоги и наборы не подтянутся."
        : "У этого токена НЕТ разрешения catalog_management. Каталоги и наборы не подтянутся.",
      details: `Разрешения токена: ${granted.join(", ") || "нет ни одного"}.`,
    };
  }
  return { state: "ok", granted, declined, identity, message: "catalog_management подключён — токен может читать каталоги.", details: `Разрешения токена: ${granted.join(", ")}.` };
}

export type CatalogInfo = {
  id: string;
  name: string;
  productCount?: number;
  businessName?: string;
  source: "assigned" | "owned" | "client" | "file";
};

type RawCatalog = { id: string; name?: string; product_count?: number; business?: { id?: string; name?: string } };
const CATALOG_FIELDS = "id,name,product_count,business{id,name}";

// Every catalog the token can advertise with: the ones assigned to the system
// user, the ad account's business's own and client catalogs, and any catalog
// the file names. Each source fails on its own; one error does not hide the rest.
export async function fetchCatalogs(context: GraphContext, options: { accountId?: string; fileCatalogIds?: string[] } = {}): Promise<{ catalogs: CatalogInfo[]; errors: string[] }> {
  const found = new Map<string, CatalogInfo>();
  const errors: string[] = [];
  const add = (raw: RawCatalog, source: CatalogInfo["source"]) => {
    if (!raw?.id || found.has(raw.id)) return;
    found.set(raw.id, { id: raw.id, name: raw.name?.trim() || `Каталог ${raw.id}`, productCount: raw.product_count, businessName: raw.business?.name, source });
  };
  const attempt = async (label: string, run: () => Promise<void>) => {
    try { await run(); } catch (reason) { errors.push(`${label}: ${reason instanceof Error ? reason.message : String(reason)}`); }
  };
  await attempt("Каталоги, назначенные системному пользователю", async () => {
    const { items } = await graphCollect<RawCatalog>(context, "me/assigned_product_catalogs", { fields: CATALOG_FIELDS, limit: "100" }, 5, "каталоги системного пользователя");
    items.forEach((item) => add(item, "assigned"));
  });
  const accountId = options.accountId?.replace(/^act_/i, "").trim();
  if (accountId) {
    await attempt(`Бизнес кабинета act_${accountId}`, async () => {
      const account = await graphGet<{ business?: { id?: string; name?: string } }>(context, `act_${accountId}`, { fields: "business{id,name}" }, `кабинет act_${accountId}`);
      const businessId = account.business?.id;
      if (!businessId) return;
      await attempt(`Каталоги бизнеса ${account.business?.name ?? businessId}`, async () => {
        const { items } = await graphCollect<RawCatalog>(context, `${businessId}/owned_product_catalogs`, { fields: CATALOG_FIELDS, limit: "100" }, 5, "каталоги бизнеса");
        items.forEach((item) => add(item, "owned"));
      });
      await attempt(`Клиентские каталоги бизнеса ${account.business?.name ?? businessId}`, async () => {
        const { items } = await graphCollect<RawCatalog>(context, `${businessId}/client_product_catalogs`, { fields: CATALOG_FIELDS, limit: "100" }, 5, "клиентские каталоги бизнеса");
        items.forEach((item) => add(item, "client"));
      });
    });
  }
  for (const id of options.fileCatalogIds ?? []) {
    if (found.has(id)) continue;
    await attempt(`Каталог ${id} из файла`, async () => add(await graphGet<RawCatalog>(context, id, { fields: CATALOG_FIELDS }, `каталог ${id}`), "file"));
  }
  return { catalogs: [...found.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), errors };
}

export type RawProductSet = { id: string; name?: string; product_count?: number; product_catalog?: { id?: string; name?: string } };

export async function fetchProductSets(context: GraphContext, catalogId: string): Promise<{ sets: RawProductSet[]; truncated: boolean }> {
  const { items, truncated } = await graphCollect<RawProductSet>(context, `${catalogId}/product_sets`, { fields: "id,name,product_count", limit: "100" }, 10, `каталог ${catalogId}`);
  return { sets: items, truncated };
}

// A few product names of a set, to tell its language when the set's own name
// does not say it.
export async function fetchProductNames(context: GraphContext, setId: string, limit = 8): Promise<string[]> {
  const page = await graphGet<{ data?: { name?: string }[] }>(context, `${setId}/products`, { fields: "name", limit: String(limit) }, `набор ${setId}`);
  return (page.data ?? []).map((item) => item.name ?? "").filter(Boolean);
}

export async function fetchProductSet(context: GraphContext, setId: string): Promise<RawProductSet> {
  return graphGet<RawProductSet>(context, setId, { fields: "id,name,product_count,product_catalog{id,name}" }, `набор ${setId}`);
}

// The product sets the ads of an ad account already use, read with ads_read:
// works even without catalog_management, but gives only IDs (and the names of
// the ads that use them), and only the sets someone has already advertised.
export async function fetchAccountProductSets(context: GraphContext, accountId: string): Promise<{ sets: { id: string; adNames: string[]; catalogId?: string }[]; truncated: boolean }> {
  const cleanId = accountId.replace(/^act_/i, "").trim();
  type RawAd = { name?: string; creative?: { product_set_id?: string }; campaign?: { promoted_object?: { product_catalog_id?: string } } };
  const { items, truncated } = await graphCollect<RawAd>(context, `act_${cleanId}/ads`, { fields: "name,creative{product_set_id},campaign{promoted_object}", limit: "200" }, 10, `объявления кабинета act_${cleanId}`);
  const sets = new Map<string, { id: string; adNames: string[]; catalogId?: string }>();
  for (const ad of items) {
    const id = ad.creative?.product_set_id;
    if (!id) continue;
    const set = sets.get(id) ?? { id, adNames: [], catalogId: ad.campaign?.promoted_object?.product_catalog_id };
    if (ad.name && !set.adNames.includes(ad.name)) set.adNames.push(ad.name);
    if (!set.catalogId) set.catalogId = ad.campaign?.promoted_object?.product_catalog_id;
    sets.set(id, set);
  }
  return { sets: [...sets.values()], truncated };
}

// ── The ad account's pixels ─────────────────────────────────────────────────
// The ad account's pixels (act_X/adspixels). The token's ordinary ads_read is
// enough: no permission of its own, unlike catalogs. A pixel shows when it is
// shared with the account or assigned to the system user; one that is not, Meta
// simply does not list.

export type AccountPixel = {
  id: string;
  name?: string;
  last_fired_time?: string;
  is_unavailable?: boolean;
  owner_business?: { id?: string; name?: string };
};

export const PIXEL_FIELDS = "id,name,last_fired_time,is_unavailable,owner_business{id,name}";

export function explainPixelError(error: GraphRequestError, accountId: string): string {
  const said = `Ответ Meta: «${error.raw || error.message}»${error.code ? ` (код ${error.code}${error.subcode ? `, подкод ${error.subcode}` : ""})` : ""}.`;
  if (error.code === 190) return `Токен недействителен или истёк — вставьте новый токен системного пользователя. ${said}`;
  if ((error.code === 100 && error.subcode === 33) || error.code === 10 || (error.code !== null && error.code >= 200 && error.code < 300)) {
    return `Meta не показывает пиксели кабинета act_${accountId}: у токена нет доступа к этому кабинету (нужен ads_read или ads_management и кабинет, назначенный системному пользователю). ${said}`;
  }
  if (error.code !== null && [4, 17, 32, 613, 80009, 80014].includes(error.code)) return `Meta временно ограничила частоту запросов. Подождите пару минут и повторите. ${said}`;
  return error.raw ? said : error.message;
}

export async function fetchAccountPixels(context: GraphContext, accountId: string): Promise<AccountPixel[]> {
  const id = accountId.replace(/^act_/i, "").trim();
  if (!/^\d{5,25}$/.test(id)) throw new Error("Укажите ID рекламного кабинета — пиксели читаются из него.");
  try {
    const { items } = await graphCollect<AccountPixel>(context, `act_${id}/adspixels`, { fields: PIXEL_FIELDS, limit: "100" }, 5, `пиксели кабинета act_${id}`);
    return items;
  } catch (reason) {
    if (reason instanceof GraphRequestError) throw new Error(explainPixelError(reason, id));
    throw reason;
  }
}

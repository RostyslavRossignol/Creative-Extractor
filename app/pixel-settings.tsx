"use client";

import { useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, Database, Info, KeyRound, Loader2, RefreshCw, Target } from "lucide-react";
import StyledSelect, { type StyledOption } from "./styled-select";
import { fetchAccountPixels, type AccountPixel } from "./lib/catalog-api";
import type { GraphVersion, MetaApiLogEntry } from "./lib/meta-api";
import { MAIN_EVENTS, parseAttributionSpec, type AdSetReport, type AdSetSummary } from "./lib/adset-settings";

export type PixelChoice = { pixelId: string; event: string; replaceLinkPixels: boolean };

const EVENT_LABELS: Record<string, string> = {
  COMPLETE_REGISTRATION: "Завершение регистрации", PURCHASE: "Покупка", LEAD: "Лид", CONTENT_VIEW: "Просмотр контента",
};
const eventLabel = (code: string) => EVENT_LABELS[code] ?? code;

function windowsLabel(raw: string) {
  const windows = parseAttributionSpec(raw);
  if (!windows) return "не читается";
  return windows.map((window) => window.kind === "click" ? `${window.days} дн. клик` : window.kind === "view" ? `${window.days} дн. просмотр`
    : window.kind === "engaged" ? `${window.days} дн. вовлечённый просмотр` : `${window.days} дн. ${window.eventType}`).join(" · ") || "нет";
}

function fired(time?: string) {
  const at = time ? Date.parse(time) : NaN;
  if (!Number.isFinite(at)) return "ни разу не срабатывал";
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60000));
  if (minutes < 60) return `срабатывал ${minutes} мин назад`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `срабатывал ${hours} ч назад` : `срабатывал ${Math.round(hours / 24)} дн. назад`;
}

// Recommended, as the landing link is, and never required: with nothing chosen the file downloads
// exactly as before. Pixels are read with the ordinary ads_read token (act_X/adspixels).
export default function PixelSettings({ summary, choice, onChoice, report, token, onTokenChange, accountId, accountHint, onAccountInput, graphVersion, onLog, disabled }: {
  summary: AdSetSummary;
  choice: PixelChoice;
  onChoice: (next: Partial<PixelChoice>) => void;
  report: AdSetReport;
  token: string;
  onTokenChange: (token: string) => void;
  accountId: string;
  accountHint: string;
  onAccountInput: (value: string) => void;
  graphVersion: GraphVersion;
  onLog: (entry: MetaApiLogEntry) => void;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<{ account: string; pixels: AccountPixel[] } | null>(null);
  const pixels = useMemo(() => loaded && loaded.account === accountId ? loaded.pixels : [], [loaded, accountId]);

  const sorted = useMemo(() => [...pixels].sort((a, b) =>
    Number(Boolean(a.is_unavailable)) - Number(Boolean(b.is_unavailable))
    || (Date.parse(b.last_fired_time ?? "") || 0) - (Date.parse(a.last_fired_time ?? "") || 0)
    || (a.name ?? a.id).localeCompare(b.name ?? b.id, undefined, { numeric: true })), [pixels]);
  const pixelName = (id: string) => pixels.find((pixel) => pixel.id === id)?.name;
  const pixelOptions: StyledOption[] = [
    { value: "", label: "Не записывать пиксель (колонки останутся пустыми)" },
    ...summary.oldPixelIds.filter((id) => !pixels.some((pixel) => pixel.id === id)).map((id) => ({ value: id, label: `Пиксель исходного файла · ${id}`, hint: "был в исходном файле" })),
    ...sorted.map((pixel) => ({
      value: pixel.id,
      label: `${pixel.name || "Без названия"} · ${pixel.id}`,
      hint: [pixel.is_unavailable ? "недоступен" : fired(pixel.last_fired_time), summary.oldPixelIds.includes(pixel.id) ? "был в исходном файле" : "",
        pixel.owner_business?.name ? `владелец: ${pixel.owner_business.name}` : ""].filter(Boolean).join(" · "),
    })),
  ];
  const fileEvents = summary.events.map((item) => item.value);
  const eventOptions: StyledOption[] = [
    { value: "", label: `Как в исходном файле${fileEvents.length ? ` (${fileEvents.map(eventLabel).join(", ")})` : ""}` },
    ...[...new Set<string>([...MAIN_EVENTS, ...fileEvents])].map((code) => ({ value: code, label: `${eventLabel(code)} · ${code}` })),
  ];

  const loadPixels = async () => {
    if (!token) { setError("Вставьте Access token — пиксели читаются им."); return; }
    if (!accountId) { setError("Укажите ID кабинета — пиксели читаются из него."); return; }
    setBusy(true); setError(null);
    try {
      const found = await fetchAccountPixels({ token, version: graphVersion, onLog }, accountId);
      setLoaded({ account: accountId, pixels: found });
      if (!found.length) setError("Meta не вернула ни одного пикселя этого кабинета: поделитесь пикселем с кабинетом или назначьте его системному пользователю токена.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось загрузить пиксели кабинета.");
    } finally { setBusy(false); }
  };
  const many = (count: number) => summary.adSets > 1 ? ` (адсетов: ${count})` : "";
  return <section className={`pixel-block ${choice.pixelId ? "is-ready" : ""}`}>
    <div className="pixel-block-head"><span className="pixel-block-icon"><Target size={17} /></span><div>
      <b>Пиксель и событие оптимизации <span className="link-fill-badge">рекомендуем</span></b>
      <span>Необязательно, но лучше выбрать здесь: очистка стирает пиксель старой кампании, а выбранный пиксель кабинета сразу запишется во все адсеты и объявления. Можно пропустить — файл скачается и без него, пиксель тогда ставится в Ads Manager. Событие оптимизации и окна атрибуции остаются такими, как в исходной кампании.</span>
    </div></div>

    <div className="pixel-block-body">
      <div className="pixel-was"><span className="pixel-was-title">Было в исходном файле</span>
        <div><small>Пиксель</small><b>{summary.oldPixelIds.length ? summary.oldPixelIds.map((id) => pixelName(id) ? `${pixelName(id)} · ${id}` : id).join(", ") : "нет"}</b></div>
        <div><small>Событие оптимизации</small><b>{summary.events.length ? summary.events.map((item) => `${eventLabel(item.value)}${many(item.adSets)}`).join(", ") : "нет"}</b></div>
        <div><small>Окна атрибуции (Attribution Spec)</small><b>{summary.attributions.length ? summary.attributions.map((item) => `${windowsLabel(item.value)}${summary.attributions.length > 1 ? many(item.adSets) : ""}`).join("; ") : "нет"}</b></div>
        <div><small>Модель: стандартная или инкрементальная</small><b>{summary.incrementalColumn ? `колонка «${summary.incrementalColumn}»: ${summary.incremental.map((item) => `${item.value}${many(item.adSets)}`).join(", ") || "нет"}` : "Meta не выгружает её в файл — смотрите в Ads Manager"}</b></div>
      </div>

      <div className="pixel-grid">
        <label className="api-field"><span><Database size={15} /> ID рекламного кабинета</span><input value={accountId} disabled={busy || disabled} autoComplete="off" placeholder="ID или ссылка Ads Manager" onChange={(event) => onAccountInput(event.target.value)} /><small>{accountHint}</small></label>
        <label className="api-field api-field--token"><span><KeyRound size={15} /> Access token</span><textarea value={token} autoComplete="off" spellCheck={false} disabled={disabled} placeholder="Токен системного пользователя (ads_read достаточно)" onChange={(event) => onTokenChange(event.target.value.trim())} /><small>Тот же токен, что и для креативов; хранится только в этой вкладке</small></label>
      </div>
      <div className="pixel-grid pixel-grid--choice">
        <div className="api-field"><span><Target size={15} /> Пиксель для нового файла</span>
          <div className="pixel-picker">
            <StyledSelect label="Пиксель для нового файла" value={choice.pixelId} options={pixelOptions} disabled={disabled} searchable searchPlaceholder="Название или ID пикселя" emptyText="Ничего не найдено" onChange={(pixelId) => onChoice({ pixelId })} />
            <button type="button" className="secondary-button" disabled={busy || disabled || !token || !accountId} onClick={loadPixels}>{busy ? <Loader2 className="spin" size={15} /> : <RefreshCw size={15} />} {loaded && loaded.account === accountId ? "Обновить список" : "Загрузить пиксели кабинета"}</button>
          </div>
          <small>{busy ? "Загружаем пиксели…" : !token ? "Вставьте Access token выше." : !accountId ? "Укажите ID кабинета — пиксели читаются из него." : pixels.length ? `Пикселей кабинета: ${pixels.length}. Найдите нужный по названию или ID.` : ""}</small>
        </div>
        <div className="api-field"><span><CheckCircle2 size={15} /> Событие оптимизации</span>
          <StyledSelect label="Событие оптимизации" value={choice.event} options={eventOptions} disabled={disabled} onChange={(event) => onChoice({ event })} />
          <small>Окна атрибуции остаются в файле без изменений.</small>
        </div>
      </div>

      {summary.oldPixelIds.length > 0 && <label className="toggle-row pixel-toggle"><input type="checkbox" checked={choice.replaceLinkPixels} onChange={(event) => onChoice({ replaceLinkPixels: event.target.checked })} /><span><b>Заменить старый пиксель и в ссылках</b><small>ID старого пикселя в Link и URL Tags (fbp=, pixel=) поменяется на выбранный.</small></span></label>}

      {error && <div className="notice notice--error"><AlertCircle size={18} /><span>{error}</span></div>}
      <div className={`pixel-note ${choice.pixelId ? "is-ok" : ""}`}>{choice.pixelId ? <CheckCircle2 size={16} /> : <Info size={16} />}<span>
        {choice.pixelId ? `Пиксель ${choice.pixelId} запишется в колонки пикселя: ячеек ${report.pixelCells}.` : "Пиксель не выбран — колонки пикселя останутся пустыми, как после очистки. Его можно поставить потом в Ads Manager."}
        {report.eventCells > 0 && ` Событие сменится в строках: ${report.eventCells}.`}
        {report.linkPixelCells > 0 && ` Старый пиксель заменён в ссылках: ${report.linkPixelCells}.`}
      </span></div>
      {summary.attributions.length > 0 && <div className="pixel-note"><Info size={16} /><span>{summary.incrementalColumn
        ? `Модель атрибуции из колонки «${summary.incrementalColumn}» сохранится как в исходной кампании.`
        : "Окна атрибуции в файле есть и сохраняются как в исходной кампании. А стандартная она или инкрементальная, Meta в экспорт не пишет: такой колонки нет, и «Attribution Spec» у обеих одинаковый. После импорта проверьте модель в настройках адсетов."}</span></div>}
    </div>
  </section>;
}

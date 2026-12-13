/**
 * Tageswetter für die Analyse (nur Anzeige, nichts davon wird in Buchungen oder die Datenbank geschrieben).
 * Quelle 1: Deutscher Wetterdienst über Bright Sky (freie DWD-Daten, ohne Schlüssel).
 * Quelle 2 (Ersatz): Open-Meteo. Ohne Internet: kein Wetter, die Analyse selbst läuft normal weiter.
 * Ergebnisse werden auf dem Gerät zwischengespeichert.
 */
export type WeatherLocation = 'Bregenz' | 'Friedrichshafen';

export const WEATHER_COORDS: Record<WeatherLocation, { lat: number; lon: number }> = {
  Bregenz: { lat: 47.5031, lon: 9.7471 },
  Friedrichshafen: { lat: 47.654, lon: 9.4795 },
};

export interface DayWeather {
  date: string;            // yyyy-mm-dd
  summary: string;         // z. B. „Schneefall“, „trocken, sonnig“
  tMin: number | null;
  tMax: number | null;
  precipMm: number | null;
  snowCm: number | null;
  sunshineH: number | null;
  daylightH?: number | null;
  /** Tagesverlauf (nur DWD): Vormittag / Nachmittag / Abend */
  verlauf?: string | null;
  source: string;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

function dryText(sunshineH: number | null): string {
  if (sunshineH === null) return 'trocken';
  if (sunshineH >= 4) return 'trocken, sonnig';
  if (sunshineH >= 1.5) return 'trocken, teils sonnig';
  return 'trocken, bewölkt';
}

interface BrightSkyHour {
  timestamp?: string; temperature?: number | null; precipitation?: number | null;
  sunshine?: number | null; condition?: string | null;
}

function segmentText(hours: readonly BrightSkyHour[]): string | null {
  if (hours.length === 0) return null;
  const c = (...k: string[]) => hours.filter((h) => h.condition && k.includes(h.condition)).length;
  const precip = hours.reduce((a, h) => a + (typeof h.precipitation === 'number' ? h.precipitation : 0), 0);
  if (c('thunderstorm')) return 'Gewitter';
  if (c('snow', 'sleet')) return 'Schnee';
  if (c('rain') || precip >= 0.3) return 'Regen';
  if (c('fog') >= hours.length / 2) return 'Nebel';
  const sun = hours.reduce((a, h) => a + (typeof h.sunshine === 'number' ? h.sunshine : 0), 0);
  return sun >= 90 ? 'sonnig' : sun >= 20 ? 'teils sonnig' : 'bewölkt';
}

/** Stundenwerte des DWD (Bright Sky) zu einem Tageswert zusammenfassen. */
export function summarizeBrightSky(date: string, hours: readonly BrightSkyHour[]): DayWeather | null {
  const day = hours.filter((h) => typeof h.timestamp === 'string' && h.timestamp.slice(0, 10) === date);
  if (day.length < 6) return null;
  const temps = day.map((h) => h.temperature).filter((v): v is number => typeof v === 'number');
  const precipVals = day.map((h) => h.precipitation).filter((v): v is number => typeof v === 'number');
  const sunVals = day.map((h) => h.sunshine).filter((v): v is number => typeof v === 'number');
  const precip = precipVals.length ? precipVals.reduce((a, b) => a + b, 0) : null;
  const sunshineH = sunVals.length ? sunVals.reduce((a, b) => a + b, 0) / 60 : null;
  const count = (...c: string[]) => day.filter((h) => h.condition && c.includes(h.condition)).length;
  const snowHours = count('snow', 'sleet');
  let summary: string;
  if (count('thunderstorm') > 0) summary = 'Gewitter';
  else if (snowHours >= 1) summary = count('rain') > 0 ? 'Schneeregen / Schnee' : 'Schneefall';
  else if (count('rain') >= 1 || (precip ?? 0) >= 0.3) summary = 'Regen';
  else if (count('fog') >= day.length / 2) summary = 'Nebel';
  else summary = dryText(sunshineH);
  return {
    date, summary,
    tMin: temps.length ? r1(Math.min(...temps)) : null,
    tMax: temps.length ? r1(Math.max(...temps)) : null,
    precipMm: precip === null ? null : r1(precip), snowCm: null,
    sunshineH: sunshineH === null ? null : r1(sunshineH),
    verlauf: (() => {
      const hr = (h: BrightSkyHour) => Number((h.timestamp ?? '').slice(11, 13));
      const seg = (a: number, b: number) => segmentText(day.filter((h) => hr(h) >= a && hr(h) < b));
      const m = seg(6, 12), n = seg(12, 18), e = seg(18, 24);
      return m && n && e ? `Vormittag ${m} · Nachmittag ${n} · Abend ${e}` : null;
    })(),
    source: 'Deutscher Wetterdienst (Bright Sky)',
  };
}

/** WMO-Wettercode (Open-Meteo) in deutschen Text. */
export function wmoText(code: number): string {
  if (code === 0) return 'klarer Himmel';
  if (code === 1) return 'überwiegend klar';
  if (code === 2) return 'teils bewölkt';
  if (code === 3) return 'bedeckt';
  if (code === 45 || code === 48) return 'Nebel';
  if (code >= 51 && code <= 57) return 'Nieselregen';
  if (code === 66 || code === 67) return 'gefrierender Regen';
  if (code >= 61 && code <= 65) return 'Regen';
  if (code >= 71 && code <= 77) return 'Schneefall';
  if (code >= 80 && code <= 82) return 'Regenschauer';
  if (code === 85 || code === 86) return 'Schneeschauer';
  if (code >= 95) return 'Gewitter';
  return 'wechselhaft';
}

interface OpenMeteoDaily {
  time?: string[]; weather_code?: (number | null)[]; temperature_2m_max?: (number | null)[]; temperature_2m_min?: (number | null)[];
  precipitation_sum?: (number | null)[]; snowfall_sum?: (number | null)[]; sunshine_duration?: (number | null)[]; daylight_duration?: (number | null)[];
}

export function summarizeOpenMeteo(date: string, daily: OpenMeteoDaily | undefined): DayWeather | null {
  const i = daily?.time?.indexOf(date) ?? -1;
  if (!daily || i < 0) return null;
  const pick = (a?: (number | null)[]) => (typeof a?.[i] === 'number' ? (a[i] as number) : null);
  const code = pick(daily.weather_code);
  if (code === null) return null;
  const sun = pick(daily.sunshine_duration);
  return {
    date, summary: wmoText(code), tMin: pick(daily.temperature_2m_min) === null ? null : r1(pick(daily.temperature_2m_min)!),
    tMax: pick(daily.temperature_2m_max) === null ? null : r1(pick(daily.temperature_2m_max)!),
    precipMm: pick(daily.precipitation_sum), snowCm: pick(daily.snowfall_sum),
    sunshineH: sun === null ? null : r1(sun / 3600), daylightH: pick(daily.daylight_duration)===null?null:r1(pick(daily.daylight_duration)!/3600), source: 'Open-Meteo',
  };
}

const CACHE_KEY = 'woodmo-weather-v1';
type Cache = Record<string, { at: number; w: DayWeather }>;
function readCache(): Cache { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') as Cache; } catch { return {}; } }
function writeCache(c: Cache) { try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch { /* Zwischenspeicher ist nur eine Hilfe */ } }

const TWO_HOURS = 2 * 3600_000;
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export async function fetchDayWeather(location: WeatherLocation, date: string, fetchFn: typeof fetch = fetch): Promise<DayWeather | null> {
  const key = `${location}|${date}`;
  const cache = readCache();
  const hit = cache[key];
  const settled = date < todayISO();
  if (hit && (settled || Date.now() - hit.at < TWO_HOURS)) return hit.w;
  const { lat, lon } = WEATHER_COORDS[location];
  let result: DayWeather | null = null;
  try {
    const next = new Date(date + 'T12:00:00'); next.setDate(next.getDate() + 1);
    const last = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`;
    const res = await fetchFn(`https://api.brightsky.dev/weather?lat=${lat}&lon=${lon}&date=${date}&last_date=${last}&tz=Europe/Berlin`, { signal: AbortSignal.timeout(8000) });
    if (res.ok) result = summarizeBrightSky(date, ((await res.json()) as { weather?: BrightSkyHour[] }).weather ?? []);
  } catch { /* weiter mit Ersatzquelle */ }
  if (!result) {
    try {
      const base = settled && date < new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10)
        ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast';
      const res = await fetchFn(`${base}?latitude=${lat}&longitude=${lon}&start_date=${date}&end_date=${date}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,sunshine_duration&timezone=Europe%2FBerlin`, { signal: AbortSignal.timeout(8000) });
      if (res.ok) result = summarizeOpenMeteo(date, ((await res.json()) as { daily?: OpenMeteoDaily }).daily);
    } catch { /* kein Wetter verfügbar */ }
  }
  if (result) { cache[key] = { at: Date.now(), w: result }; writeCache(cache); }
  return result;
}

export function weatherDetails(w: DayWeather): string {
  const parts: string[] = [];
  if (w.tMin !== null && w.tMax !== null) parts.push(`${w.tMin.toLocaleString('de-DE')} bis ${w.tMax.toLocaleString('de-DE')} °C`);
  if (w.precipMm !== null) parts.push(w.precipMm > 0 ? `Niederschlag ${w.precipMm.toLocaleString('de-DE')} mm` : 'kein Niederschlag');
  if (w.snowCm) parts.push(`Schnee ${w.snowCm.toLocaleString('de-DE')} cm`);
  if (w.sunshineH !== null) parts.push(`Sonne ${w.sunshineH.toLocaleString('de-DE')} h`);
  return parts.join(' · ');
}

// ---------- Zeiträume (Woche, Monat, Jahr): Tageswerte zusammenfassen ----------
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (date: string, n: number) => { const d = new Date(date + 'T12:00:00'); d.setDate(d.getDate() + n); return iso(d); };

/** Welche Anfragen für einen Zeitraum nötig sind (Archiv für ältere Tage, Vorhersage-Dienst für die letzten Tage). */
export function weatherRangeRequests(start: string, end: string, today: string): { kind: 'archive' | 'recent'; start: string; end: string }[] {
  const last = end > today ? today : end;
  if (start > last) return [];
  const archiveEnd = addDays(today, -8);
  const out: { kind: 'archive' | 'recent'; start: string; end: string }[] = [];
  if (start <= archiveEnd) out.push({ kind: 'archive', start, end: last < archiveEnd ? last : archiveEnd });
  if (last > archiveEnd) out.push({ kind: 'recent', start: start > addDays(archiveEnd, 1) ? start : addDays(archiveEnd, 1), end: last });
  return out;
}

const DAILY = 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,sunshine_duration,daylight_duration';

export async function fetchRangeWeather(location: WeatherLocation, start: string, end: string, fetchFn: typeof fetch = fetch): Promise<DayWeather[] | null> {
  const today = todayISO();
  const key = `R|${location}|${start}|${end}`;
  const cache = readCache();
  const hit = (cache as unknown as Record<string, { at: number; days: DayWeather[] }>)[key];
  const settled = end < addDays(today, -8);
  if (hit && (settled || Date.now() - hit.at < TWO_HOURS)) return hit.days;
  const { lat, lon } = WEATHER_COORDS[location];
  const days: DayWeather[] = [];
  try {
    for (const part of weatherRangeRequests(start, end, today)) {
      const base = part.kind === 'archive' ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast';
      const res = await fetchFn(`${base}?latitude=${lat}&longitude=${lon}&start_date=${part.start}&end_date=${part.end}&daily=${DAILY}&timezone=Europe%2FBerlin`, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) continue;
      const daily = ((await res.json()) as { daily?: OpenMeteoDaily }).daily;
      for (const date of daily?.time ?? []) { const w = summarizeOpenMeteo(date, daily); if (w) days.push(w); }
    }
  } catch { /* Teilergebnis bleibt */ }
  if (!days.length) return null;
  days.sort((a, b) => a.date.localeCompare(b.date));
  (cache as unknown as Record<string, unknown>)[key] = { at: Date.now(), days };
  writeCache(cache);
  return days;
}

export interface RangeWeather {
  days: number;          // Tage mit Wetterdaten
  totalDays: number;     // Tage des Zeitraums (bis heute)
  tMinAvg: number | null; tMaxAvg: number | null;
  precipSum: number; snowSum: number; sunAvgH: number | null;
  dry: number; rain: number; snow: number; sunny: number;
}

const isSnowDay = (w: DayWeather) => (w.snowCm ?? 0) >= 0.1 || /Schnee/.test(w.summary);
const isRainDay = (w: DayWeather) => !isSnowDay(w) && ((w.precipMm ?? 0) >= 0.3 || /Regen|Nieselregen|Gewitter/.test(w.summary));
const isSunnyDay = (w: DayWeather) => !isSnowDay(w) && !isRainDay(w) && w.sunshineH !== null && (w.daylightH ? w.sunshineH / w.daylightH >= 0.5 : w.sunshineH >= 4);

export function summarizeRange(days: readonly DayWeather[], totalDays: number): RangeWeather {
  const avg = (vals: (number | null)[]) => { const v = vals.filter((x): x is number => typeof x === 'number'); return v.length ? r1(v.reduce((a, b) => a + b, 0) / v.length) : null; };
  const snow = days.filter(isSnowDay).length, rain = days.filter(isRainDay).length;
  return {
    days: days.length, totalDays,
    tMinAvg: avg(days.map((d) => d.tMin)), tMaxAvg: avg(days.map((d) => d.tMax)),
    precipSum: r1(days.reduce((a, d) => a + (d.precipMm ?? 0), 0)), snowSum: r1(days.reduce((a, d) => a + (d.snowCm ?? 0), 0)),
    sunAvgH: avg(days.map((d) => d.sunshineH)),
    dry: days.length - snow - rain, rain, snow, sunny: days.filter(isSunnyDay).length,
  };
}

export function rangeWeatherText(r: RangeWeather): string {
  const n = (v: number) => v.toLocaleString('de-DE');
  const parts: string[] = [];
  if (r.tMinAvg !== null && r.tMaxAvg !== null) parts.push(`Ø ${n(r.tMinAvg)} bis ${n(r.tMaxAvg)} °C`);
  if (r.sunAvgH !== null) parts.push(`Sonne Ø ${n(r.sunAvgH)} h/Tag`);
  parts.push(`Niederschlag gesamt ${n(r.precipSum)} mm`);
  if (r.snowSum > 0) parts.push(`Schnee gesamt ${n(r.snowSum)} cm`);
  parts.push(`${r.dry} trockene Tage (davon ${r.sunny} sonnig), ${r.rain} Regentage, ${r.snow} Schneetage`);
  return parts.join(' · ');
}

export { iso as weatherIso };

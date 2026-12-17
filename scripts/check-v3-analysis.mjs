// 13.12.: Tages-/Wochen-/Monats-/Jahresanalyse: Summen müssen zum Journal passen.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeAnalysis } from '../src/lib/journalAnalysis.ts';

const mk = (id, location, timestamp, price, paymentMethod = 'cash') => ({ id, location, timestamp, subtotal: price, total: price + 3, totalPfand: 3, totalNet: 0, totalTax: 0, taxByRate: {}, paymentMethod,
  items: [{ name: 'Glühwein', price, quantity: 1, pfand: 3, categoryId: 'c', taxRate: 19, taxAmount: 0, netPrice: 0 }] });
const d = (day, h, m = 0) => new Date(2026, 11, day, h, m).getTime();
const tx = [mk('a', 'Bregenz', d(3, 18), 4.5), mk('b', 'Bregenz', d(3, 18, 1), 4.5, 'card'), mk('c', 'Friedrichshafen', d(8, 12), 9), mk('d', 'Bregenz', d(13, 10), 6), mk('e', 'Bregenz', d(1, 10), 5)];
const st = [{ id: 's', originalTransactionId: 'a', location: 'Bregenz', paymentMethod: 'cash', grossAmount: 7.5, timestamp: d(8, 9), cashSessionId: 'x', employeeId: 'e', employeeName: 't', reason: 'r', originalSnapshot: tx[0] }];
const cats = [{ id: 'c', name: 'Getränke' }];
const run = (kind, day, loc = 'all') => computeAnalysis(tx, st, cats, kind, d(day, 12), loc);

for (const loc of ['all', 'Bregenz', 'Friedrichshafen']) {
  const days = Array.from({ length: 13 }, (_, i) => run('day', i + 1, loc).revenue).reduce((x, y) => x + y, 0);
  assert.equal(Math.round(days * 100), Math.round(run('month', 13, loc).revenue * 100), `Tage = Monat (${loc})`);
  assert.equal(run('month', 13, loc).revenue, run('year', 13, loc).revenue, `Monat = Jahr (${loc})`);
  for (const k of ['day', 'week', 'month', 'year']) assert.ok(run(k, 13, loc).bucketsMatchTotal, `${k} Abschnitte = Gesamt (${loc})`);
}
assert.equal(run('month', 13).revenue, 24.5);
assert.equal(run('week', 13).revenue, 10.5);
assert.equal(run('week', 13).bucketCount, 7);
assert.equal(run('year', 13).bucketCount, 12);
assert.equal(run('day', 13).bucketCount, 24);
assert.equal(computeAnalysis(tx, st, cats, 'month', new Date(2026, 1, 10).getTime(), 'all').bucketCount, 28);
assert.equal(run('month', 13, 'Bregenz').revenue + run('month', 13, 'Friedrichshafen').revenue, run('month', 13).revenue);
assert.equal(run('day', 3).avgGapSeconds, 60);
// Beschriftungen: Wochentag + Datum statt nackter Nummern (Dez 2026: 1.12. = Dienstag)
assert.equal(run('month', 13).buckets[0].fullLabel, 'Di 01.12.');
assert.equal(run('month', 13).buckets[30].fullLabel, 'Do 31.12.');
assert.equal(run('week', 13).buckets[0].fullLabel, 'Mo 07.12.');
assert.equal(run('day', 13).buckets[17].fullLabel, '17–18 Uhr');
assert.equal(run('year', 13).buckets[11].fullLabel, 'Dezember');
assert.ok(run('month', 13).buckets.every((b, i, arr) => i === 0 || b.startTs > arr[i - 1].startTs), 'Abschnitte zeitlich aufsteigend');

const dlg = readFileSync(new URL('../src/components/Journal/AnalysisDialog.tsx', import.meta.url), 'utf8');
assert.match(dlg, /nur Auswertung, es wird nichts verändert/);
assert.doesNotMatch(dlg, /Abschnitte\)/, 'keine „31 Abschnitte“-Überschrift mehr');
assert.match(dlg, /bis heute/, 'Zukunftstage werden nicht angezeigt');
for (const t of ['Balken','Linie','Kreis','aria-expanded','LOCATION_COLORS']) assert.match(dlg, new RegExp(t));
const screen = readFileSync(new URL('../src/components/Journal/JournalScreen.tsx', import.meta.url), 'utf8');
for (const l of ['Tagesanalyse', 'Wochenanalyse', 'Monatsanalyse', 'Jahresanalyse']) assert.match(screen, new RegExp(l));
assert.match(screen, /reine Pfand-Bons/); assert.match(screen, /Tag ihrer Eröffnung/);
const wx = await import('../src/lib/weather.ts');
const hrs = (cond, sun = 0, p = 0, t = 0) => Array.from({ length: 24 }, (_, h) => ({ timestamp: `2026-12-12T${String(h).padStart(2, '0')}:00:00+01:00`, condition: cond(h), sunshine: sun, precipitation: p, temperature: t + (h === 14 ? 3 : 0) }));
assert.equal(wx.summarizeBrightSky('2026-12-12', hrs((h) => h > 10 && h < 14 ? 'snow' : 'dry', 0, 0.2, -2)).summary, 'Schneefall');
assert.equal(wx.summarizeBrightSky('2026-12-12', hrs(() => 'dry', 30, 0, 1)).summary, 'trocken, sonnig');
assert.equal(wx.summarizeBrightSky('2026-12-12', hrs(() => 'dry', 0, 0, 1)).summary, 'trocken, bewölkt');
assert.equal(wx.summarizeBrightSky('2026-12-12', hrs((h) => h === 9 ? 'rain' : 'dry', 0, 0.1, 5)).summary, 'Regen');
assert.equal(wx.summarizeBrightSky('2026-12-13', hrs(() => 'dry')), null);
assert.equal(wx.wmoText(73), 'Schneefall'); assert.equal(wx.wmoText(0), 'klarer Himmel'); assert.equal(wx.wmoText(95), 'Gewitter');
const om = wx.summarizeOpenMeteo('2026-12-12', { time: ['2026-12-12'], weather_code: [71], temperature_2m_max: [1.2], temperature_2m_min: [-3.4], precipitation_sum: [4], snowfall_sum: [3.5], sunshine_duration: [7200] });
assert.equal(om.summary, 'Schneefall'); assert.equal(om.sunshineH, 2);
// Ersatzquelle: Bright Sky fällt aus -> Open-Meteo
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
const fake = async (url) => String(url).includes('brightsky') ? { ok: false } : { ok: true, json: async () => ({ daily: { time: ['2026-12-12'], weather_code: [0], temperature_2m_max: [4], temperature_2m_min: [-1], precipitation_sum: [0], snowfall_sum: [0], sunshine_duration: [18000] } }) };
assert.equal((await wx.fetchDayWeather('Bregenz', '2026-12-12', fake)).source, 'Open-Meteo');
assert.equal(await wx.fetchDayWeather('Bregenz', '2026-12-12', async () => { throw new Error('offline'); }), null);
assert.match(dlg, /Wetter nicht verfügbar/);
assert.match(wx.summarizeBrightSky('2026-12-12', hrs((h) => h > 10 && h < 14 ? 'snow' : 'dry', 0, 0.2, -2)).verlauf, /Vormittag .* Nachmittag .* Abend/);
assert.deepEqual(wx.weatherRangeRequests('2026-12-07', '2026-12-13', '2026-12-13'), [{ kind: 'recent', start: '2026-12-07', end: '2026-12-13' }]);
const rq = wx.weatherRangeRequests('2026-01-01', '2026-12-31', '2026-12-13');
assert.equal(rq.length, 2); assert.equal(rq[0].end, '2026-12-05'); assert.equal(rq[1].start, '2026-12-06'); assert.equal(rq[1].end, '2026-12-13');
assert.deepEqual(wx.weatherRangeRequests('2027-01-01', '2027-01-31', '2026-12-13'), []);
const mkw = (d, o) => ({ date: d, summary: 'x', tMin: 0, tMax: 4, precipMm: 0, snowCm: 0, sunshineH: 1, daylightH: 8, source: 't', ...o });
const rw = wx.summarizeRange([mkw('2026-12-07', { snowCm: 2, summary: 'Schneefall', precipMm: 3 }), mkw('2026-12-08', { precipMm: 5, summary: 'Regen' }), mkw('2026-12-09', { sunshineH: 6 }), mkw('2026-12-10', { tMin: 2, tMax: 6 })], 7);
assert.equal(rw.days, 4); assert.equal(rw.snow, 1); assert.equal(rw.rain, 1); assert.equal(rw.dry, 2); assert.equal(rw.sunny, 1);
assert.equal(rw.precipSum, 8); assert.equal(rw.snowSum, 2); assert.equal(rw.tMinAvg, 0.5); assert.equal(rw.tMaxAvg, 4.5);
assert.match(wx.rangeWeatherText(rw), /1 Schneetage/);
const fakeRange = async (url) => { const u = new URL(url); const s = new Date(u.searchParams.get('start_date') + 'T12:00:00'), e = new Date(u.searchParams.get('end_date') + 'T12:00:00'); const time = []; for (const d = new Date(s); d <= e; d.setDate(d.getDate() + 1)) time.push(d.toISOString().slice(0, 10)); const f = (v) => time.map(() => v); return { ok: true, json: async () => ({ daily: { time, weather_code: f(3), temperature_2m_max: f(5), temperature_2m_min: f(0), precipitation_sum: f(0), snowfall_sum: f(0), sunshine_duration: f(7200), daylight_duration: f(28800) } }) }; };
const rr = await wx.fetchRangeWeather('Friedrichshafen', '2026-12-07', '2026-12-13', fakeRange);
assert.equal(rr.length, 7); assert.equal(new Set(rr.map((d) => d.date)).size, 7);
console.log('analysis ok');

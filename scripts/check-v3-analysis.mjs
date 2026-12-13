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

const dlg = readFileSync(new URL('../src/components/Journal/AnalysisDialog.tsx', import.meta.url), 'utf8');
assert.match(dlg, /nur Auswertung, es wird nichts verändert/);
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
console.log('analysis ok');

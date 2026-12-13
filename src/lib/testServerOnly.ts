/** 13.12.: Nur der Testserver (testwoodmo.github.io, localhost) – nie Live. Dort dürfen offene Kassen den Reset nicht blockieren. */
export function isTestServerOrigin(origin: string = typeof location === 'undefined' ? '' : location.origin): boolean {
  return origin === 'https://testwoodmo.github.io' || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

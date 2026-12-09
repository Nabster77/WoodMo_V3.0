import type { Location, Product } from '../types';

/** 3.47.9: Artikel kann auf einen Standort beschränkt werden (z. B. „Glühwein-Deal“ nur Friedrichshafen).
 * Ohne Angabe wird an beiden Standorten verkauft (bisheriges Verhalten). */
export function soldAt(product: Pick<Product, 'onlyLocation'>, location: Location): boolean {
  return !product.onlyLocation || product.onlyLocation === location;
}

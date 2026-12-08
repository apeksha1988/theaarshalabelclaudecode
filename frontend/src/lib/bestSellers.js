// Curated "Best Sellers" list — no database, edit this file to change what shows
// under the Best Sellers tile / /shop?bestsellers=1. Mirrors the pattern of
// lib/stock.js (sold-out) and lib/newArrivals.js (new in).
//
// Add or remove a product_id as your popular pieces change. Keep it to your
// genuinely top-selling / most-loved sets.
export const BEST_SELLER_IDS = new Set([
  'prod_9c114c150a99', // Ruhani Ruby Peacock Heritage Necklace Set
  'prod_ee13ecea43b5', // Ruhani Ruby Necklace Set
  'prod_39c78f59c568', // Ruby Blossom Pendant Necklace Set
  'prod_d1e64363dd84', // Ruby Royale Victorian Choker Set
  'prod_9b9f071280cc', // Meher Crystal Necklace Set
  'prod_8bfc94ce9e54', // Emerald Bloom Statement Collar Set
]);

export function isBestSeller(product) {
  if (!product) return false;
  return BEST_SELLER_IDS.has(product.product_id);
}

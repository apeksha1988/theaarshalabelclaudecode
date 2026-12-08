// Clean, human-readable product URLs. The slug is derived from the product
// name so links read like /product/rustic-peacock-charm-choker-set instead of
// /product/prod_b9096484f597.
//
// IMPORTANT: this slugify logic must stay byte-for-byte identical to the Python
// `_slugify` in backend/server.py and scripts/generate_sitemap.py — the backend
// resolves an incoming slug by matching slugify(name), so any divergence would
// break product pages.
export function slugify(str) {
  return (str || '')
    .normalize('NFKD')                 // split accented letters into base + mark
    .replace(/[̀-ͯ]/g, '')   // strip the accent marks
    .toLowerCase()
    .replace(/['’]/g, '')         // drop apostrophes (aarsha's -> aarshas)
    .replace(/[^a-z0-9]+/g, '-')       // any run of non-alphanumerics -> hyphen
    .replace(/^-+|-+$/g, '');          // trim leading/trailing hyphens
}

// The canonical URL slug for a product.
export function productSlug(product) {
  return slugify(product && product.name);
}

// True when a URL param refers to this product — matches either the clean slug
// or the legacy prod_xxx id, so old shared/indexed links keep working.
export function matchesProduct(product, param) {
  if (!product || !param) return false;
  return product.product_id === param || productSlug(product) === param;
}

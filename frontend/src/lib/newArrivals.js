// "New Arrivals" control for the storefront.
//
// To mark a product as a NEW ARRIVAL: add its product_id to the set below
// (with a comment naming the product). To remove the "New" badge once it is no
// longer new: delete the line. No database or backend change is needed — this
// deploys with the frontend.
//
// A "New" badge shows on the product card for these products. The shop grid's
// default "Newest" sort already floats recently-added products to the top, so
// badged items naturally appear first.
const NEW_ARRIVAL_IDS = new Set([
  'prod_0c7df7972efa', // Marudhara – Ivory Kundan Camel Hoop Earrings
  'prod_e8011e65a489', // Marudhara – Ruby Kundan Camel Hoop Earrings
  'prod_583283a82bc8', // Sitara – Ivory Kundan Choker Set
  'prod_6807a7906adf', // Sitara – Navrang Kundan Choker Set
  'prod_98af2852caec', // Noorani – Mint Green Pachi Kundan Choker Set
  'prod_32883fbdc4a5', // Noorani – Pearl Royale Choker Set
  'prod_e1d86c94e69b', // Zareen – Mint Royale Necklace Set
  'prod_d03a553b2741', // Roselle – Blush Moissanite Layered Necklace Set
  'prod_dc6636a21e6f', // Rajeshwari – Royal Pearl & Polki Choker Set
  'prod_81789fb7b093', // Gajraaj – Royal Heritage Elephant Necklace Set
  'prod_e1ca0a7edfa8', // Riva – Ruby Elegance Moissanite Necklace Set
  'prod_a1062ca56e45', // Mehr – Royal Emerald Moissanite Choker Set
  'prod_1a97619eabda', // Royal Mayura Heritage Choker Set
]);

export function isNewArrival(product) {
  if (!product) return false;
  return NEW_ARRIVAL_IDS.has(product.product_id);
}

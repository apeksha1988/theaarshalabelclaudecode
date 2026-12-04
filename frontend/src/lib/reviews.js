// Customer reviews for The Aarsha Label product pages.
//
// ⚠️ ONLY ADD GENUINE REVIEWS. Fake reviews are deceptive, violate Google
// Merchant Center and Meta policies (and can get your ad accounts suspended),
// and shoppers can spot them. Collect real ones from WhatsApp replies, order
// feedback, and Instagram comments/DMs.
//
// Each review:
//   { id, name, rating (1–5), date: 'YYYY-MM', text, verified, productId?, image? }
// `productId` (optional) attaches a review to ONE product; without it, the
// review shows on every product page as general brand feedback — useful while
// you're building up per-product reviews.
// `image` (optional) is a path like '/images/reviews/whatsapp-1.webp' — the card
// shows that screenshot (e.g. a WhatsApp/Instagram review) instead of plain text.
// `video` + `poster` (optional) show a click-to-play customer video review; the
// video only downloads when tapped, so it never slows the page.
//
export const REVIEWS = [
  {
    id: 'review-whatsapp-13',
    name: 'Verified Customer',
    rating: 5,
    date: '2026-12',
    verified: true,
    // Genuine WhatsApp review after delivery (customer identity kept private).
    text: 'Very nice! Thank you so much.',
    image: '/images/reviews/whatsapp-review-13.webp',
    productId: null,
  },
  {
    id: 'review-whatsapp-12',
    name: 'Verified Customer',
    rating: 5,
    date: '2026-12',
    verified: true,
    // Genuine WhatsApp review after delivery.
    text: 'I got my parcel and was so happy to see my order! From the high-quality beautiful piece to the delivery, your commitment really shows. Thanks a lot!',
    image: '/images/reviews/whatsapp-review-12.webp',
    productId: null,
  },
  {
    id: 'review-whatsapp-10',
    name: 'Verified Customer',
    rating: 5,
    date: '2026-12',
    verified: true,
    // Genuine WhatsApp review after delivery.
    text: 'From unpacking to actually wearing it, the overall experience was very nice. The product feels premium — I am definitely going to recommend The Aarsha Label to my family and friends.',
    image: '/images/reviews/whatsapp-review-10.webp',
    productId: null,
  },
  {
    id: 'review-whatsapp-9',
    name: 'Verified Customer',
    rating: 5,
    date: '2026-12',
    verified: true,
    // Genuine WhatsApp review after delivery.
    text: 'Yes, loved it! Please tell me whenever there is a new launch — I am definitely buying more from you.',
    image: '/images/reviews/whatsapp-review-9.webp',
    productId: null,
  },
  {
    id: 'review-whatsapp-11',
    name: 'Verified Customer',
    rating: 5,
    date: '2026-12',
    verified: true,
    // Genuine WhatsApp review after delivery.
    text: 'Yes, the quality looks good.',
    image: '/images/reviews/whatsapp-review-11.webp',
    productId: null,
  },
  {
    id: 'review-whatsapp-8',
    name: 'Verified Customer',
    rating: 5,
    date: '2026-12',
    verified: true,
    // Genuine WhatsApp review after delivery.
    text: 'Yes! Quality is top notch.',
    image: '/images/reviews/whatsapp-review-8.webp',
    productId: null,
  },
  {
    id: 'review-whatsapp-7',
    name: 'Verified Customer',
    rating: 5,
    date: '2026-12',
    verified: true,
    // Genuine WhatsApp review after delivery.
    text: 'Yes, the quality looks premium — worth the price!',
    image: '/images/reviews/whatsapp-review-7.webp',
    productId: null,
  },
  {
    id: 'review-whatsapp-6',
    name: 'Verified Customer',
    rating: 5,
    date: '2026-12',
    verified: true,
    // Genuine WhatsApp review after delivery.
    text: 'It looks so premium and elegant — I am in love with it. Thank you, Aarsha Label, for a great experience!',
    image: '/images/reviews/whatsapp-review-6.webp',
    productId: null,
  },
  {
    id: 'review-whatsapp-5',
    name: 'Verified Customer',
    rating: 5,
    date: '2026-12',
    verified: true,
    // Genuine WhatsApp review after delivery.
    text: 'The piece is fantastic and the quality is really good. I loved the unboxing experience. Thank you!',
    image: '/images/reviews/whatsapp-review-5.webp',
    productId: null,
  },
  {
    id: 'review-whatsapp-4',
    name: 'Verified Customer',
    rating: 5,
    date: '2026-12',
    verified: true,
    // Genuine WhatsApp review after delivery.
    text: 'The earrings look so pretty — I am going to order another set for my sister. You have got a permanent customer now!',
    image: '/images/reviews/whatsapp-review-4.webp',
    productId: null,
  },
  {
    id: 'review-whatsapp-2',
    name: 'Verified Customer',
    rating: 5,
    date: '2026-11',
    verified: true,
    // Genuine WhatsApp review after delivery (customer identity kept private).
    text: 'It is awesome — very good packaging, and thanks for delivering timely!',
    image: '/images/reviews/whatsapp-review-2.webp',
    productId: null,
  },
  {
    id: 'review-whatsapp-3',
    name: 'Verified Customer',
    rating: 5,
    date: '2026-11',
    verified: true,
    // Genuine WhatsApp review (customer identity kept private; she shared photos wearing the order).
    text: 'I was doubting whether the page was real or a scam because of the images, but I am in LOVE with this earring!',
    image: '/images/reviews/whatsapp-review-3.webp',
    productId: null,
  },
  {
    id: 'review-whatsapp-aarsha-1',
    name: 'Verified Customer',
    rating: 5,
    date: '2026-10',
    verified: true,
    // Genuine WhatsApp review (order confirmation + photo + review).
    text: 'The jewellery is gorgeous and looks even more beautiful in person! Truly impressed with The Aarsha Label.',
    image: '/images/reviews/whatsapp-review-1.webp',
    productId: null,
  },
  {
    id: 'review-whatsapp-1',
    name: 'Verified Customer',
    rating: 5,
    date: '2026-07',
    verified: true,
    // Genuine WhatsApp review screenshot (personal details already redacted).
    text: 'I received my order — the design is very beautiful and the packaging feels really luxurious.',
    image: '/images/reviews/customer-review-1.webp',
    productId: null,
  },
  {
    id: 'review-instagram-1',
    name: 'Verified Customer',
    rating: 5,
    date: '2026-07',
    verified: true,
    // Genuine Instagram Story review (customer tagged the brand publicly).
    text: 'Absolutely loved the packaging and the attention to detail. Can’t wait to style these pieces!',
    image: '/images/reviews/customer-review-2.webp',
    productId: null,
  },
];

// Reviews to show on a given product page: product-specific + general brand ones.
export function reviewsForProduct(productId) {
  return REVIEWS.filter((r) => !r.productId || r.productId === productId);
}

// Average rating (1 decimal) and count for a set of reviews.
export function ratingSummary(reviews) {
  if (!reviews || !reviews.length) return { avg: 0, count: 0 };
  const sum = reviews.reduce((s, r) => s + (Number(r.rating) || 0), 0);
  return { avg: Math.round((sum / reviews.length) * 10) / 10, count: reviews.length };
}

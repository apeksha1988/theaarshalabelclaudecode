import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ChevronLeft, ChevronRight, Percent, Truck, Wallet } from 'lucide-react';
import api from '../lib/api';
import ProductCard from '../components/ProductCard';
import UnboxingVideo from '../components/UnboxingVideo';
import { applySeo } from '../lib/seo';
import { getCachedProducts, setCachedProducts } from '../lib/productCache';
import { visibleProducts } from '../lib/stock';
import { isNewArrival } from '../lib/newArrivals';
import { isBestSeller } from '../lib/bestSellers';

// Rotating worn-model images behind a fixed hero message — a royal, editorial
// look that shows the jewellery styled on the model. Portrait shots are
// cover-cropped, so `position` biases the crop toward the face + necklace.
const HERO_IMAGES = [
  { image: '/images/ruhani-ruby-peacock-heritage-necklace-set-model-4.webp', position: 'center 22%' },
  { image: '/images/emerald-veena-kundan-haar-set-model-1.webp', position: 'center 30%' },
  { image: '/images/the-aarsha-s-ruby-royale-victorian-choker-set-model-1.webp', position: 'center 25%' },
  { image: '/images/gajraaj-royal-heritage-elephant-necklace-set-model-1.webp', position: 'center 32%' },
  { image: '/images/sabyasachi-inspired-royale-necklace-set-model-1.webp', position: 'center 20%' },
  { image: '/images/riva-ruby-elegance-moissanite-necklace-set-model-1.webp', position: 'center 34%' },
  { image: '/images/rangmahal-multicolour-heritage-choker-set-model-4.webp', position: 'center 22%' },
  { image: '/images/royal-pichwai-heritage-choker-set-model-4.webp', position: 'center 22%' },
];

// Three key selling points, each highlighted separately in its own block just
// below the hero. The offer links to the sale view; the rest are informational.
const HIGHLIGHTS = [
  { Icon: Percent, title: 'Up to 40% Off', sub: 'On selected sets', to: '/shop?sale=1' },
  { Icon: Truck, title: 'Free Delivery', sub: 'Across India' },
  { Icon: Wallet, title: 'Cash on Delivery', sub: 'Available nationwide' },
];

// Circular "Shop by Category" row below the hero. Each links to a shop filter
// (type / style / category) that has products.
const CATEGORIES = [
  { label: 'Necklace Sets', to: '/shop?type=necklace', image: '/images/zareen-emerald-heritage-necklace-set-model-4-thumb.webp' },
  { label: 'Chokers', to: '/shop?style=choker', image: '/images/polki-choker-set-model-1-thumb.webp' },
  { label: 'Earrings', to: '/shop?type=earrings', image: '/images/the-aarsha-s-royal-peacock-jhumka-earrings-model-1-thumb.webp' },
  { label: 'Bangles & Bracelets', to: '/shop?type=bracelet', image: '/images/emerald-bracelet-thumb.webp' },
  { label: 'Hathphool', to: '/shop?type=hathphool', image: '/images/hathphool-thumb.webp' },
  { label: 'Bridal', to: '/shop?style=bridal', image: '/images/gulbahar-heritage-necklace-set-model-3-thumb.webp' },
  { label: 'Premium Heritage', to: '/shop?category=premium_heritage', image: '/images/heritage-kundan-necklace-set-thumb.webp' },
  { label: 'Oxidised', to: '/shop?category=oxidised', image: '/images/the-aarsha-s-gulnaar-oxidized-chandbali-earrings-model-1-thumb.webp' },
];

// Reorder a list so near-identical variants of one design (e.g. the Ivory and
// Ruby of the same set) don't sit next to each other. Groups items by design
// "family" (the first word of the name) and round-robins across families, so
// adjacent cards look different and the row doesn't read as repetitive.
function spreadForVariety(items) {
  const groups = new Map();
  for (const p of items) {
    const key = (p.name || '').trim().toLowerCase().split(/[\s–-]/)[0] || p.product_id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const buckets = [...groups.values()];
  const out = [];
  let added = true;
  while (added) {
    added = false;
    for (const b of buckets) {
      if (b.length) { out.push(b.shift()); added = true; }
    }
  }
  return out;
}

// A short homepage product row rendered as a horizontal carousel: overline +
// title, a "View all" link, prev/next arrows, and a swipeable track of product
// cards. Renders nothing when the collection is empty.
function ProductRow({ overline, title, products, viewAllTo, bg, testid }) {
  const trackRef = useRef(null);

  if (!products || products.length === 0) return null;

  // Scroll the track by ~one viewport width; native swipe also works on touch.
  const scrollByDir = (dir) => {
    const el = trackRef.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.9, behavior: 'smooth' });
  };

  const arrowClass =
    'w-9 h-9 flex items-center justify-center rounded-full border border-[#7A1F3D]/40 text-[#7A1F3D] hover:bg-[#7A1F3D] hover:text-white transition-colors';

  return (
    <section className={`py-12 md:py-16 ${bg}`} data-testid={testid}>
      <div className="max-w-7xl mx-auto px-6 md:px-12">
        <div className="flex items-end justify-between gap-4 mb-8 md:mb-10">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#7A1F3D] mb-2">{overline}</p>
            <h2 className="text-2xl sm:text-3xl lg:text-4xl font-serif font-light tracking-tight text-[#1A1A1A]">
              {title}
            </h2>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <Link
              to={viewAllTo}
              className="hidden sm:inline-flex items-center gap-1.5 text-sm uppercase tracking-[0.12em] text-[#7A1F3D] border-b border-[#7A1F3D]/40 pb-1 hover:border-[#7A1F3D] transition-colors"
            >
              View All <ArrowRight className="w-4 h-4" />
            </Link>
            <button type="button" onClick={() => scrollByDir(-1)} aria-label={`Scroll ${title} backward`} className={arrowClass} data-testid={`${testid}-prev`}>
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button type="button" onClick={() => scrollByDir(1)} aria-label={`Scroll ${title} forward`} className={arrowClass} data-testid={`${testid}-next`}>
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div
          ref={trackRef}
          className="flex gap-4 sm:gap-6 overflow-x-auto scroll-smooth snap-x snap-proximity pb-2 -mx-6 px-6 md:mx-0 md:px-0 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
        >
          {products.map((p) => (
            <div key={p.product_id} className="shrink-0 snap-start w-[44vw] sm:w-[240px] lg:w-[224px]">
              <ProductCard product={p} />
            </div>
          ))}
        </div>

        {/* On mobile the header "View All" is hidden to save space — show it here. */}
        <div className="sm:hidden mt-6 text-center">
          <Link to={viewAllTo} className="inline-flex items-center gap-1.5 text-sm uppercase tracking-[0.12em] text-[#7A1F3D] border-b border-[#7A1F3D]/40 pb-1">
            View All <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </div>
    </section>
  );
}

export default function Homepage() {
  const [products, setProducts] = useState(() => getCachedProducts() || []);
  const [slide, setSlide] = useState(0);
  // Only mount carousel images once they've been shown (plus the next one),
  // so the landing page loads just the first image instead of all five.
  const [shownSlides, setShownSlides] = useState(() => new Set([0, 1]));

  useEffect(() => {
    applySeo({ path: '/' });
  }, []);

  useEffect(() => {
    const id = setInterval(() => setSlide((s) => (s + 1) % HERO_IMAGES.length), 4000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    setShownSlides((prev) => {
      const next = (slide + 1) % HERO_IMAGES.length;
      if (prev.has(slide) && prev.has(next)) return prev;
      return new Set(prev).add(slide).add(next);
    });
  }, [slide]);

  // Preload the remaining hero slides shortly after first paint so rotating to a
  // slide never flashes the dark background while its image is still loading.
  useEffect(() => {
    const t = setTimeout(
      () => setShownSlides(new Set(HERO_IMAGES.map((_, i) => i))),
      1200
    );
    return () => clearTimeout(t);
  }, []);

  const goTo = (i) => setSlide((i + HERO_IMAGES.length) % HERO_IMAGES.length);

  useEffect(() => {
    let cancelled = false;
    api.get('/products')
      .then((res) => { if (!cancelled) { setProducts(res.data); setCachedProducts(res.data); } })
      .catch((e) => console.error('Failed to fetch products:', e));
    return () => { cancelled = true; };
  }, []);

  // Short curated rows (up to 5 each) instead of a long all-products grid.
  const visible = visibleProducts(products);
  const byNewest = (a, b) => ((b.created_at || '') > (a.created_at || '') ? 1 : -1);
  const newArrivals = spreadForVariety(visible.filter(isNewArrival).sort(byNewest)).slice(0, 12);
  const bestSellers = visible.filter(isBestSeller).slice(0, 12);
  const onSale = spreadForVariety(visible.filter((p) => p.mrp && p.mrp > p.price)).slice(0, 12);

  return (
    <div className="min-h-screen" data-testid="homepage">
      {/* Hero Carousel: rotating worn-model images, fixed text.
          Deliberately shorter than the viewport so the collection below peeks
          above the fold — a full-screen hero was losing ~90% of visitors. */}
      <section className="relative h-[82vh] sm:h-[86vh] overflow-hidden bg-[#1A1A1A]" data-testid="hero-carousel">
        {/* Slow Ken-Burns zoom on the active slide for a cinematic, royal feel.
            Disabled for visitors who prefer reduced motion. */}
        <style>{`
          @keyframes aarshaKenBurns { from { transform: scale(1.04); } to { transform: scale(1.14); } }
          .aarsha-hero-img { will-change: transform; }
          .aarsha-hero-img.is-active { animation: aarshaKenBurns 7s ease-out forwards; }
          @media (prefers-reduced-motion: reduce) { .aarsha-hero-img.is-active { animation: none; transform: scale(1.04); } }
        `}</style>
        {/* Rotating background images */}
        {HERO_IMAGES.map((s, i) => (
          <div
            key={i}
            className={`absolute inset-0 transition-opacity duration-[1200ms] ease-in-out ${i === slide ? 'opacity-100' : 'opacity-0'}`}
            aria-hidden={i !== slide}
          >
            {shownSlides.has(i) && (
              <img
                src={s.image}
                alt=""
                fetchPriority={i === 0 ? 'high' : 'auto'}
                loading={i === 0 ? 'eager' : 'lazy'}
                decoding="async"
                className={`aarsha-hero-img absolute inset-0 w-full h-full object-cover ${i === slide ? 'is-active' : ''}`}
                style={{ objectPosition: s.position }}
              />
            )}
            {/* Cinematic wash: deep base for text legibility + a maroon vignette
                at the edges for a richer, more regal frame. */}
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/35 to-black/20" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#3A0F1E]/35 via-transparent to-[#3A0F1E]/35" />
          </div>
        ))}

        {/* Fixed text overlay — top padding clears the fixed nav so the
            title never hides under it on shorter viewports. */}
        <div className="relative z-10 h-full flex items-center justify-center pt-24 pb-20 sm:pb-24 pointer-events-none">
          <div className="text-center max-w-3xl mx-auto px-6 text-white pointer-events-auto">
            <p className="text-[11px] sm:text-xs uppercase tracking-[0.42em] text-[#E6C878] mb-5 sm:mb-6" data-testid="hero-eyebrow">
              Handcrafted Heritage Jewellery
            </p>
            <h1 className="text-4xl sm:text-6xl lg:text-7xl font-serif font-light tracking-tight leading-[1.08] mb-6 [text-shadow:0_2px_24px_rgba(0,0,0,0.45)]" data-testid="hero-title">
              Radiant.&nbsp;Timeless.&nbsp;<span className="italic text-[#F0D79A]">Elegance.</span>
            </h1>
            {/* Gold divider rule with a centre diamond */}
            <div className="flex items-center justify-center gap-3 mb-6" aria-hidden="true">
              <span className="h-px w-12 sm:w-16 bg-gradient-to-r from-transparent to-[#E6C878]/80" />
              <span className="w-1.5 h-1.5 rotate-45 bg-[#E6C878]" />
              <span className="h-px w-12 sm:w-16 bg-gradient-to-l from-transparent to-[#E6C878]/80" />
            </div>
            <p className="text-base sm:text-lg font-light leading-relaxed text-white/90 mb-10 max-w-2xl mx-auto" data-testid="hero-subtitle">
              Exquisite Kundan, Polki &amp; Moissanite jewellery, handcrafted for your forever moments.
            </p>
            <div className="flex justify-center">
              <Link
                to="/shop"
                className="group/btn bg-[#7A1F3D] text-white px-8 py-4 text-sm tracking-[0.1em] uppercase hover:bg-[#5C172E] transition-all duration-300 inline-flex items-center justify-center gap-2 ring-1 ring-[#E6C878]/40 hover:ring-[#E6C878]/80"
                data-testid="hero-shop-button"
              >
                Explore Collection <ArrowRight className="w-4 h-4 transition-transform duration-300 group-hover/btn:translate-x-1" />
              </Link>
            </div>
          </div>
        </div>

        {/* Arrows */}
        <button onClick={() => goTo(slide - 1)} aria-label="Previous slide" className="absolute left-4 top-1/2 -translate-y-1/2 z-20 text-white/80 hover:text-white bg-black/20 hover:bg-black/40 rounded-full p-2 transition-colors">
          <ChevronLeft className="w-6 h-6" />
        </button>
        <button onClick={() => goTo(slide + 1)} aria-label="Next slide" className="absolute right-4 top-1/2 -translate-y-1/2 z-20 text-white/80 hover:text-white bg-black/20 hover:bg-black/40 rounded-full p-2 transition-colors">
          <ChevronRight className="w-6 h-6" />
        </button>

        {/* Dots */}
        <div className="absolute bottom-8 left-1/2 -translate-x-1/2 z-20 flex gap-3" data-testid="hero-dots">
          {HERO_IMAGES.map((_, i) => (
            <button
              key={i}
              onClick={() => goTo(i)}
              aria-label={`Go to slide ${i + 1}`}
              className={`h-2.5 rounded-full transition-all ${i === slide ? 'bg-[#E6C878] w-6' : 'bg-white/50 w-2.5 hover:bg-white/80'}`}
            />
          ))}
        </div>
      </section>

      {/* Highlights bar — the three key selling points, each in its own block */}
      <section className="bg-[#FDFBF7] py-8 md:py-10" data-testid="highlights-bar">
        <div className="max-w-7xl mx-auto px-6 md:px-12">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-6">
            {HIGHLIGHTS.map(({ Icon, title, sub, to }) => {
              const testid = `highlight-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}`;
              const inner = (
                <div className="flex items-center gap-4 h-full bg-[#7A1F3D] border-l-[3px] border-l-[#E6C878] px-5 py-5 transition-colors hover:bg-[#5C172E]">
                  <div className="w-11 h-11 rounded-full bg-white/15 text-white flex items-center justify-center shrink-0">
                    <Icon className="w-5 h-5" strokeWidth={1.75} />
                  </div>
                  <div>
                    <p className="font-serif text-base sm:text-lg leading-tight text-white">{title}</p>
                    <p className="text-xs sm:text-sm text-white/75 mt-0.5">{sub}</p>
                  </div>
                </div>
              );
              return to ? (
                <Link key={title} to={to} data-testid={testid} className="block text-white">{inner}</Link>
              ) : (
                <div key={title} data-testid={testid}>{inner}</div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Shop by Category — circular tiles that swipe horizontally on mobile */}
      <section className="py-9 md:py-14 bg-[#FBF1F1]" data-testid="category-section">
        <div className="max-w-7xl mx-auto px-6 md:px-12">
          <div className="text-center mb-7 md:mb-9">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#7A1F3D] mb-3">Explore</p>
            <h2 className="text-2xl sm:text-3xl lg:text-4xl font-serif font-light tracking-tight text-[#1A1A1A]">
              Shop by Category
            </h2>
          </div>
          <div className="flex gap-5 sm:gap-7 overflow-x-auto md:overflow-visible md:flex-wrap md:justify-center pb-2 -mx-6 px-6 md:mx-0 md:px-0 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
            {CATEGORIES.map((c) => (
              <Link
                key={c.label}
                to={c.to}
                className="group shrink-0 flex flex-col items-center w-[84px] sm:w-[104px]"
                data-testid={`category-circle-${c.label.toLowerCase().replace(/[^a-z]+/g, '-')}`}
              >
                <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full overflow-hidden bg-white ring-1 ring-[#EADBD0] shadow-sm transition-all duration-300 group-hover:ring-2 group-hover:ring-[#7A1F3D]">
                  <img
                    src={c.image}
                    alt={c.label}
                    loading="lazy"
                    className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-110"
                  />
                </div>
                <span className="mt-3 text-xs sm:text-sm font-medium text-center text-[#1A1A1A] group-hover:text-[#7A1F3D] transition-colors leading-tight">
                  {c.label}
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Short curated product rows (up to 5 each) — a quick taste of each
          collection with a "View all" link, instead of listing every product. */}
      <ProductRow
        overline="Fresh In"
        title="New Arrivals"
        products={newArrivals}
        viewAllTo="/shop?new=1"
        bg="bg-[#FDFBF7]"
        testid="home-new-arrivals"
      />

      <ProductRow
        overline="Most Loved"
        title="Best Sellers"
        products={bestSellers}
        viewAllTo="/shop?bestsellers=1"
        bg="bg-white"
        testid="home-best-sellers"
      />

      <ProductRow
        overline="Festive Sale"
        title="Up to 40% Off"
        products={onSale}
        viewAllTo="/shop?sale=1"
        bg="bg-[#FBF1F1]"
        testid="home-on-sale"
      />

      {/* Real customer unboxing — a short trust signal to close the page. */}
      <UnboxingVideo />

      <div className="py-14 text-center bg-white">
        <Link
          to="/shop"
          className="inline-flex items-center gap-2 bg-[#7A1F3D] text-white px-8 py-4 text-sm tracking-[0.1em] uppercase hover:bg-[#5C172E] transition-all duration-300 ring-1 ring-[#E6C878]/40 hover:ring-[#E6C878]/80"
          data-testid="home-view-all"
        >
          View All Jewellery <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
    </div>
  );
}

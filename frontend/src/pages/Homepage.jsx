import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import api from '../lib/api';
import UnboxingVideo from '../components/UnboxingVideo';
import PromoBanner from '../components/PromoBanner';
import { applySeo } from '../lib/seo';
import { setCachedProducts } from '../lib/productCache';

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

// The homepage is kept short and navigational: instead of listing every product,
// these five tiles send shoppers straight to the collection they want. Each links
// to a Shop filter (offer / curated view / product type).
const SHOP_TILES = [
  { label: 'Up to 40% Off', sub: 'Festive Sale', to: '/shop?sale=1', image: '/images/rangmahal-multicolour-heritage-choker-set-model-4.webp', position: 'center 22%' },
  { label: 'New Arrivals', sub: 'Fresh In', to: '/shop?new=1', image: '/images/sabyasachi-inspired-royale-necklace-set-model-1.webp', position: 'center 20%' },
  { label: 'Best Sellers', sub: 'Most Loved', to: '/shop?bestsellers=1', image: '/images/ruhani-ruby-peacock-heritage-necklace-set-model-4.webp', position: 'center 22%' },
  { label: 'Earrings', sub: 'Jhumkas & Studs', to: '/shop?type=earrings', image: '/images/the-aarsha-s-royal-peacock-jhumka-earrings-model-1-thumb.webp', position: 'center 30%' },
  { label: 'Bracelets & Bangles', sub: 'Kadas & Cuffs', to: '/shop?type=bracelet', image: '/images/emerald-bracelet-thumb.webp', position: 'center center' },
];

export default function Homepage() {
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

  const goTo = (i) => setSlide((i + HERO_IMAGES.length) % HERO_IMAGES.length);

  // Warm the product cache in the background so the Shop page (where the tiles
  // lead) renders instantly. The homepage itself no longer lists products.
  useEffect(() => {
    let cancelled = false;
    api.get('/products')
      .then((res) => { if (!cancelled) setCachedProducts(res.data); })
      .catch((e) => console.error('Failed to fetch products:', e));
    return () => { cancelled = true; };
  }, []);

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
            <p className="text-base sm:text-lg font-light leading-relaxed text-white/90 mb-7 max-w-2xl mx-auto" data-testid="hero-subtitle">
              Exquisite Kundan, Polki &amp; Moissanite jewellery, handcrafted for your forever moments.
            </p>
            <div className="inline-flex items-center gap-2 bg-white/10 border border-[#E6C878]/50 text-white px-5 py-2 rounded-full text-sm font-medium mb-5 backdrop-blur-sm" data-testid="hero-promo">
              🎁 Festive Sale — up to <span className="font-semibold tracking-wider text-[#F0D79A]">40% off</span> select sets
            </div>
            <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-xs sm:text-sm text-white/95 mb-8" data-testid="hero-delivery">
              <span className="font-medium">🚚 Free Delivery across India</span>
              <span className="opacity-40 hidden sm:inline">|</span>
              <span className="font-medium">💵 Cash on Delivery Available</span>
            </div>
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

      <PromoBanner />

      {/* Shop The Edit — a short, navigational set of tiles that take shoppers
          straight to the collection they want, instead of a long product dump. */}
      <section className="py-12 md:py-20 bg-[#FBF1F1]" data-testid="shop-tiles-section">
        <div className="max-w-7xl mx-auto px-6 md:px-12">
          <div className="text-center mb-9 md:mb-12">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#7A1F3D] mb-3">Explore</p>
            <h2 className="text-2xl sm:text-3xl lg:text-4xl font-serif font-light tracking-tight text-[#1A1A1A]">
              Shop The Edit
            </h2>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 sm:gap-5">
            {SHOP_TILES.map((t, i) => (
              <Link
                key={t.label}
                to={t.to}
                className={`group relative overflow-hidden bg-[#1A1A1A] ${i === 0 ? 'col-span-2 lg:col-span-1' : ''}`}
                data-testid={`shop-tile-${t.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}`}
              >
                <div className={i === 0 ? 'aspect-[16/10] lg:aspect-[3/4]' : 'aspect-[3/4]'}>
                  <img
                    src={t.image}
                    alt={t.label}
                    loading="lazy"
                    className="w-full h-full object-cover transition-transform duration-[900ms] ease-out group-hover:scale-105"
                    style={{ objectPosition: t.position }}
                  />
                </div>
                {/* Legibility wash */}
                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />
                <div className="absolute inset-x-0 bottom-0 p-4 sm:p-5 text-white">
                  <p className="text-[10px] uppercase tracking-[0.22em] text-[#E6C878] mb-1.5">{t.sub}</p>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base sm:text-lg font-serif font-light leading-tight [text-shadow:0_1px_10px_rgba(0,0,0,0.4)]">
                      {t.label}
                    </h3>
                    <ArrowRight className="w-4 h-4 shrink-0 text-[#E6C878] transition-transform duration-300 group-hover:translate-x-1" />
                  </div>
                </div>
              </Link>
            ))}
          </div>

          <div className="text-center mt-10">
            <Link
              to="/shop"
              className="inline-flex items-center gap-2 text-sm uppercase tracking-[0.15em] text-[#7A1F3D] border-b border-[#7A1F3D]/40 pb-1 hover:border-[#7A1F3D] transition-colors"
              data-testid="view-all-link"
            >
              View All Jewellery <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* Real customer unboxing — a short trust signal to close the page. */}
      <UnboxingVideo />
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Star, BadgeCheck, Play } from 'lucide-react';
import { REVIEWS, ratingSummary } from '../lib/reviews';
import { applySeo } from '../lib/seo';

const GOLD = '#C99A2E';

function Stars({ value, size = 16 }) {
  return (
    <span className="inline-flex items-center" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => {
        const on = i <= Math.round(value);
        return (
          <Star key={i} width={size} height={size} strokeWidth={1.5}
            style={{ color: on ? GOLD : '#D9CFC0' }} fill={on ? GOLD : 'none'} />
        );
      })}
    </span>
  );
}

function formatDate(d) {
  if (!d) return '';
  const [y, m] = d.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return m ? `${months[Number(m) - 1] || ''} ${y}` : y;
}

// Click-to-play video (poster-first, so nothing downloads until tapped).
function ReviewVideo({ src, poster, name }) {
  const [playing, setPlaying] = useState(false);
  return (
    <div className="w-full aspect-[9/16] bg-[#EFE8DA] rounded-md overflow-hidden mb-3 border border-[#EAE5D9]">
      {playing ? (
        <video src={src} poster={poster} controls autoPlay playsInline preload="auto" className="w-full h-full object-cover" />
      ) : (
        <button type="button" onClick={() => setPlaying(true)} className="group relative w-full h-full" aria-label={`Play video review from ${name}`}>
          <img src={poster} alt={`Video review from ${name}`} loading="lazy" className="w-full h-full object-cover" />
          <span className="absolute inset-0 flex items-center justify-center bg-black/20 group-hover:bg-black/30 transition-colors">
            <span className="flex items-center justify-center w-12 h-12 rounded-full bg-white/90 shadow group-hover:scale-105 transition-transform">
              <Play className="w-5 h-5 text-[#7A1F3D] ml-0.5" fill="#7A1F3D" />
            </span>
          </span>
        </button>
      )}
    </div>
  );
}

export default function TestimonialsPage() {
  const { avg, count } = ratingSummary(REVIEWS);

  useEffect(() => {
    applySeo({
      title: 'Customer Testimonials',
      description: `Real reviews from happy The Aarsha Label customers — rated ${avg}/5 from ${count} reviews. Handcrafted imitation jewellery, free delivery & Cash on Delivery across India.`,
      path: '/testimonials',
    });
  }, [avg, count]);

  return (
    <div className="min-h-screen pt-28 sm:pt-32 pb-20" data-testid="testimonials-page">
      <div className="max-w-6xl mx-auto px-5 sm:px-8">
        {/* Hero */}
        <div className="text-center mb-10 sm:mb-14">
          <p className="text-xs tracking-[0.25em] uppercase text-[#7A1F3D] mb-3">Loved by our customers</p>
          <h1 className="text-3xl sm:text-5xl font-serif font-light text-[#1A1A1A] mb-5">Testimonials</h1>
          <div className="flex flex-col items-center gap-1">
            <span className="text-4xl sm:text-5xl font-light text-[#1A1A1A]">{avg.toFixed(1)}</span>
            <Stars value={avg} size={22} />
            <span className="text-sm text-[#666666] mt-1">Based on {count} verified review{count > 1 ? 's' : ''}</span>
          </div>
          <p className="max-w-xl mx-auto text-sm sm:text-base text-[#666666] mt-6 leading-relaxed">
            Every review here is from a real customer. We’re grateful for the love — and we can’t wait to be part of your special moments.
          </p>
        </div>

        {/* Review grid */}
        {count === 0 ? (
          <p className="text-center text-[#666666]">Reviews coming soon.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
            {REVIEWS.map((r) => (
              <div key={r.id} className="bg-[#F5F0E6] rounded-lg p-4 flex flex-col" data-testid="testimonial-card">
                <div className="flex items-center justify-between mb-3">
                  <Stars value={r.rating} size={15} />
                  <span className="text-xs text-[#999999]">{formatDate(r.date)}</span>
                </div>

                {r.video ? (
                  <ReviewVideo src={r.video} poster={r.poster} name={r.name} />
                ) : r.image ? (
                  <img src={r.image} alt={`Review from ${r.name}`} loading="lazy" className="w-full rounded-md border border-[#EAE5D9] mb-3" />
                ) : (
                  <p className="text-[15px] text-[#1A1A1A] leading-relaxed mb-3 flex-1">“{r.text}”</p>
                )}

                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm mt-auto">
                  <span className="font-medium text-[#1A1A1A]">{r.name}</span>
                  {r.verified && (
                    <span className="inline-flex items-center gap-1 text-[#388E3C]" title="Verified customer">
                      <BadgeCheck className="w-4 h-4" /> Verified
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* CTA */}
        <div className="text-center mt-14">
          <Link
            to="/shop"
            className="inline-block bg-[#7A1F3D] text-white px-8 py-3 text-sm tracking-[0.1em] uppercase hover:bg-[#5C172E] transition-colors"
            data-testid="testimonials-shop-cta"
          >
            Shop the Collection
          </Link>
        </div>
      </div>
    </div>
  );
}

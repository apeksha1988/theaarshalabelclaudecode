import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../lib/api';
import { useCart } from '../context/CartContext';
import { useAuth } from '../context/AuthContext';
import { CreditCard } from 'lucide-react';
import { trackBeginCheckout, trackPurchase } from '../lib/analytics';
import TrustBadges from '../components/TrustBadges';
import { BULK_OFFER, bulkDiscount } from '../lib/promo';

// Cash on Delivery surcharge in paise (must match backend COD_FEE_PAISE).
const COD_FEE = 0; // COD handling charge removed Nov 2026 (was ₹49)

// Lazily load Razorpay Checkout only when needed (on the checkout page).
const loadRazorpayScript = () =>
  new Promise((resolve) => {
    if (window.Razorpay) return resolve(true);
    const existing = document.getElementById('razorpay-checkout-js');
    if (existing) {
      existing.addEventListener('load', () => resolve(true));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.id = 'razorpay-checkout-js';
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });

export default function CheckoutPage() {
  const { cartItems, cartTotal, clearCart } = useCart();
  // The automatic buy-2 offer applies only to the non-sale portion of the cart
  // (items already on sale are excluded). Mirrors the backend.
  const saleBase = cartItems.reduce(
    (sum, it) => ((it.discount_percent || (it.mrp && it.mrp > it.price)) ? sum : sum + it.price * it.quantity),
    0,
  );
  const { user } = useAuth();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('online'); // 'online' | 'cod'
  const [formData, setFormData] = useState({
    email: user?.email || '',
    name: '',
    line1: '',
    line2: '',
    city: '',
    state: '',
    postal_code: '',
    country: 'India',
    phone: '',
  });

  // Once an order is placed we clear the cart, which empties cartItems. Without
  // this flag the empty-cart guard below would bounce the customer to /cart
  // instead of the order confirmation page.
  const orderPlacedRef = useRef(false);

  useEffect(() => {
    if (cartItems.length === 0 && !orderPlacedRef.current) {
      navigate('/cart', { replace: true });
    }
  }, [cartItems.length, navigate]);

  if (cartItems.length === 0) return null;

  // Automatic buy-N offer (applies to the non-sale portion only).
  const discount = bulkDiscount(cartItems, saleBase);
  const codFee = paymentMethod === 'cod' ? COD_FEE : 0;
  const payableTotal = cartTotal - discount + codFee;

  const handleSubmit = async (e) => {
    e.preventDefault();

    // Clean + validate the shipping details before placing the order, so
    // garbled addresses (repeated text, PIN typed into the country field,
    // malformed phone/PIN) can't reach the courier and trip its fraud filter.
    const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const name = clean(formData.name);
    const line1 = clean(formData.line1);
    const line2 = clean(formData.line2);
    const city = clean(formData.city);
    const state = clean(formData.state);
    const postal = (formData.postal_code || '').replace(/\D/g, '');
    // Keep digits only; drop a leading 91/0 so "+91 76529…" or "091…" still works.
    const phone = (formData.phone || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');

    if (name.length < 2) { alert('Please enter the full name for delivery.'); return; }
    if (line1.length < 5) { alert('Please enter a valid address (House / flat, street).'); return; }
    if (!city) { alert('Please enter the city.'); return; }
    if (!state) { alert('Please enter the state.'); return; }
    if (!/^[1-9]\d{5}$/.test(postal)) { alert('Please enter a valid 6-digit Indian PIN code.'); return; }
    if (!/^[6-9]\d{9}$/.test(phone)) { alert('Please enter a valid 10-digit mobile number.'); return; }

    setLoading(true);
    trackBeginCheckout(cartItems, cartTotal / 100);

    const redirectUrl = window.location.origin + '/checkout/result';
    const payload = {
      email: formData.email,
      items: cartItems.map(item => ({
        product_id: item.product_id,
        name: item.name,
        price: item.price,
        quantity: item.quantity,
        image: item.images[0],
        size: item.size || null,
      })),
      currency: 'INR',
      coupon: null,
      shipping_address: {
        name,
        line1,
        line2,
        city,
        state,
        postal_code: postal,
        country: 'India', // store delivers only within India
        phone,
      },
      redirect_url: redirectUrl,
    };

    // Cash on Delivery: place the order directly, no online payment.
    if (paymentMethod === 'cod') {
      try {
        const { data } = await api.post('/checkout/cod', payload);
        trackPurchase(data.order_id, cartItems, payableTotal / 100);
        orderPlacedRef.current = true;
        navigate(`/checkout/result?order_id=${data.order_id}`);
        clearCart();
      } catch (error) {
        console.error('COD checkout error:', error);
        const detail = error?.response?.data?.detail;
        alert(detail || 'Could not place your order. Please try again.');
        setLoading(false);
      }
      return;
    }

    try {
      // 1) Create a Razorpay order on the backend.
      const { data } = await api.post('/checkout/order', payload);

      // 2) Load Razorpay Checkout and open the payment modal.
      const loaded = await loadRazorpayScript();
      if (!loaded || !window.Razorpay) {
        alert('Could not load the payment gateway. Please check your connection and try again.');
        setLoading(false);
        return;
      }

      const rzp = new window.Razorpay({
        key: data.key_id,
        amount: data.amount,
        currency: data.currency,
        name: "The Aarsha Label",
        description: 'Jewellery Order',
        order_id: data.razorpay_order_id,
        prefill: {
          name: data.prefill_name || formData.name,
          email: data.prefill_email || formData.email,
          contact: data.prefill_contact || formData.phone,
        },
        theme: { color: '#7A1F3D' },
        // 3) On success, verify the signature server-side, then show the result.
        handler: async (response) => {
          try {
            await api.post('/checkout/verify', {
              order_id: data.order_id,
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });
          } catch (err) {
            // The webhook is a server-side backstop; continue to the result page.
            console.error('Verification error:', err);
          }
          trackPurchase(data.order_id, cartItems, (data.amount ?? payableTotal) / 100);
          orderPlacedRef.current = true;
          navigate(`/checkout/result?order_id=${data.order_id}`);
          clearCart();
        },
        modal: {
          ondismiss: () => setLoading(false),
        },
      });
      rzp.on('payment.failed', () => setLoading(false));
      rzp.open();
    } catch (error) {
      console.error('Checkout error:', error);
      const detail = error?.response?.data?.detail;
      alert(detail || 'Checkout failed. Please try again.');
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen pt-32 pb-20" data-testid="checkout-page">
      <div className="max-w-6xl mx-auto px-6">
        <h1 className="text-4xl sm:text-5xl font-serif font-light tracking-tight text-[#1A1A1A] mb-12" data-testid="checkout-title">
          Checkout
        </h1>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-12">
          {/* Checkout Form */}
          <div className="lg:col-span-2">
            <form onSubmit={handleSubmit} className="space-y-8">
              {/* Contact Information */}
              <div className="bg-[#F5F0E6] p-8">
                <h2 className="text-2xl font-serif font-medium text-[#1A1A1A] mb-6">Contact Information</h2>
                <div className="space-y-4">
                  <div>
                    <label htmlFor="email" className="block text-sm uppercase tracking-wide text-[#666666] mb-2">
                      Email *
                    </label>
                    <input
                      id="email"
                      type="email"
                      value={formData.email}
                      onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                      className="w-full border-b border-[#EAE5D9] bg-transparent py-2 focus:outline-none focus:border-[#7A1F3D] transition-colors"
                      required
                      data-testid="checkout-email"
                    />
                  </div>
                </div>
              </div>

              {/* Shipping Address */}
              <div className="bg-[#F5F0E6] p-8">
                <h2 className="text-2xl font-serif font-medium text-[#1A1A1A] mb-6">Shipping Address</h2>
                <div className="space-y-4">
                  <div>
                    <label htmlFor="name" className="block text-sm uppercase tracking-wide text-[#666666] mb-2">
                      Full Name *
                    </label>
                    <input
                      id="name"
                      type="text"
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      className="w-full border-b border-[#EAE5D9] bg-transparent py-2 focus:outline-none focus:border-[#7A1F3D] transition-colors"
                      required
                      maxLength={60}
                      data-testid="checkout-name"
                    />
                  </div>
                  <div>
                    <label htmlFor="line1" className="block text-sm uppercase tracking-wide text-[#666666] mb-2">
                      Address Line 1 *
                    </label>
                    <input
                      id="line1"
                      type="text"
                      value={formData.line1}
                      onChange={(e) => setFormData({ ...formData, line1: e.target.value })}
                      className="w-full border-b border-[#EAE5D9] bg-transparent py-2 focus:outline-none focus:border-[#7A1F3D] transition-colors"
                      required
                      maxLength={120}
                      data-testid="checkout-address1"
                    />
                  </div>
                  <div>
                    <label htmlFor="line2" className="block text-sm uppercase tracking-wide text-[#666666] mb-2">
                      Address Line 2
                    </label>
                    <input
                      id="line2"
                      type="text"
                      value={formData.line2}
                      onChange={(e) => setFormData({ ...formData, line2: e.target.value })}
                      className="w-full border-b border-[#EAE5D9] bg-transparent py-2 focus:outline-none focus:border-[#7A1F3D] transition-colors"
                      maxLength={120}
                      data-testid="checkout-address2"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="city" className="block text-sm uppercase tracking-wide text-[#666666] mb-2">
                        City *
                      </label>
                      <input
                        id="city"
                        type="text"
                        value={formData.city}
                        onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                        className="w-full border-b border-[#EAE5D9] bg-transparent py-2 focus:outline-none focus:border-[#7A1F3D] transition-colors"
                        required
                        maxLength={50}
                        data-testid="checkout-city"
                      />
                    </div>
                    <div>
                      <label htmlFor="state" className="block text-sm uppercase tracking-wide text-[#666666] mb-2">
                        State *
                      </label>
                      <input
                        id="state"
                        type="text"
                        value={formData.state}
                        onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                        className="w-full border-b border-[#EAE5D9] bg-transparent py-2 focus:outline-none focus:border-[#7A1F3D] transition-colors"
                        required
                        maxLength={50}
                        data-testid="checkout-state"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="postal_code" className="block text-sm uppercase tracking-wide text-[#666666] mb-2">
                        Postal Code *
                      </label>
                      <input
                        id="postal_code"
                        type="text"
                        value={formData.postal_code}
                        onChange={(e) => setFormData({ ...formData, postal_code: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                        className="w-full border-b border-[#EAE5D9] bg-transparent py-2 focus:outline-none focus:border-[#7A1F3D] transition-colors"
                        required
                        inputMode="numeric"
                        maxLength={6}
                        data-testid="checkout-postal"
                      />
                    </div>
                    <div>
                      <label htmlFor="country" className="block text-sm uppercase tracking-wide text-[#666666] mb-2">
                        Country
                      </label>
                      <input
                        id="country"
                        type="text"
                        value="India"
                        readOnly
                        aria-readonly="true"
                        className="w-full border-b border-[#EAE5D9] bg-transparent py-2 text-[#666666] cursor-not-allowed focus:outline-none"
                        title="We currently deliver only within India"
                        data-testid="checkout-country"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="phone" className="block text-sm uppercase tracking-wide text-[#666666] mb-2">
                      Phone *
                    </label>
                    <input
                      id="phone"
                      type="tel"
                      value={formData.phone}
                      onChange={(e) => setFormData({ ...formData, phone: e.target.value.replace(/[^\d+\s-]/g, '').slice(0, 15) })}
                      className="w-full border-b border-[#EAE5D9] bg-transparent py-2 focus:outline-none focus:border-[#7A1F3D] transition-colors"
                      required
                      inputMode="tel"
                      placeholder="10-digit mobile number"
                      data-testid="checkout-phone"
                    />
                  </div>
                </div>
              </div>

              {/* Payment Method */}
              <div className="bg-[#F5F0E6] p-8">
                <h2 className="text-2xl font-serif font-medium text-[#1A1A1A] mb-6">Payment Method</h2>
                <div className="space-y-3">
                  <label className={`flex items-start gap-3 p-4 border cursor-pointer transition-colors ${paymentMethod === 'online' ? 'border-[#7A1F3D] bg-white' : 'border-[#EAE5D9]'}`} data-testid="pay-online-option">
                    <input
                      type="radio"
                      name="paymentMethod"
                      value="online"
                      checked={paymentMethod === 'online'}
                      onChange={() => setPaymentMethod('online')}
                      className="mt-1 accent-[#7A1F3D]"
                    />
                    <div>
                      <p className="text-sm font-medium text-[#1A1A1A]">Pay Online</p>
                      <p className="text-xs text-[#666666]">UPI, Cards, Net Banking & Wallets — secure payment via Razorpay</p>
                    </div>
                  </label>
                  <label className={`flex items-start gap-3 p-4 border cursor-pointer transition-colors ${paymentMethod === 'cod' ? 'border-[#7A1F3D] bg-white' : 'border-[#EAE5D9]'}`} data-testid="pay-cod-option">
                    <input
                      type="radio"
                      name="paymentMethod"
                      value="cod"
                      checked={paymentMethod === 'cod'}
                      onChange={() => setPaymentMethod('cod')}
                      className="mt-1 accent-[#7A1F3D]"
                    />
                    <div>
                      <p className="text-sm font-medium text-[#1A1A1A]">Cash on Delivery {COD_FEE > 0 && <span className="text-[#666666] font-normal">(+₹{(COD_FEE / 100).toLocaleString('en-IN')})</span>}</p>
                      <p className="text-xs text-[#666666]">Pay in cash when your order is delivered.{COD_FEE > 0 ? ` A ₹${(COD_FEE / 100).toLocaleString('en-IN')} handling charge applies.` : ' No extra charges.'}</p>
                    </div>
                  </label>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-[#7A1F3D] text-white px-8 py-4 text-sm tracking-[0.1em] uppercase hover:bg-[#5C172E] transition-all duration-300 disabled:opacity-50 flex items-center justify-center gap-2"
                data-testid="checkout-submit-button"
              >
                {loading ? 'Processing...' : (
                  <>
                    <CreditCard className="w-5 h-5" /> {paymentMethod === 'cod' ? 'Place COD Order' : 'Complete Order'}
                  </>
                )}
              </button>
            </form>
          </div>

          {/* Order Summary */}
          <div className="lg:col-span-1">
            <div className="bg-[#F5F0E6] p-8 sticky top-32">
              <h2 className="text-2xl font-serif font-medium text-[#1A1A1A] mb-6" data-testid="checkout-summary-title">Order Summary</h2>
              <div className="space-y-4 mb-6">
                {cartItems.map((item) => (
                  <div key={`${item.product_id}-${item.size || ''}`} className="flex gap-4 pb-4 border-b border-[#EAE5D9]" data-testid={`checkout-item-${item.product_id}`}>
                    <div className="w-16 h-16 bg-[#FDFBF7] overflow-hidden flex-shrink-0">
                      <img src={item.images[0]} alt={item.name} className="w-full h-full object-cover" />
                    </div>
                    <div className="flex-1">
                      <p className="text-sm font-medium text-[#1A1A1A]">{item.name}</p>
                      {item.size && <p className="text-xs text-[#7A1F3D]">Size: {item.size}</p>}
                      <p className="text-sm text-[#666666]">Qty: {item.quantity}</p>
                    </div>
                    <p className="text-sm text-[#1A1A1A]">₹{((item.price * item.quantity) / 100).toLocaleString('en-IN')}</p>
                  </div>
                ))}
                <div className="border-t border-[#EAE5D9] pt-4 space-y-3">
                  {/* Automatic buy-N offer */}
                  {discount > 0 && (
                    <div className="text-sm bg-[#EAF4EA] text-[#2E7D32] font-medium px-3 py-2 text-center" data-testid="bulk-offer-applied">
                      🎉 Buy {BULK_OFFER.minQty}+ offer: {BULK_OFFER.percent}% off applied
                    </div>
                  )}

                  <div className="flex justify-between text-base">
                    <span className="text-[#666666]">Subtotal</span>
                    <span className="text-[#1A1A1A]">₹{(cartTotal / 100).toLocaleString('en-IN')}</span>
                  </div>
                  {discount > 0 && (
                    <div className="flex justify-between text-base" data-testid="checkout-discount">
                      <span className="text-[#666666]">Buy {BULK_OFFER.minQty}+ offer ({BULK_OFFER.percent}% off)</span>
                      <span className="text-[#2E7D32] font-medium">− ₹{(discount / 100).toLocaleString('en-IN')}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-base">
                    <span className="text-[#666666]">Delivery</span>
                    <span className="text-[#388E3C] font-medium" data-testid="checkout-delivery">FREE</span>
                  </div>
                  {codFee > 0 && (
                    <div className="flex justify-between text-base" data-testid="checkout-cod-fee">
                      <span className="text-[#666666]">COD charge</span>
                      <span className="text-[#1A1A1A]">₹{(codFee / 100).toLocaleString('en-IN')}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-xl font-serif pt-1">
                    <span className="text-[#1A1A1A]">Total</span>
                    <span className="text-[#1A1A1A]" data-testid="checkout-total">₹{(payableTotal / 100).toLocaleString('en-IN')}</span>
                  </div>
                </div>
              </div>

              <div className="border-t border-[#EAE5D9] pt-6">
                <TrustBadges variant="compact" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
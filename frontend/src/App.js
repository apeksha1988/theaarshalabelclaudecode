import React, { useEffect, Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom';
import { initAnalytics, trackPageView } from './lib/analytics';
import { AuthProvider } from './context/AuthContext';
import { CartProvider } from './context/CartContext';
import { WishlistProvider } from './context/WishlistContext';
import Navigation from './components/Navigation';
import ProtectedRoute from './components/ProtectedRoute';
import WhatsAppButton from './components/WhatsAppButton';
import EmailCapturePopup from './components/EmailCapturePopup';
import Footer from './components/Footer';
// Core shopping funnel — loaded eagerly so it paints instantly.
import Homepage from './pages/Homepage';
import ShopPage from './pages/ShopPage';
import ProductDetailPage from './pages/ProductDetailPage';
import '@/App.css';

// Everything else is code-split: these chunks load only when their route is
// visited, so a first-time shopper doesn't download checkout/admin/policy code
// just to see the homepage.
const CartPage = lazy(() => import('./pages/CartPage'));
const CheckoutPage = lazy(() => import('./pages/CheckoutPage'));
const CheckoutResultPage = lazy(() => import('./pages/CheckoutResultPage'));
const LoginPage = lazy(() => import('./pages/LoginPage'));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const AdminOrdersPage = lazy(() => import('./pages/AdminOrdersPage'));
const AdminNewOrderPage = lazy(() => import('./pages/AdminNewOrderPage'));
const WishlistPage = lazy(() => import('./pages/WishlistPage'));
const ContactPage = lazy(() => import('./pages/ContactPage'));
const AboutPage = lazy(() => import('./pages/AboutPage'));
const FestivePage = lazy(() => import('./pages/FestivePage'));
const B2BPage = lazy(() => import('./pages/B2BPage'));
const TestimonialsPage = lazy(() => import('./pages/TestimonialsPage'));
const B2BCataloguePage = lazy(() => import('./pages/B2BCataloguePage'));
const AdminB2BPage = lazy(() => import('./pages/AdminB2BPage'));
const AdminStockNotifyPage = lazy(() => import('./pages/AdminStockNotifyPage'));
const AdminAbandonedPage = lazy(() => import('./pages/AdminAbandonedPage'));
const AdminLeadsPage = lazy(() => import('./pages/AdminLeadsPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));
const RefundPolicyPage = lazy(() => import('./pages/RefundPolicyPage'));
const ShippingPolicyPage = lazy(() => import('./pages/ShippingPolicyPage'));
const PrivacyPolicyPage = lazy(() => import('./pages/PrivacyPolicyPage'));
const TermsPage = lazy(() => import('./pages/TermsPage'));
const TrackOrderPage = lazy(() => import('./pages/TrackOrderPage'));

function AppRoutes() {
  const location = useLocation();

  useEffect(() => {
    initAnalytics();
  }, []);

  useEffect(() => {
    trackPageView(location.pathname + location.search);
  }, [location]);

  // Reset scroll to the top on each route change, so pages like the cart or
  // checkout open at the top instead of keeping the previous page's scroll
  // position (which lands you at the footer). Skip when navigating to an
  // in-page anchor (#hash), e.g. /b2b#partner-form.
  useEffect(() => {
    if (!location.hash) window.scrollTo(0, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  return (
    <>
      <Navigation />
      <Suspense fallback={<div className="min-h-screen" />}>
      <Routes>
        <Route path="/" element={<Homepage />} />
        <Route path="/shop" element={<ShopPage />} />
        <Route path="/product/:productId" element={<ProductDetailPage />} />
        <Route path="/cart" element={<CartPage />} />
        <Route path="/wishlist" element={<WishlistPage />} />
        <Route path="/checkout" element={<CheckoutPage />} />
        <Route path="/checkout/result" element={<CheckoutResultPage />} />
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/festive" element={<FestivePage />} />
        <Route path="/b2b" element={<B2BPage />} />
        <Route path="/testimonials" element={<TestimonialsPage />} />
        <Route path="/b2b/catalogue" element={<B2BCataloguePage />} />
        <Route path="/track-order" element={<TrackOrderPage />} />
        <Route path="/refund-policy" element={<RefundPolicyPage />} />
        <Route path="/shipping-policy" element={<ShippingPolicyPage />} />
        <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <DashboardPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin"
          element={
            <ProtectedRoute adminOnly>
              <AdminOrdersPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/new-order"
          element={
            <ProtectedRoute adminOnly>
              <AdminNewOrderPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/b2b"
          element={
            <ProtectedRoute adminOnly>
              <AdminB2BPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/stock-notify"
          element={
            <ProtectedRoute adminOnly>
              <AdminStockNotifyPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/abandoned"
          element={
            <ProtectedRoute adminOnly>
              <AdminAbandonedPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/leads"
          element={
            <ProtectedRoute adminOnly>
              <AdminLeadsPage />
            </ProtectedRoute>
          }
        />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      </Suspense>
      <Footer />
      <WhatsAppButton />
      <EmailCapturePopup />
    </>
  );
}

function App() {
  return (
    <div className="App">
      <BrowserRouter>
        <AuthProvider>
          <CartProvider>
            <WishlistProvider>
              <AppRoutes />
            </WishlistProvider>
          </CartProvider>
        </AuthProvider>
      </BrowserRouter>
    </div>
  );
}

export default App;
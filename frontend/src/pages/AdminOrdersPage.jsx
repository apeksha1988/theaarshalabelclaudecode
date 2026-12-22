import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../lib/api';
import { Package, Download, Plus, MessageCircle } from 'lucide-react';

const csvEscape = (v) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// Build a click-to-chat WhatsApp link with a friendly, pre-filled follow-up for
// a customer who reached checkout but didn't pay. The owner reviews & sends it
// manually — nothing is sent automatically.
const abandonedWaLink = (order) => {
  const a = order.shipping_address || {};
  const digits = String(a.phone || '').replace(/\D/g, '');
  if (!digits) return null;
  const phone = digits.length === 10 ? `91${digits}` : digits; // India default
  const firstName = (a.name || '').trim().split(/\s+/)[0] || 'there';
  const item = (order.items || [])[0]?.name || 'our jewellery';
  const msg =
    `Hi ${firstName}! 💛 This is The Aarsha Label. We noticed you were interested in ` +
    `${item} but didn't finish your order. We'd love to help — we also offer Cash on ` +
    `Delivery and free shipping across India. Shall we place it for you?\n\n` +
    `www.theaarshalabel.com`;
  return `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
};

const FULFILLMENT_OPTIONS = [
  { key: 'processing', label: 'Processing' },
  { key: 'dispatched', label: 'Dispatched' },
  { key: 'in_transit', label: 'In Transit' },
  { key: 'out_for_delivery', label: 'Out for Delivery' },
  { key: 'delivered', label: 'Delivered' },
];

export default function AdminOrdersPage() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get('/admin/orders')
      .then((res) => setOrders(res.data))
      .catch(() => setError('Could not load orders. Make sure you are signed in as admin.'))
      .finally(() => setLoading(false));
  }, []);

  const paidOrders = orders.filter((o) => o.status === 'paid' || o.status === 'cod_confirmed');

  // Abandoned checkouts: an online order was created but never paid. Show recent
  // ones (last 30 days) so the owner can follow up — these are recoverable sales.
  const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
  const abandonedOrders = orders
    .filter((o) => o.status === 'pending_payment')
    .filter((o) => {
      const t = Date.parse(o.created_at || '');
      return Number.isNaN(t) ? true : Date.now() - t <= THIRTY_DAYS;
    });

  const downloadCsv = () => {
    const cols = ['order_id', 'date', 'payment', 'customer_name', 'phone', 'email', 'address_line1', 'address_line2', 'city', 'state', 'postal_code', 'country', 'items', 'coupon', 'amount_inr', 'fulfillment_status'];
    const rows = paidOrders.map((o) => {
      const a = o.shipping_address || {};
      const pay = o.status === 'cod_confirmed' ? 'COD (collect cash)' : 'Prepaid';
      return [
        o.order_id, (o.created_at || '').slice(0, 16), pay, a.name || '', a.phone || '', o.email || '',
        a.line1 || '', a.line2 || '', a.city || '', a.state || '', a.postal_code || '', a.country || '',
        (o.items || []).map((it) => `${it.quantity || 1}x ${it.name || ''}${it.size ? ` (Size ${it.size})` : ''}`).join('; '),
        o.coupon || '',
        ((o.total || 0) / 100).toFixed(0), o.fulfillment_status || 'processing',
      ];
    });
    const csv = [cols.join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `aarsha-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  if (loading) {
    return (
      <div className="min-h-screen pt-32 flex items-center justify-center">
        <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-[#7A1F3D]" />
      </div>
    );
  }

  return (
    <div className="min-h-screen pt-32 pb-20" data-testid="admin-orders-page">
      <div className="max-w-5xl mx-auto px-6 md:px-12">
        <div className="flex items-center justify-between gap-3 mb-8 flex-wrap">
          <div className="flex items-center gap-3">
            <Package className="w-7 h-7 text-[#7A1F3D]" strokeWidth={1.5} />
            <h1 className="text-3xl sm:text-4xl font-serif font-light text-[#1A1A1A]">Orders — Admin</h1>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Link
              to="/admin/new-order"
              className="flex items-center gap-2 bg-[#7A1F3D] text-white px-4 py-2 text-sm hover:bg-[#5C172E] transition-colors"
              data-testid="new-whatsapp-order"
            >
              <Plus className="w-4 h-4" /> New WhatsApp order
            </Link>
            {paidOrders.length > 0 && (
              <button
                onClick={downloadCsv}
                className="flex items-center gap-2 border border-[#7A1F3D] text-[#7A1F3D] px-4 py-2 text-sm hover:bg-[#7A1F3D] hover:text-white transition-colors"
                data-testid="download-orders-csv"
              >
                <Download className="w-4 h-4" /> Download CSV ({paidOrders.length})
              </button>
            )}
          </div>
        </div>

        {error && <p className="text-red-600 mb-6">{error}</p>}

        {paidOrders.length === 0 ? (
          <p className="text-[#666666]">No paid orders yet.</p>
        ) : (
          <div className="space-y-5">
            {paidOrders.map((order) => (
              <AdminOrderCard key={order.order_id} order={order} />
            ))}
          </div>
        )}

        {abandonedOrders.length > 0 && (
          <div className="mt-14" data-testid="abandoned-section">
            <div className="flex items-center gap-3 mb-2">
              <h2 className="text-2xl font-serif font-light text-[#1A1A1A]">
                Abandoned checkouts
              </h2>
              <span className="text-xs font-semibold uppercase tracking-wide bg-[#C0672A] text-white px-2 py-0.5 rounded">
                {abandonedOrders.length} · not paid
              </span>
            </div>
            <p className="text-sm text-[#666666] mb-5 max-w-2xl">
              These shoppers reached checkout in the last 30 days but didn’t complete payment —
              no money was taken. Reach out on WhatsApp and offer Cash on Delivery to recover the sale.
            </p>
            <div className="space-y-4">
              {abandonedOrders.map((order) => (
                <AbandonedCard key={order.order_id} order={order} />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function AbandonedCard({ order }) {
  const addr = order.shipping_address || {};
  const wa = abandonedWaLink(order);
  return (
    <div className="bg-white border border-[#E0D6C4] p-5" data-testid={`abandoned-order-${order.order_id}`}>
      <div className="flex flex-wrap justify-between gap-2 mb-2">
        <div>
          <p className="text-sm uppercase tracking-wide text-[#999999]">
            {(order.created_at || '').slice(0, 10)} · not paid
          </p>
          {addr.name && (
            <p className="text-sm text-[#1A1A1A] mt-1 font-medium">{addr.name}</p>
          )}
          <p className="text-xs text-[#666666] mt-0.5">
            {[addr.city, addr.state].filter(Boolean).join(', ')}
            {addr.phone ? ` · ${addr.phone}` : ''}
          </p>
          {order.email && <p className="text-xs text-[#666666]">{order.email}</p>}
        </div>
        <p className="text-base font-medium text-[#999999]">₹{((order.total || 0) / 100).toLocaleString('en-IN')}</p>
      </div>
      <div className="text-sm text-[#666666] mb-4">
        {(order.items || []).map((it, i) => (
          <span key={i}>{it.name}{it.size ? ` (Size ${it.size})` : ''} × {it.quantity}{i < (order.items.length - 1) ? ', ' : ''}</span>
        ))}
      </div>
      {wa ? (
        <a
          href={wa}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 bg-[#25D366] text-white text-sm px-4 py-2 hover:bg-[#1da851] transition-colors"
          data-testid="abandoned-whatsapp"
        >
          <MessageCircle className="w-4 h-4" /> Follow up on WhatsApp
        </a>
      ) : (
        <p className="text-xs text-[#999999]">No phone number on this order.</p>
      )}
    </div>
  );
}

function AdminOrderCard({ order }) {
  const [status, setStatus] = useState(order.fulfillment_status || 'processing');
  const [tracking, setTracking] = useState(order.tracking_number || '');
  const [courier, setCourier] = useState(order.courier || '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const save = async () => {
    setSaving(true);
    setSaved(false);
    try {
      await api.put(`/admin/orders/${order.order_id}/status`, {
        fulfillment_status: status,
        tracking_number: tracking,
        courier,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      alert('Failed to update order. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const addr = order.shipping_address || {};

  return (
    <div className="bg-[#F5F0E6] p-6" data-testid={`admin-order-${order.order_id}`}>
      <div className="flex flex-wrap justify-between gap-2 mb-3">
        <div>
          <div className="flex items-center gap-2">
            <p className="text-sm uppercase tracking-wide text-[#666666]">Order #{order.order_id}</p>
            {order.status === 'cod_confirmed' && (
              <span className="text-[10px] font-semibold uppercase tracking-wide bg-[#7A1F3D] text-white px-2 py-0.5 rounded" data-testid="cod-badge">
                COD · collect cash
              </span>
            )}
            {order.coupon && (
              <span className="text-[10px] font-semibold uppercase tracking-wide bg-[#2E7D32] text-white px-2 py-0.5 rounded" data-testid="coupon-badge">
                Coupon · {order.coupon}
              </span>
            )}
            {order.return_request && (
              <span
                className="text-[10px] font-semibold uppercase tracking-wide text-white px-2 py-0.5 rounded"
                style={{ background: order.return_request.status === 'approved' ? '#2E7D32' : order.return_request.status === 'rejected' ? '#B23A48' : '#C0672A' }}
                data-testid="return-badge"
              >
                Return · {order.return_request.status}
              </span>
            )}
          </div>
          <p className="text-sm text-[#1A1A1A] mt-1">{order.email}</p>
          {addr.name && (
            <p className="text-xs text-[#666666] mt-1">
              {addr.name}, {addr.city}, {addr.state} {addr.postal_code} · {addr.phone}
            </p>
          )}
        </div>
        <p className="text-lg font-medium text-[#1A1A1A]">₹{(order.total / 100).toLocaleString('en-IN')}</p>
      </div>

      <div className="text-sm text-[#666666] mb-4">
        {order.items.map((it, i) => (
          <span key={i}>{it.name}{it.size ? ` (Size ${it.size})` : ''} × {it.quantity}{i < order.items.length - 1 ? ', ' : ''}</span>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs uppercase tracking-wide text-[#666666] mb-1">Status</label>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="w-full border border-[#D8CFC0] bg-white px-3 py-2 text-sm"
            data-testid="status-select"
          >
            {FULFILLMENT_OPTIONS.map((o) => (
              <option key={o.key} value={o.key}>{o.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs uppercase tracking-wide text-[#666666] mb-1">Courier (optional)</label>
          <input
            value={courier}
            onChange={(e) => setCourier(e.target.value)}
            placeholder="e.g. Delhivery"
            className="w-full border border-[#D8CFC0] bg-white px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs uppercase tracking-wide text-[#666666] mb-1">Tracking # (optional)</label>
          <input
            value={tracking}
            onChange={(e) => setTracking(e.target.value)}
            placeholder="Tracking number"
            className="w-full border border-[#D8CFC0] bg-white px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="flex items-center gap-3 mt-4">
        <button
          onClick={save}
          disabled={saving}
          className="bg-[#7A1F3D] text-white text-sm px-5 py-2 hover:bg-[#5e1730] transition-colors disabled:opacity-60"
          data-testid="save-status"
        >
          {saving ? 'Saving…' : 'Update & notify customer'}
        </button>
        {saved && <span className="text-sm text-green-700">Saved ✓ Customer emailed</span>}
      </div>

      {order.return_request && <ReturnPanel order={order} />}
    </div>
  );
}

function ReturnPanel({ order }) {
  const rr = order.return_request;
  const [status, setStatus] = useState(rr.status);
  const [photo, setPhoto] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const loadPhoto = async () => {
    try {
      const r = await api.get(`/admin/orders/${order.order_id}/return-photo`);
      setPhoto(r.data.photo);
    } catch {
      alert('Could not load the damage photo.');
    }
  };
  const decide = async (decision) => {
    setBusy(true);
    try {
      await api.put(`/admin/orders/${order.order_id}/return`, { status: decision, note });
      setStatus(decision);
    } catch {
      alert('Failed to update the return. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  const color = status === 'approved' ? '#2E7D32' : status === 'rejected' ? '#B23A48' : '#C0672A';

  return (
    <div className="mt-5 p-4 border border-[#E0C9A0] bg-[#FBF3E7]" data-testid="admin-return-panel">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-white px-2 py-0.5 rounded" style={{ background: color }}>
          Return · {status}
        </span>
        <span className="text-xs text-[#666666]">Reason: damaged</span>
      </div>
      {rr.note && (
        <p className="text-sm text-[#1A1A1A] mb-2"><span className="text-[#666666]">Customer note: </span>{rr.note}</p>
      )}
      {photo ? (
        <img src={photo} alt="Reported damage" className="max-h-60 border border-[#E0C9A0] mb-3" />
      ) : (
        <button onClick={loadPhoto} className="text-sm text-[#7A1F3D] underline mb-3 block" data-testid="view-damage-photo">
          View damage photo
        </button>
      )}
      {status === 'requested' ? (
        <div className="space-y-2">
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Note to customer (optional)"
            className="w-full border border-[#D8CFC0] bg-white px-3 py-2 text-sm"
          />
          <div className="flex gap-2">
            <button onClick={() => decide('approved')} disabled={busy} className="bg-[#2E7D32] text-white text-sm px-4 py-2 hover:opacity-90 disabled:opacity-60" data-testid="approve-return">
              Approve
            </button>
            <button onClick={() => decide('rejected')} disabled={busy} className="bg-[#B23A48] text-white text-sm px-4 py-2 hover:opacity-90 disabled:opacity-60" data-testid="reject-return">
              Reject
            </button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-[#1A1A1A]">
          Customer notified — <b>{status}</b>.{status === 'approved' ? ' Arrange a replacement or store credit.' : ''}
        </p>
      )}
    </div>
  );
}

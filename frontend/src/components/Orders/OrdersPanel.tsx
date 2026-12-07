import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, CreditCard, Phone } from 'lucide-react';
import { ordersApi } from '../../api/orders';
import { apiError } from '../../api/client';
import { useAuth } from '../../hooks/useAuth';
import { rupeesFromPaise, shortDate } from '../../lib/format';
import DemoBadge from '../UI/DemoBadge';
import ErrorState from '../UI/ErrorState';
import LoadingSkeleton from '../UI/LoadingSkeleton';
import LandedBreakdownView from './LandedBreakdownView';
import ReviewForm from './ReviewForm';
import PaymentCheckoutModal from '../Payments/PaymentCheckoutModal';
import { orderBadge, actionsFor } from '../../lib/orderUi';
import type { Order, OrderPaymentStatus, OrderStatus } from '../../types';

function paymentBadge(status?: OrderPaymentStatus): { label: string; className: string } {
  switch (status) {
    case 'PAID':
      return { label: 'Paid', className: 'badge-green' };
    case 'PENDING':
      return { label: 'Payment pending', className: 'badge-amber' };
    case 'FAILED':
      return { label: 'Payment failed', className: 'bg-red-50 text-red-700 border border-red-200' };
    case 'REFUNDED':
      return { label: 'Refunded', className: 'badge-gray' };
    default:
      return { label: 'Unpaid', className: 'badge-gray' };
  }
}

export default function OrdersPanel({ title = 'Orders', onChanged }: { title?: string; onChanged?: () => void }) {
  const { user } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ id: string; text: string } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [detail, setDetail] = useState<Order | null>(null);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [payingOrder, setPayingOrder] = useState<Order | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    ordersApi.list({ limit: 20 })
      .then(({ data }) => setOrders(data.data))
      .catch((e) => setLoadError(apiError(e, 'Failed to load orders.').message))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  const toggle = async (o: Order) => {
    if (open === o.id) { setOpen(null); setDetail(null); return; }
    setOpen(o.id); setDetail(null);
    try { setDetail((await ordersApi.get(o.id)).data.order); } catch { setDetail(o); }
  };

  const act = async (o: Order, to: OrderStatus) => {
    setBusyId(o.id); setMsg(null);
    try {
      await ordersApi.updateStatus(o.id, to);
      load(); onChanged?.();
      if (open === o.id) setDetail((await ordersApi.get(o.id)).data.order);
    } catch (e) {
      setMsg({ id: o.id, text: apiError(e, 'Could not update the order.').message });
    } finally { setBusyId(null); }
  };

  return (
    <div className="card p-5">
      <h2 className="font-semibold mb-4">{title}</h2>
      {loading ? <LoadingSkeleton type="list" rows={3} /> : loadError ? (
        <ErrorState message={loadError} onRetry={load} />
      ) : orders.length === 0 ? (
        <p className="text-sm text-gray-500">No orders yet.</p>
      ) : (
        <div className="space-y-3">
          {orders.map((o) => {
            const item = o.items?.[0];
            const actions = actionsFor(user?.role, o);
            const iReviewed = o.reviews?.some((r) => r.reviewerId === user?.id);
            const other = user?.role === 'FARMER' ? o.buyer?.name : o.farmer?.name;
            const total = o.totalPaise != null ? rupeesFromPaise(o.totalPaise) : `₹${o.totalAmount.toLocaleString('en-IN')}`;
            const pBadge = paymentBadge(o.paymentStatus);
            const canPay =
              user?.role === 'BUYER' &&
              o.status !== 'CANCELLED' &&
              o.status !== 'COMPLETED' &&
              o.paymentStatus !== 'PAID' &&
              o.paymentStatus !== 'REFUNDED';
            return (
              <div key={o.id} className="py-2 border-b border-gray-100 last:border-0">
                <div className="flex items-center justify-between gap-2">
                  <button className="text-left min-w-0" onClick={() => toggle(o)}>
                    <p className="text-sm font-medium text-gray-900 truncate">
                      {item?.product?.title ?? `Order #${o.id.slice(-8)}`}
                      {o.isDemo && <span className="ml-2"><DemoBadge label="DEMO" /></span>}
                    </p>
                    <p className="text-xs text-gray-500">
                      {user?.role === 'FARMER' ? 'from' : 'by'} {other?.replace(' [DEMO]', '')} · {o.quantityKg ?? item?.quantity} {o.quantityKg != null ? 'kg' : item?.unit} · {total}
                      {o.fulfilment === 'BATCH' && ' · pooled'}
                    </p>
                  </button>
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <span className={`badge text-xs ${pBadge.className}`}>{pBadge.label}</span>
                    <span className={`badge text-xs ${orderBadge(o.status)}`}>{o.status}</span>
                    {open === o.id ? <ChevronUp className="w-4 h-4 text-gray-400" /> : <ChevronDown className="w-4 h-4 text-gray-400" />}
                  </div>
                </div>

                {o.batch && (
                  <p className="text-[11px] text-gray-500 mt-1">
                    Batch {o.batch.status}: {o.batch.totalKg}/{o.batch.minKg} kg
                    {o.batch.status === 'OPEN' && ` · locks by ${shortDate(o.batch.cutoffAt)} or when full`}
                  </p>
                )}
                {o.decision === 'DO_NOT_AUTO_CONFIRM' && (
                  <p className="text-[11px] text-orange-700 mt-1">Placed with “proceed anyway”: all-in price was above the local reference.</p>
                )}

                {(actions.length > 0 || canPay || (o.status === 'COMPLETED' && !iReviewed)) && (
                  <div className="flex flex-wrap gap-2 mt-2">
                    {canPay && (
                      <button
                        type="button"
                        disabled={busyId === o.id}
                        onClick={() => setPayingOrder(o)}
                        className="btn-primary text-xs"
                      >
                        <CreditCard className="w-3.5 h-3.5" /> Pay now
                      </button>
                    )}
                    {actions.map((a) => (
                      <button
                        key={a.to} disabled={busyId === o.id}
                        onClick={() => act(o, a.to)}
                        className={a.danger ? 'btn-secondary text-xs text-red-700' : 'btn-primary text-xs'}
                      >
                        {a.label}
                      </button>
                    ))}
                    {o.status === 'COMPLETED' && !iReviewed && user?.role !== 'ADMIN' && (
                      <button className="btn-secondary text-xs" onClick={() => setReviewing(reviewing === o.id ? null : o.id)}>Rate {other?.split(' ')[0]}</button>
                    )}
                  </div>
                )}
                {msg?.id === o.id && <p className="text-xs text-red-600 mt-1">{msg.text}</p>}
                {reviewing === o.id && (
                  <ReviewForm orderId={o.id} counterparty={other ?? 'them'} onDone={() => { setReviewing(null); load(); }} />
                )}

                {open === o.id && (
                  <div className="mt-3 rounded-lg bg-gray-50 border border-gray-200 p-3 space-y-3">
                    {!detail ? <LoadingSkeleton type="text" rows={3} /> : (
                      <>
                        {(
                          detail.contactVisible ? (
                            <p className="text-xs text-gray-700 flex items-center gap-1.5">
                              <Phone className="w-3.5 h-3.5" />
                              {user?.role === 'FARMER' ? 'Buyer' : 'Farmer'} mobile:{' '}
                              <strong>{(user?.role === 'FARMER' ? detail.buyer?.mobile : detail.farmer?.mobile) ?? 'not provided'}</strong>
                            </p>
                          ) : (
                            <p className="text-xs text-gray-500">Contact details are shared only after the farmer accepts the order.</p>
                          )
                        )}
                        {detail.latestPayment && (
                          <div className="rounded border border-gray-200 bg-white px-3 py-2 text-xs text-gray-700 space-y-0.5">
                            <p className="font-medium">
                              Payment: {detail.latestPayment.status}
                              {detail.latestPayment.method ? ` via ${detail.latestPayment.method}` : ''} ({detail.latestPayment.provider})
                            </p>
                            {detail.latestPayment.gatewayPaymentId && (
                              <p className="text-[11px] text-gray-500 font-mono">Transaction: {detail.latestPayment.gatewayPaymentId}</p>
                            )}
                            {detail.latestPayment.refundId && (
                              <p className="text-[11px] text-gray-600 font-mono">Refund: {detail.latestPayment.refundId}</p>
                            )}
                            {detail.latestPayment.failureReason && detail.latestPayment.status === 'FAILED' && (
                              <p className="text-[11px] text-red-600">{detail.latestPayment.failureReason}</p>
                            )}
                          </div>
                        )}
                        {detail.landed ? <LandedBreakdownView landed={detail.landed} showAssumptions={false} /> : (
                          <p className="text-xs text-gray-500">No landed-price breakdown stored for this order (placed before the feature, or a non-weight unit).</p>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {payingOrder && (
        <PaymentCheckoutModal
          order={payingOrder}
          onClose={() => setPayingOrder(null)}
          onSuccess={() => {
            load();
            onChanged?.();
          }}
          onFailed={() => {
            load();
          }}
        />
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { ShoppingCart, AlertTriangle, CheckCircle2, MapPin, CreditCard } from 'lucide-react';
import { ordersApi } from '../../api/orders';
import { authApi } from '../../api/auth';
import { apiError } from '../../api/client';
import { rupeesFromPaise, pct } from '../../lib/format';
import LandedBreakdownView from '../Orders/LandedBreakdownView';
import PaymentCheckoutModal from '../Payments/PaymentCheckoutModal';
import { Link } from 'react-router-dom';
import type { Order, Product, QuoteResponse, Fulfilment, LastMileMode, QuoteAlternative } from '../../types';

type Quote = Extract<QuoteResponse, { applicable: true }>;

const isWeight = (unit: string) => ['KG', 'QUINTAL', 'TONNE'].includes(unit.toUpperCase());

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `kc-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Two-step checkout: (1) show the LANDED price + decision, (2) confirm.
 * The server recomputes the price on confirm; nothing shown here is trusted by it.
 */
export default function CheckoutPanel({ product }: { product: Product }) {
  const weight = isWeight(product.unit);
  const stock = weight ? product.quantityKg ?? 0 : product.quantity;
  const unitLabel = weight ? 'kg' : product.unit;

  const [qty, setQty] = useState('');
  const [fulfilment, setFulfilment] = useState<Fulfilment>('BATCH');
  const [lastMile, setLastMile] = useState<LastMileMode>('DOORSTEP');
  const [shopPrice, setShopPrice] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [plainTotalPaise, setPlainTotalPaise] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [needLocation, setNeedLocation] = useState(false);
  const [loc, setLoc] = useState({ state: '', district: '' });
  const [done, setDone] = useState<null | { id: string; batch: boolean; order: Order }>(null);
  const [paying, setPaying] = useState(false);
  const idempotencyKeyRef = useRef<string | null>(null);

  useEffect(() => {
    idempotencyKeyRef.current = null;
  }, [product.id]);

  const q = parseFloat(qty);
  const qtyOk = Number.isFinite(q) && q > 0 && q <= stock + 1e-9;
  const shop = shopPrice.trim() === '' ? undefined : parseFloat(shopPrice);
  const shopOk = shop === undefined || (Number.isFinite(shop) && shop > 0);

  const reset = () => { idempotencyKeyRef.current = null; setQuote(null); setPlainTotalPaise(null); setError(''); };

  const getQuote = async () => {
    if (!qtyOk || !shopOk) { setError(`Enter a quantity between 0 and ${stock} ${unitLabel}.`); return; }
    setBusy(true); setError(''); setNeedLocation(false);
    try {
      const { data } = await ordersApi.quote({
        productId: product.id, quantity: q, unit: weight ? 'KG' : product.unit,
        fulfilment, lastMile, referencePricePerKg: shop,
      });
      if (data.applicable) { setQuote(data); setPlainTotalPaise(null); }
      else { setQuote(null); setPlainTotalPaise(data.totalPaise); }
    } catch (e) {
      const err = apiError(e, 'Could not get a price.');
      if (err.code === 'LOCATION_UNKNOWN' || err.status === 422) setNeedLocation(true);
      setError(err.message);
    } finally { setBusy(false); }
  };

  const saveLocation = async () => {
    setBusy(true); setError('');
    try {
      await authApi.updateLocation({ state: loc.state.trim(), district: loc.district.trim() });
      setNeedLocation(false);
      await getQuote();
    } catch (e) { setError(apiError(e, 'Could not save location.').message); setBusy(false); return; }
    setBusy(false);
  };

  const confirm = async (acknowledge: boolean) => {
    setBusy(true); setError('');
    const key = idempotencyKeyRef.current ?? (idempotencyKeyRef.current = newIdempotencyKey());
    const payload = {
      items: [{ productId: product.id, quantity: q, unit: weight ? 'KG' : product.unit }],
      fulfilment: weight ? fulfilment : ('SINGLE' as Fulfilment),
      lastMile,
      acknowledgeAboveReference: acknowledge,
      referencePricePerKg: shop,
    };
    const isRetryableBusy = (err: ReturnType<typeof apiError>) =>
      err.status === 503 || err.code === 'BUSY_RETRY' || err.status === undefined;
    try {
      let resp;
      try {
        resp = await ordersApi.create(payload, key);
      } catch (firstErr) {
        const parsed = apiError(firstErr, 'Failed to place order.');
        if (!isRetryableBusy(parsed)) throw firstErr;
        // Brief automatic retry reusing the exact same Idempotency-Key across transient 503s.
        await new Promise((r) => setTimeout(r, 300));
        resp = await ordersApi.create(payload, key);
      }
      idempotencyKeyRef.current = null;
      const createdOrder: Order = {
        ...resp.data.order,
        landed: resp.data.order.landed ?? quote?.landed ?? null,
        items: resp.data.order.items ?? [
          {
            id: 'item-preview',
            orderId: resp.data.order.id,
            productId: product.id,
            quantity: q,
            unit: weight ? 'KG' : product.unit,
            price: product.price,
            quantityKg: weight ? q : null,
            product: { id: product.id, title: product.title, isDemo: product.isDemo },
          },
        ],
      };
      setDone({ id: createdOrder.id, batch: createdOrder.fulfilment === 'BATCH', order: createdOrder });
    } catch (e) {
      const err = apiError(e, 'Failed to place order.');
      if (!isRetryableBusy(err)) {
        idempotencyKeyRef.current = null;
      }
      setError(err.message);
      // Server recomputed and disagrees (or stock changed): show the fresh numbers instead of a stale confirmation.
      if (err.code === 'REQUIRES_ACKNOWLEDGEMENT' || err.code === 'CONFLICT_RETRY' || err.code === 'OUT_OF_STOCK') await getQuote();
    } finally { setBusy(false); }
  };

  if (done) {
    const isPaid = done.order.paymentStatus === 'PAID';
    return (
      <div className="bg-green-50 border border-green-200 rounded-lg p-4 text-sm text-green-800 space-y-2">
        <p className="flex items-center gap-1.5 font-medium"><CheckCircle2 className="w-4 h-4" /> Order placed. Waiting for the farmer to accept.</p>
        {done.batch && <p className="text-xs">It joins a pooled shipment; the transport share is final when the batch locks. Cancelling is possible only until then.</p>}
        {isPaid ? (
          <p className="text-xs font-medium text-green-900">
            Payment confirmed ({done.order.latestPayment?.method ?? 'Gateway'} · {done.order.latestPayment?.gatewayPaymentId}). Contact details are shared after the farmer accepts.
          </p>
        ) : (
          <div className="space-y-2">
            <p className="text-xs">Complete test-mode payment now or later from your buyer dashboard.</p>
            <button type="button" onClick={() => setPaying(true)} className="btn-primary text-xs">
              <CreditCard className="w-3.5 h-3.5" /> Complete payment
            </button>
          </div>
        )}
        <div>
          <Link to="/buyer-dashboard" className="text-xs underline">Track it on your dashboard</Link>
        </div>
        {paying && (
          <PaymentCheckoutModal
            order={done.order}
            onClose={() => setPaying(false)}
            onSuccess={(payment, paymentStatus) => {
              setDone((prev) => (prev ? { ...prev, order: { ...prev.order, paymentStatus, latestPayment: payment } } : prev));
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="card p-4">
      <h3 className="font-semibold mb-3 text-sm">Order this produce</h3>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        <label className="text-xs text-gray-600">
          Quantity ({unitLabel})
          <input
            type="number" inputMode="decimal" min={0} step="any" className="input mt-1"
            placeholder={weight ? 'e.g. 5 or 2.5' : '1'} value={qty}
            onChange={(e) => { setQty(e.target.value); reset(); }}
          />
          <span className="text-[11px] text-gray-400">In stock: {stock.toLocaleString('en-IN')} {unitLabel}</span>
        </label>
        {weight && (
          <label className="text-xs text-gray-600">
            Your local shop price (₹/kg, optional)
            <input
              type="number" inputMode="decimal" min={0} step="any" className="input mt-1" placeholder="auto: market reference"
              value={shopPrice} onChange={(e) => { setShopPrice(e.target.value); reset(); }}
            />
          </label>
        )}
      </div>

      {weight && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3 text-xs">
          <fieldset>
            <legend className="text-gray-600 mb-1">Shipment</legend>
            {([['BATCH', 'Pool with other buyers (shared transport)'], ['SINGLE', 'Single parcel (whole truck)']] as const).map(([v, l]) => (
              <label key={v} className="flex items-start gap-1.5 mb-1">
                <input type="radio" name="ful" checked={fulfilment === v} onChange={() => { setFulfilment(v); reset(); }} className="mt-0.5" /> {l}
              </label>
            ))}
          </fieldset>
          <fieldset>
            <legend className="text-gray-600 mb-1">Last mile</legend>
            {([['DOORSTEP', 'Doorstep delivery'], ['COMMUNITY_DROP', 'Community drop-off point']] as const).map(([v, l]) => (
              <label key={v} className="flex items-start gap-1.5 mb-1">
                <input type="radio" name="lm" checked={lastMile === v} onChange={() => { setLastMile(v); reset(); }} className="mt-0.5" /> {l}
              </label>
            ))}
          </fieldset>
        </div>
      )}

      {error && (
        <p className="text-red-600 text-xs mb-2 flex flex-wrap items-start gap-1">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
          {error.trim().toLowerCase() === 'please sign in again' && (
            <Link to="/login" className="underline font-medium text-green-700 ml-1">
              Sign In
            </Link>
          )}
        </p>
      )}

      {needLocation && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 mb-3 text-xs">
          <p className="flex items-center gap-1 font-medium text-amber-800 mb-2"><MapPin className="w-3.5 h-3.5" /> We need your delivery location to price transport.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input className="input" placeholder="State (e.g. Maharashtra)" value={loc.state} onChange={(e) => setLoc({ ...loc, state: e.target.value })} />
            <input className="input" placeholder="District (e.g. Pune)" value={loc.district} onChange={(e) => setLoc({ ...loc, district: e.target.value })} />
          </div>
          <button className="btn-primary text-xs mt-2" disabled={busy || loc.state.length < 2 || loc.district.length < 2} onClick={saveLocation}>Save and continue</button>
          <p className="text-[11px] text-gray-500 mt-1">Distance uses the district centre when exact coordinates are not set.</p>
        </div>
      )}

      {!quote && plainTotalPaise === null && (
        <button onClick={getQuote} disabled={busy || !qtyOk || !shopOk} className="btn-primary w-full">
          <ShoppingCart className="w-4 h-4" /> {busy ? 'Calculating…' : weight ? 'Show landed price' : 'Review order'}
        </button>
      )}

      {plainTotalPaise !== null && (
        <div className="text-sm space-y-2">
          <p>Total: <strong>{rupeesFromPaise(plainTotalPaise)}</strong></p>
          <p className="text-xs text-gray-500">Landed price (transport, packaging, fees) is only calculated for weight-priced listings.</p>
          <button onClick={() => confirm(false)} disabled={busy} className="btn-primary w-full">{busy ? 'Placing…' : 'Confirm order'}</button>
        </div>
      )}

      {quote && <QuoteReview quote={quote} busy={busy} onConfirm={confirm} onEdit={reset} product={product} />}
      <p className="text-[11px] text-gray-400 mt-3">
        Transport, packaging, fees and spoilage are configurable <strong>assumptions</strong>, not quotes from a carrier. Payments run through the HMAC-verified test gateway.
      </p>
    </div>
  );
}

function AlternativeRow({ a }: { a: QuoteAlternative }) {
  return (
    <li className="text-xs flex items-start justify-between gap-2 py-1.5 border-b border-gray-100 last:border-0">
      <span>
        {a.label}
        {a.type === 'WAIT_FOR_BATCH' && a.openBatch && <span className="block text-gray-400">Pool now at {a.openBatch.totalKg}/{a.openBatch.minKg} kg</span>}
        {a.type === 'NEARER_FARMER' && a.productId && <Link className="block text-green-700 underline" to={`/marketplace/${a.productId}`}>View this listing</Link>}
      </span>
      <span className="text-green-700 font-medium whitespace-nowrap">saves {rupeesFromPaise(a.savesPaise)}</span>
    </li>
  );
}

function QuoteReview({ quote, busy, onConfirm, onEdit, product }: { quote: Quote; busy: boolean; onConfirm: (ack: boolean) => void; onEdit: () => void; product: Product }) {
  const l = quote.landed;
  const [ack, setAck] = useState(false);
  const blocked = l.decision === 'DO_NOT_AUTO_CONFIRM';
  const tone =
    blocked ? 'border-red-200 bg-red-50' : l.decision === 'OFFER_ALTERNATIVES' ? 'border-amber-200 bg-amber-50' : l.decision === 'PROCEED' ? 'border-green-200 bg-green-50' : 'border-gray-200 bg-gray-50';
  const message: Record<string, string> = {
    PROCEED: 'All-in price is at or below the local reference.',
    OFFER_ALTERNATIVES: `All-in price is ${pct(l.pctVsReference)} above the local reference (within ${l.assumptions.thresholdPct}%). Cheaper options are listed below.`,
    DO_NOT_AUTO_CONFIRM: `All-in price is ${pct(l.pctVsReference)} above the local reference - more than ${l.assumptions.thresholdPct}%. We will not auto-confirm this; review the options or proceed knowingly.`,
    NO_REFERENCE: 'No local reference price is available, so we cannot tell you whether this beats your local shop. Enter your shop price above to compare.',
  };
  return (
    <div className="space-y-3">
      <div className={`rounded-lg border p-3 text-xs ${tone}`}>
        <p className="font-medium">{message[l.decision]}</p>
        {quote.reference && <p className="mt-1 text-gray-500">Reference: {String(quote.reference.label ?? quote.reference.source)}{quote.reference.isDemo ? ' (demo value)' : ''}</p>}
      </div>

      <div className="text-xs text-gray-600">
        {quote.quantityKg} kg of {product.title} · {l.distanceKm} km ({quote.distanceSource}) · {l.mode === 'BATCH' ? 'pooled shipment' : 'single parcel'}
        {l.mode === 'BATCH' && quote.openBatch && <> · pool at {quote.openBatch.totalKg}/{quote.openBatch.minKg} kg</>}
      </div>
      {l.mode === 'BATCH' && (
        <p className="text-[11px] text-gray-500">Pooled transport is estimated at the planned batch size; your final share is fixed when the batch locks.</p>
      )}

      <LandedBreakdownView landed={l} />

      {quote.alternatives.length > 0 && (
        <div>
          <p className="text-xs font-medium text-gray-700 mb-1">Cheaper alternatives</p>
          <ul>{quote.alternatives.map((a) => <AlternativeRow key={a.type + (a.productId ?? '')} a={a} />)}</ul>
        </div>
      )}

      {blocked && (
        <label className="flex items-start gap-2 text-xs text-gray-700">
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5" />
          I understand this costs more than my local reference and want to proceed anyway.
        </label>
      )}

      <div className="flex gap-2">
        <button className="btn-secondary text-sm" onClick={onEdit} disabled={busy}>Edit</button>
        {blocked ? (
          <button className="btn-primary flex-1 text-sm" disabled={busy || !ack} onClick={() => onConfirm(true)}>
            {busy ? 'Placing…' : 'Proceed anyway'}
          </button>
        ) : (
          <button className="btn-primary flex-1 text-sm" disabled={busy} onClick={() => onConfirm(false)}>
            {busy ? 'Placing…' : `Confirm order · ${rupeesFromPaise(l.breakdown.totalPaise)}`}
          </button>
        )}
      </div>
    </div>
  );
}

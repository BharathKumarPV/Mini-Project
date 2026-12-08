import { useEffect, useRef, useState } from 'react';
import { ShoppingCart, AlertTriangle, CheckCircle2, MapPin, CreditCard } from 'lucide-react';
import { ordersApi } from '../../api/orders';
import { authApi } from '../../api/auth';
import { apiError } from '../../api/client';
import { useOptionalAuth } from '../../hooks/useAuth';
import { rupeesFromPaise, pct, stripDemoTag } from '../../lib/format';
import { INDIAN_STATES, getDistrictSuggestions } from '../../lib/states';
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
 * Two-step checkout: (1) show the delivered price + options, (2) confirm.
 * The server recomputes the price on confirm.
 */
export default function CheckoutPanel({ product }: { product: Product }) {
  const auth = useOptionalAuth();
  const weight = isWeight(product.unit);
  const stock = weight ? product.quantityKg ?? 0 : product.quantity;
  const unitLabel = weight ? 'kg' : product.unit;
  const cleanTitle = stripDemoTag(product.title);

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
  const districtSuggestions = getDistrictSuggestions(loc.state);

  const reset = () => { idempotencyKeyRef.current = null; setQuote(null); setPlainTotalPaise(null); setError(''); };

  const getQuote = async () => {
    if (!qtyOk || !shopOk) { setError(`Enter a quantity between 0 and ${stock} ${unitLabel}.`); return; }
    setBusy(true); setError('');
    try {
      const { data } = await ordersApi.quote({
        productId: product.id, quantity: q, unit: weight ? 'KG' : product.unit,
        fulfilment, lastMile, referencePricePerKg: shop,
      });
      setNeedLocation(false);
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
      const { data } = await authApi.updateLocation({ state: loc.state.trim(), district: loc.district.trim() });
      if (data?.token) {
        if (auth?.updateToken) auth.updateToken(data.token);
        else localStorage.setItem('kisan_token', data.token);
      }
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
      if (err.code === 'REQUIRES_ACKNOWLEDGEMENT' || err.code === 'CONFLICT_RETRY' || err.code === 'OUT_OF_STOCK') await getQuote();
    } finally { setBusy(false); }
  };

  if (done) {
    const isPaid = done.order.paymentStatus === 'PAID';
    return (
      <div className="bg-green-50 border border-[#15803D]/20 rounded-2xl p-5 text-sm text-[#14532D] space-y-2.5">
        <p className="flex items-center gap-1.5 font-medium"><CheckCircle2 className="w-4 h-4 text-[#15803D]" strokeWidth={1.5} /> Order placed. Waiting for the farmer to accept.</p>
        {done.batch && <p className="text-xs text-[#166534]">Joined a pooled shipment; your delivery share locks when the batch closes.</p>}
        {isPaid ? (
          <p className="text-xs font-medium text-[#14532D]">
            Payment confirmed ({done.order.latestPayment?.method ?? 'Gateway'} · {done.order.latestPayment?.gatewayPaymentId}). Contact details are shared after the farmer accepts.
          </p>
        ) : (
          <div className="space-y-2">
            <p className="text-xs text-[#166534]">Complete payment now or later from your buyer dashboard.</p>
            <button type="button" onClick={() => setPaying(true)} className="btn-primary text-xs">
              <CreditCard className="w-3.5 h-3.5" /> Complete payment
            </button>
          </div>
        )}
        <div>
          <Link to="/buyer-dashboard" className="text-xs text-[#15803D] font-medium underline">Track it on your dashboard</Link>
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
    <div className="bg-white border border-[#171717]/[0.08] rounded-2xl p-5 sm:p-6">
      <h3 className="font-medium text-base text-[#171717] mb-4">Order this produce</h3>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
        <label className="text-xs font-medium text-[#171717]">
          Quantity ({unitLabel})
          <input
            type="number" inputMode="decimal" min={0} step="any" className="input mt-1.5 tabular-nums"
            placeholder={weight ? 'e.g. 5 or 2.5' : '1'} value={qty}
            onChange={(e) => { setQty(e.target.value); reset(); }}
          />
          <span className="block text-[11px] font-normal text-[#737373] mt-1 tabular-nums">
            In stock: {stock.toLocaleString('en-IN')} {unitLabel}
          </span>
        </label>
        {weight && (
          <label className="text-xs font-medium text-[#171717]">
            Your local shop price (₹/kg, optional)
            <input
              type="number" inputMode="decimal" min={0} step="any" className="input mt-1.5 tabular-nums" placeholder="Compare local price"
              value={shopPrice} onChange={(e) => { setShopPrice(e.target.value); reset(); }}
            />
          </label>
        )}
      </div>

      {weight && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4 text-xs">
          <fieldset className="space-y-2">
            <legend className="text-[#171717] font-medium mb-1">Shipment</legend>
            {([['BATCH', 'Pool with other buyers (shared transport)'], ['SINGLE', 'Single parcel (whole truck)']] as const).map(([v, l]) => (
              <label
                key={v}
                className={`flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                  fulfilment === v
                    ? 'border-[#15803D] bg-[#F8F9F7] text-[#171717]'
                    : 'border-[#171717]/[0.08] bg-white text-[#525252] hover:border-[#171717]/[0.18]'
                }`}
              >
                <input
                  type="radio"
                  name="ful"
                  checked={fulfilment === v}
                  onChange={() => { setFulfilment(v); reset(); }}
                  className="mt-0.5 accent-[#15803D]"
                />
                <span>{l}</span>
              </label>
            ))}
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="text-[#171717] font-medium mb-1">Last mile</legend>
            {([['DOORSTEP', 'Doorstep delivery'], ['COMMUNITY_DROP', 'Community drop-off point']] as const).map(([v, l]) => (
              <label
                key={v}
                className={`flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                  lastMile === v
                    ? 'border-[#15803D] bg-[#F8F9F7] text-[#171717]'
                    : 'border-[#171717]/[0.08] bg-white text-[#525252] hover:border-[#171717]/[0.18]'
                }`}
              >
                <input
                  type="radio"
                  name="lm"
                  checked={lastMile === v}
                  onChange={() => { setLastMile(v); reset(); }}
                  className="mt-0.5 accent-[#15803D]"
                />
                <span>{l}</span>
              </label>
            ))}
          </fieldset>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700 text-xs mb-3 flex flex-wrap items-start gap-1.5"
        >
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" strokeWidth={1.5} />
          <span>{error}</span>
          {error.trim().toLowerCase() === 'please sign in again' && (
            <Link to="/login" className="underline font-medium text-[#15803D] ml-1">
              Sign In
            </Link>
          )}
        </div>
      )}

      {needLocation && (
        <div className="rounded-xl border border-[#171717]/[0.12] bg-[#F8F9F7] p-4 mb-4 text-xs">
          <p className="flex items-center gap-1.5 font-medium text-[#171717] mb-2.5">
            <MapPin className="w-3.5 h-3.5 text-[#15803D]" strokeWidth={1.5} />
            We need your delivery location to price transport.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              list="kc-checkout-states"
              className="input bg-white"
              placeholder="State (e.g. Maharashtra)"
              value={loc.state}
              onChange={(e) => setLoc({ ...loc, state: e.target.value })}
            />
            <input
              list="kc-checkout-districts"
              className="input bg-white"
              placeholder="District (e.g. Pune)"
              value={loc.district}
              onChange={(e) => setLoc({ ...loc, district: e.target.value })}
            />
          </div>
          <datalist id="kc-checkout-states">
            {INDIAN_STATES.map((s) => <option key={s} value={s} />)}
          </datalist>
          <datalist id="kc-checkout-districts">
            {districtSuggestions.map((d) => <option key={d} value={d} />)}
          </datalist>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              className="btn-primary text-xs"
              disabled={busy || loc.state.trim().length < 2 || loc.district.trim().length < 2}
              onClick={saveLocation}
            >
              Save and continue
            </button>
            <p className="text-[11px] text-[#737373]">Used to calculate delivery distance and shipping cost.</p>
          </div>
        </div>
      )}

      {!quote && plainTotalPaise === null && (
        <button onClick={getQuote} disabled={busy || !qtyOk || !shopOk} className="btn-primary w-full py-2.5">
          <ShoppingCart className="w-4 h-4" strokeWidth={1.5} /> {busy ? 'Calculating…' : weight ? 'Show landed price' : 'Review order'}
        </button>
      )}

      {plainTotalPaise !== null && (
        <div className="text-sm space-y-2.5">
          <p className="tabular-nums">Total: <strong>{rupeesFromPaise(plainTotalPaise)}</strong></p>
          <p className="text-xs text-[#525252]">Standard per-unit checkout total.</p>
          <button onClick={() => confirm(false)} disabled={busy} className="btn-primary w-full py-2.5">{busy ? 'Placing…' : 'Confirm order'}</button>
        </div>
      )}

      {quote && <QuoteReview quote={quote} busy={busy} onConfirm={confirm} onEdit={reset} productTitle={cleanTitle} />}
    </div>
  );
}

function AlternativeRow({ a }: { a: QuoteAlternative }) {
  return (
    <li className="text-xs flex items-start justify-between gap-2 py-1.5 border-b border-[#171717]/[0.06] last:border-0">
      <span>
        {stripDemoTag(a.label)}
        {a.type === 'WAIT_FOR_BATCH' && a.openBatch && <span className="block text-[#737373]">Pool now at {a.openBatch.totalKg}/{a.openBatch.minKg} kg</span>}
        {a.type === 'NEARER_FARMER' && a.productId && <Link className="block text-[#15803D] underline" to={`/marketplace/${a.productId}`}>View this listing</Link>}
      </span>
      <span className="text-[#15803D] font-medium whitespace-nowrap tabular-nums">saves {rupeesFromPaise(a.savesPaise)}</span>
    </li>
  );
}

function QuoteReview({ quote, busy, onConfirm, onEdit, productTitle }: { quote: Quote; busy: boolean; onConfirm: (ack: boolean) => void; onEdit: () => void; productTitle: string }) {
  const l = quote.landed;
  const needsAck = l.decision === 'DO_NOT_AUTO_CONFIRM';
  const tone =
    l.decision === 'PROCEED' ? 'border-[#15803D]/25 bg-green-50' : 'border-[#171717]/[0.08] bg-[#F8F9F7]';
  const message: Record<string, string> = {
    PROCEED: 'All-in price is at or below the local reference.',
    OFFER_ALTERNATIVES: `Delivered total is ${pct(l.pctVsReference)} above the wholesale benchmark. Lower-cost options are below.`,
    DO_NOT_AUTO_CONFIRM: `Delivered total is ${pct(l.pctVsReference)} above the wholesale benchmark after shipping & handling.`,
    NO_REFERENCE: 'Enter your local market price above if you want to compare against local rates.',
  };
  const benchmarkLabel =
    quote.reference?.label
      ? stripDemoTag(String(quote.reference.label))
      : quote.reference?.source === 'buyer-entered'
        ? 'Your local shop price'
        : 'Local retail market rate';
  return (
    <div className="space-y-3 pt-1">
      <div className={`rounded-xl border p-3 text-xs ${tone}`}>
        <p className="font-medium text-[#171717]">{message[l.decision]}</p>
        {quote.reference && <p className="mt-1 text-[#525252]">Benchmark: {benchmarkLabel}</p>}
      </div>

      <div className="text-xs text-[#525252] tabular-nums">
        {quote.quantityKg} kg of {productTitle} · {l.distanceKm} km delivery · {l.mode === 'BATCH' ? 'Pooled shipment' : 'Single parcel'}
        {l.mode === 'BATCH' && quote.openBatch && <> · pool at {quote.openBatch.totalKg}/{quote.openBatch.minKg} kg</>}
      </div>
      {l.mode === 'BATCH' && (
        <p className="text-[11px] text-[#737373]">Pooled transport is estimated at the planned batch size; your final share locks when the batch closes.</p>
      )}

      <LandedBreakdownView landed={l} />

      {quote.alternatives.length > 0 && (
        <div>
          <p className="text-xs font-medium text-[#171717] mb-1">Lower-cost shipping options</p>
          <ul>{quote.alternatives.map((a) => <AlternativeRow key={a.type + (a.productId ?? '')} a={a} />)}</ul>
        </div>
      )}

      <div className="flex gap-2">
        <button className="btn-secondary text-sm" onClick={onEdit} disabled={busy}>Edit</button>
        <button className="btn-primary flex-1 text-sm tabular-nums" disabled={busy} onClick={() => onConfirm(needsAck)}>
          {busy ? 'Placing…' : `Confirm order · ${rupeesFromPaise(l.breakdown.totalPaise)}`}
        </button>
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Building2, CheckCircle2, CreditCard, Lock, Smartphone, X } from 'lucide-react';
import { paymentsApi } from '../../api/payments';
import { apiError } from '../../api/client';
import { rupeesFromPaise } from '../../lib/format';
import type { Order, OrderPaymentStatus, PaymentMethod, PaymentSummary } from '../../types';

interface PaymentCheckoutModalProps {
  order: Order;
  onClose: () => void;
  onSuccess: (payment: PaymentSummary, paymentStatus: OrderPaymentStatus) => void;
  onFailed?: () => void;
}

const METHODS: Array<{ id: PaymentMethod; label: string; icon: typeof Smartphone }> = [
  { id: 'UPI', label: 'UPI', icon: Smartphone },
  { id: 'CARD', label: 'Card', icon: CreditCard },
  { id: 'NETBANKING', label: 'NetBanking', icon: Building2 },
];

const BANKS = [
  { code: 'sbi', label: 'State Bank of India' },
  { code: 'hdfc', label: 'HDFC Bank' },
  { code: 'icici', label: 'ICICI Bank' },
  { code: 'axis', label: 'Axis Bank' },
];

function newPaymentKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `kcpay-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

export default function PaymentCheckoutModal({ order, onClose, onSuccess, onFailed }: PaymentCheckoutModalProps) {
  const [method, setMethod] = useState<PaymentMethod>('UPI');
  const [vpa, setVpa] = useState('');
  const [vpaVerified, setVpaVerified] = useState(false);
  const [cardNumber, setCardNumber] = useState('');
  const [cardExpiry, setCardExpiry] = useState('');
  const [cardCvv, setCardCvv] = useState('');
  const [bankCode, setBankCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [captured, setCaptured] = useState<PaymentSummary | null>(null);
  const [gatewayMode, setGatewayMode] = useState<'test' | 'live'>('test');
  const activePaymentIdRef = useRef<string | null>(order.latestPayment?.status === 'CREATED' || order.latestPayment?.status === 'AUTHORIZED' ? order.latestPayment.id : null);
  const idempotencyKeyRef = useRef<string | null>(null);

  const amountPaise = order.totalPaise ?? Math.round(order.totalAmount * 100);
  const totalFormatted = rupeesFromPaise(amountPaise);
  const item = order.items?.[0];
  const title = item?.product?.title ?? `Order #${order.id.slice(-8)}`;
  const qtyText = order.quantityKg != null ? `${order.quantityKg.toLocaleString('en-IN')} kg` : item ? `${item.quantity} ${item.unit}` : '1 order';
  const breakdown = order.landed?.breakdown;

  useEffect(() => {
    let active = true;
    paymentsApi.config()
      .then(({ data }) => {
        if (active) setGatewayMode(data.mode);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const validateMethodInputs = (): string | null => {
    if (method === 'UPI') {
      const clean = vpa.trim();
      if (!/^[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}$/.test(clean)) {
        return 'Enter a valid UPI ID (e.g. buyer@okaxis).';
      }
      return null;
    }
    if (method === 'CARD') {
      const digits = cardNumber.replace(/\s+/g, '');
      if (!/^\d{12,19}$/.test(digits)) {
        return 'Enter a valid test card number (12–19 digits).';
      }
      if (!/^\d{2}\s*\/\s*\d{2}$/.test(cardExpiry.trim())) {
        return 'Enter expiry as MM / YY.';
      }
      if (!/^\d{3,4}$/.test(cardCvv.trim())) {
        return 'Enter a 3 or 4 digit CVV.';
      }
      return null;
    }
    if (!bankCode) {
      return 'Choose a bank to authorize NetBanking.';
    }
    return null;
  };

  const ensurePaymentIntent = async (chosenMethod: PaymentMethod): Promise<string> => {
    if (activePaymentIdRef.current) return activePaymentIdRef.current;
    const key = idempotencyKeyRef.current ?? (idempotencyKeyRef.current = newPaymentKey());
    const { data } = await paymentsApi.initiate(order.id, { method: chosenMethod }, key);
    activePaymentIdRef.current = data.payment.id;
    return data.payment.id;
  };

  const handlePay = async () => {
    const validationErr = validateMethodInputs();
    if (validationErr) {
      setError(validationErr);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const paymentId = await ensurePaymentIntent(method);
      const digits = cardNumber.replace(/\s+/g, '');
      const auth = await paymentsApi.simulate(paymentId, {
        method,
        ...(method === 'UPI' ? { vpa: vpa.trim() } : {}),
        ...(method === 'NETBANKING' ? { bankCode } : {}),
        ...(method === 'CARD' ? { cardLast4: digits.slice(-4) } : {}),
      });
      const verified = await paymentsApi.verify({
        gatewayOrderId: auth.data.gatewayOrderId,
        gatewayPaymentId: auth.data.gatewayPaymentId,
        signature: auth.data.signature,
        method,
      });
      activePaymentIdRef.current = null;
      idempotencyKeyRef.current = null;
      setCaptured(verified.data.payment);
      onSuccess(verified.data.payment, verified.data.paymentStatus);
    } catch (e) {
      setError(apiError(e, 'Could not complete payment. Please try again.').message);
    } finally {
      setBusy(false);
    }
  };

  const handleSimulateFailure = async () => {
    setBusy(true);
    setError('');
    try {
      const paymentId = await ensurePaymentIntent(method);
      await paymentsApi.fail(paymentId, {
        reason: 'Test Mode: Simulated payment failure. No amount was debited.',
        method,
      });
      activePaymentIdRef.current = null;
      idempotencyKeyRef.current = null;
      setError('Test Mode: Simulated payment failure. No amount was debited.');
      onFailed?.();
    } catch (e) {
      setError(apiError(e, 'Could not record payment failure.').message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-checkout-title"
      className="fixed inset-0 z-50 bg-[#171717]/35 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-[440px] bg-white border border-[#171717]/[0.08] rounded-xl shadow-[0_8px_24px_rgba(23,23,23,0.08)] overflow-hidden transition-all duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]">
        {/* Header */}
        <div className="px-6 pt-5 pb-4 flex items-center justify-between border-b border-[#171717]/[0.08]">
          <div className="flex items-center gap-2.5">
            <h2 id="payment-checkout-title" className="text-base font-medium text-[#171717]">
              Complete payment
            </h2>
            <span className="px-2 py-0.5 rounded bg-[#F8F9F7] border border-[#171717]/[0.08] text-xs font-medium text-[#525252]">
              {gatewayMode === 'live' ? 'Live · INR' : 'Test Mode · INR'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close payment modal"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#525252] hover:text-[#171717] hover:bg-[#F8F9F7] transition-colors duration-150"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Itemized Summary */}
          <div className="bg-[#F8F9F7] border border-[#171717]/[0.08] rounded-lg p-4 space-y-2.5">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#171717] truncate">{title}</p>
                <p className="text-xs text-[#525252]">{qtyText}</p>
              </div>
              <span className="text-sm font-medium text-[#171717] tabular-nums shrink-0">
                {breakdown ? rupeesFromPaise(breakdown.farmPaise) : totalFormatted}
              </span>
            </div>

            {breakdown && (
              <div className="pt-2 border-t border-[#171717]/[0.08] space-y-1.5 text-xs text-[#525252]">
                <div className="flex items-center justify-between">
                  <span>Transport</span>
                  <span className="tabular-nums">{rupeesFromPaise(breakdown.transportPaise)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Packaging</span>
                  <span className="tabular-nums">{rupeesFromPaise(breakdown.packagingPaise)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Last-mile delivery</span>
                  <span className="tabular-nums">{rupeesFromPaise(breakdown.lastMilePaise)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Platform, spoilage &amp; payment fee</span>
                  <span className="tabular-nums">
                    {rupeesFromPaise(breakdown.platformFeePaise + breakdown.spoilagePaise + breakdown.paymentPaise)}
                  </span>
                </div>
              </div>
            )}

            <div className="pt-2.5 border-t border-[#171717]/[0.1] flex items-center justify-between">
              <span className="text-sm font-medium text-[#171717]">Total</span>
              <span className="text-base font-semibold text-[#171717] tabular-nums">{totalFormatted}</span>
            </div>
          </div>

          {captured ? (
            <div className="space-y-4">
              <div className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-900 space-y-1">
                <p className="flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="w-4 h-4 text-green-700" strokeWidth={1.5} />
                  Payment confirmed
                </p>
                <p className="text-xs text-green-800 tabular-nums">
                  Paid {rupeesFromPaise(captured.amountPaise)} via {captured.method ?? method}
                </p>
                {captured.gatewayPaymentId && (
                  <p className="text-xs text-green-800 font-mono">Transaction ID: {captured.gatewayPaymentId}</p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-full bg-green-700 hover:bg-green-800 text-white text-sm font-medium py-2.5 px-4 rounded-lg transition-colors duration-150"
              >
                Done
              </button>
            </div>
          ) : (
            <>
              {/* Payment Method Tabs */}
              <div
                role="tablist"
                aria-label="Payment methods"
                className="grid grid-cols-3 p-1 bg-[#F8F9F7] border border-[#171717]/[0.08] rounded-lg"
              >
                {METHODS.map(({ id, label, icon: Icon }) => {
                  const active = method === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setMethod(id);
                        setError('');
                      }}
                      className={`py-2 px-3 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors duration-150 ${
                        active
                          ? 'bg-white text-green-700 border border-[#171717]/[0.1]'
                          : 'text-[#525252] hover:text-[#171717] border border-transparent'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" strokeWidth={1.5} />
                      {label}
                    </button>
                  );
                })}
              </div>

              {/* Active Method Fields */}
              {method === 'UPI' && (
                <div className="space-y-1.5">
                  <label htmlFor="kc-upi-input" className="block text-xs font-medium text-[#171717]">
                    UPI ID / VPA
                  </label>
                  <div className="relative">
                    <input
                      id="kc-upi-input"
                      type="text"
                      value={vpa}
                      onChange={(e) => {
                        setVpa(e.target.value);
                        setVpaVerified(false);
                        setError('');
                      }}
                      placeholder="buyer@okaxis"
                      className="input pr-16 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!/^[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}$/.test(vpa.trim())) {
                          setError('Enter a valid UPI ID (e.g. buyer@okaxis).');
                          setVpaVerified(false);
                          return;
                        }
                        setError('');
                        setVpaVerified(true);
                      }}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-green-700 hover:text-green-800 px-1.5 py-0.5"
                    >
                      {vpaVerified ? 'Verified' : 'Verify'}
                    </button>
                  </div>
                  <p className={`text-xs ${vpaVerified ? 'text-green-700' : 'text-[#525252]'}`}>
                    {vpaVerified
                      ? `VPA ${vpa.trim()} verified for instant checkout`
                      : 'Enter your UPI ID to authorize payment'}
                  </p>
                </div>
              )}

              {method === 'CARD' && (
                <div className="space-y-3">
                  <div>
                    <label htmlFor="kc-card-number" className="block text-xs font-medium text-[#171717] mb-1">
                      Card number
                    </label>
                    <input
                      id="kc-card-number"
                      type="text"
                      inputMode="numeric"
                      value={cardNumber}
                      onChange={(e) => {
                        setCardNumber(e.target.value);
                        setError('');
                      }}
                      placeholder="4532 1100 2200 8910"
                      className="input text-sm tabular-nums"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="kc-card-expiry" className="block text-xs font-medium text-[#171717] mb-1">
                        Expiry
                      </label>
                      <input
                        id="kc-card-expiry"
                        type="text"
                        value={cardExpiry}
                        onChange={(e) => {
                          setCardExpiry(e.target.value);
                          setError('');
                        }}
                        placeholder="12 / 28"
                        className="input text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label htmlFor="kc-card-cvv" className="block text-xs font-medium text-[#171717] mb-1">
                        CVV
                      </label>
                      <input
                        id="kc-card-cvv"
                        type="password"
                        inputMode="numeric"
                        maxLength={4}
                        value={cardCvv}
                        onChange={(e) => {
                          setCardCvv(e.target.value);
                          setError('');
                        }}
                        placeholder="123"
                        className="input text-sm tabular-nums"
                      />
                    </div>
                  </div>
                </div>
              )}

              {method === 'NETBANKING' && (
                <div className="space-y-1.5">
                  <label htmlFor="kc-bank-select" className="block text-xs font-medium text-[#171717]">
                    Select bank
                  </label>
                  <select
                    id="kc-bank-select"
                    value={bankCode}
                    onChange={(e) => {
                      setBankCode(e.target.value);
                      setError('');
                    }}
                    className="select text-sm"
                  >
                    <option value="">Choose your bank</option>
                    {BANKS.map((b) => (
                      <option key={b.code} value={b.code}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-[#525252]">Authorize payment via your bank portal</p>
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" strokeWidth={1.5} />
                  <span>{error}</span>
                </div>
              )}

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePay()}
                  className="w-full bg-green-700 hover:bg-green-800 disabled:opacity-60 text-white text-sm font-medium py-2.5 px-4 rounded-lg transition-colors duration-150 tabular-nums"
                >
                  {busy ? 'Authorizing…' : `Pay ${totalFormatted}`}
                </button>
                {gatewayMode === 'test' && (
                  <div className="text-center">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSimulateFailure()}
                      className="text-xs font-medium text-[#525252] hover:text-[#171717] py-1 px-2 rounded transition-colors duration-150"
                    >
                      Simulate payment failure
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3 bg-[#F8F9F7] border-t border-[#171717]/[0.08] flex items-center justify-center gap-1.5 text-xs text-[#525252]">
          <Lock className="w-3.5 h-3.5" strokeWidth={1.5} />
          <span>HMAC-SHA256 verified · Server-validated INR checkout</span>
        </div>
      </div>
    </div>
  );
}

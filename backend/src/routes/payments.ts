import { Router, Request, Response } from 'express';
import { authenticate, AuthRequest } from '../middleware/auth';
import { HttpError } from '../lib/httpError';
import {
  FailPaymentSchema,
  failOrderPayment,
  getOrderPayments,
  getPublicGatewayConfig,
  InitiatePaymentSchema,
  initiateOrderPayment,
  processPaymentWebhook,
  SimulateTestPaymentSchema,
  simulateTestPaymentAuthorization,
  VerifyPaymentSchema,
  verifyAndCapturePayment,
} from '../services/paymentService';

function sendPaymentError(res: Response, e: unknown): void {
  if (e instanceof HttpError) {
    res.status(e.status).json({ error: e.message, code: e.code, ...(e.extra ?? {}) });
    return;
  }
  const err = e as { name?: string; code?: unknown; message?: string; stack?: string } | null;
  console.error('[payments]', {
    name: err?.name,
    code: err?.code,
    message: err?.message,
    stack: err?.stack,
  });
  res.status(500).json({ error: 'Internal server error' });
}

interface RawBodyRequest extends Request {
  rawBody?: string;
}

export function createPaymentsRouter(env?: NodeJS.ProcessEnv): Router {
  const router = Router();

  // GET /api/payments/config
  router.get('/config', (_req: Request, res: Response): void => {
    try {
      res.json(getPublicGatewayConfig(env));
    } catch (e) {
      sendPaymentError(res, e);
    }
  });

  // GET /api/payments/order/:orderId
  router.get('/order/:orderId', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      const result = await getOrderPayments(req.params.orderId, { id: req.user!.id, role: req.user!.role });
      res.json(result);
    } catch (e) {
      sendPaymentError(res, e);
    }
  });

  // POST /api/payments/orders/:orderId/initiate
  router.post('/orders/:orderId/initiate', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
    const headerKey = req.header('idempotency-key')?.trim();
    const rawBody = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const parsed = InitiatePaymentSchema.safeParse(
      headerKey ? { idempotencyKey: headerKey, ...(rawBody as Record<string, unknown>) } : rawBody
    );
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }
    try {
      const result = await initiateOrderPayment(
        req.params.orderId,
        { id: req.user!.id, role: req.user!.role },
        parsed.data,
        env
      );
      res.status(result.idempotent ? 200 : 201).json(result);
    } catch (e) {
      sendPaymentError(res, e);
    }
  });

  // POST /api/payments/:paymentId/simulate (Test Gateway authorization returning HMAC signature for /verify)
  router.post('/:paymentId/simulate', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
    const parsed = SimulateTestPaymentSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }
    try {
      const result = await simulateTestPaymentAuthorization(
        req.params.paymentId,
        { id: req.user!.id, role: req.user!.role },
        parsed.data,
        env
      );
      res.json(result);
    } catch (e) {
      sendPaymentError(res, e);
    }
  });

  // POST /api/payments/verify (HMAC-SHA256 verified capture inside ACID transaction)
  router.post('/verify', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
    const parsed = VerifyPaymentSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }
    try {
      const result = await verifyAndCapturePayment({ id: req.user!.id, role: req.user!.role }, parsed.data, env);
      res.json(result);
    } catch (e) {
      sendPaymentError(res, e);
    }
  });

  // POST /api/payments/:paymentId/fail
  router.post('/:paymentId/fail', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
    const parsed = FailPaymentSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }
    try {
      const result = await failOrderPayment(req.params.paymentId, { id: req.user!.id, role: req.user!.role }, parsed.data);
      res.json(result);
    } catch (e) {
      sendPaymentError(res, e);
    }
  });

  // POST /api/payments/webhook (HMAC-signed idempotent webhook callback)
  router.post('/webhook', async (req: RawBodyRequest, res: Response): Promise<void> => {
    const sig = req.header('x-kc-payment-signature') ?? req.header('x-razorpay-signature');
    const rawBody = req.rawBody ?? JSON.stringify(req.body ?? {});
    try {
      const result = await processPaymentWebhook(rawBody, sig, req.body, env);
      res.json(result);
    } catch (e) {
      sendPaymentError(res, e);
    }
  });

  return router;
}

export default createPaymentsRouter();

/** Order state machine: PENDING -> ACCEPTED -> PROCESSING -> READY -> COMPLETED; CANCELLED only from PENDING or ACCEPTED. */

export const ORDER_STATUSES = ['PENDING', 'ACCEPTED', 'PROCESSING', 'READY', 'COMPLETED', 'CANCELLED'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['READY'],
  READY: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};

/** Which target statuses each role may request (ownership is checked separately by the route). */
export const ROLE_TARGETS: Record<string, OrderStatus[]> = {
  FARMER: ['ACCEPTED', 'PROCESSING', 'READY', 'CANCELLED'],
  BUYER: ['CANCELLED'],
  ADMIN: ['ACCEPTED', 'PROCESSING', 'READY', 'COMPLETED', 'CANCELLED'],
};

export function isOrderStatus(s: unknown): s is OrderStatus {
  return typeof s === 'string' && (ORDER_STATUSES as readonly string[]).includes(s);
}

export type TransitionResult = { ok: true } | { ok: false; httpStatus: 400 | 403 | 409; error: string };

/**
 * Legality is checked before role so that an impossible move (e.g. PENDING -> READY) is always 409,
 * and a legal move the caller's role may not make (e.g. buyer READY -> COMPLETED) is 403.
 */
export function checkTransition(role: string, from: string, to: string): TransitionResult {
  if (!isOrderStatus(to)) return { ok: false, httpStatus: 400, error: `Unknown status "${to}"` };
  if (!isOrderStatus(from)) return { ok: false, httpStatus: 409, error: `Order is in unknown state "${from}"` };
  if (!TRANSITIONS[from].includes(to)) {
    return { ok: false, httpStatus: 409, error: `Illegal transition ${from} -> ${to}` };
  }
  if (!(ROLE_TARGETS[role] ?? []).includes(to)) {
    return { ok: false, httpStatus: 403, error: `Role ${role} cannot set status to ${to}` };
  }
  return { ok: true };
}

/** Statuses buyers may cancel from. */
export function buyerCanCancel(status: string): boolean {
  return status === 'PENDING' || status === 'ACCEPTED';
}

/** Next action the farmer can take, for UI convenience. */
export function nextFarmerStatus(status: string): OrderStatus | null {
  switch (status) {
    case 'PENDING': return 'ACCEPTED';
    case 'ACCEPTED': return 'PROCESSING';
    case 'PROCESSING': return 'READY';
    default: return null;
  }
}

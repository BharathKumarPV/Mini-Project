import type { Order, OrderStatus } from '../types';

export function orderBadge(status: string): string {
  switch (status) {
    case 'PENDING': return 'badge-amber';
    case 'ACCEPTED': case 'PROCESSING': return 'badge-blue';
    case 'READY': case 'COMPLETED': return 'badge-green';
    case 'CANCELLED': return 'badge-red';
    default: return 'badge-gray';
  }
}

export interface Action { to: OrderStatus; label: string; danger?: boolean }

/** Which buttons a role may see. The server is the authority (409 on illegal moves, 403 on wrong role). */
export function actionsFor(role: string | undefined, o: Order): Action[] {
  const s = o.status;
  if (role === 'FARMER') {
    const out: Action[] = [];
    if (s === 'PENDING') out.push({ to: 'ACCEPTED', label: 'Accept' });
    if (s === 'ACCEPTED') out.push({ to: 'PROCESSING', label: 'Start processing' });
    if (s === 'PROCESSING') out.push({ to: 'READY', label: 'Mark ready' });
    if (s === 'PENDING' || s === 'ACCEPTED') out.push({ to: 'CANCELLED', label: 'Cancel', danger: true });
    return out;
  }
  if (role === 'BUYER') {
    // A pooled order can only be cancelled while its batch is still OPEN.
    const batchOpen = !o.batch || o.batch.status === 'OPEN';
    return (s === 'PENDING' || s === 'ACCEPTED') && batchOpen ? [{ to: 'CANCELLED', label: 'Cancel order', danger: true }] : [];
  }
  if (role === 'ADMIN') {
    return s === 'READY' ? [{ to: 'COMPLETED', label: 'Mark completed' }] : [];
  }
  return [];
}


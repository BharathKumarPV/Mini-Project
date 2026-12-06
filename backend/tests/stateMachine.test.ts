import { describe, it, expect } from 'vitest';
import { checkTransition, TRANSITIONS, ORDER_STATUSES } from '../src/services/orderStateMachine';

describe('order state machine', () => {
  it('happy path PENDING -> ACCEPTED -> PROCESSING -> READY (farmer) -> COMPLETED (admin)', () => {
    expect(checkTransition('FARMER', 'PENDING', 'ACCEPTED').ok).toBe(true);
    expect(checkTransition('FARMER', 'ACCEPTED', 'PROCESSING').ok).toBe(true);
    expect(checkTransition('FARMER', 'PROCESSING', 'READY').ok).toBe(true);
    expect(checkTransition('ADMIN', 'READY', 'COMPLETED').ok).toBe(true);
  });
  it('buyer can cancel only while PENDING or ACCEPTED', () => {
    expect(checkTransition('BUYER', 'PENDING', 'CANCELLED').ok).toBe(true);
    expect(checkTransition('BUYER', 'ACCEPTED', 'CANCELLED').ok).toBe(true);
    for (const s of ['PROCESSING', 'READY', 'COMPLETED', 'CANCELLED']) {
      const r = checkTransition('BUYER', s, 'CANCELLED');
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.httpStatus).toBe(409);
    }
  });
  it('illegal transitions are 409', () => {
    const cases: Array<[string, string, string]> = [
      ['FARMER', 'PENDING', 'READY'],
      ['FARMER', 'PENDING', 'PROCESSING'],
      ['FARMER', 'PENDING', 'COMPLETED'],
      ['ADMIN', 'PENDING', 'COMPLETED'],
      ['ADMIN', 'COMPLETED', 'ACCEPTED'],
      ['ADMIN', 'CANCELLED', 'ACCEPTED'],
      ['FARMER', 'READY', 'CANCELLED'],
      ['FARMER', 'ACCEPTED', 'ACCEPTED'],
      ['ADMIN', 'PROCESSING', 'CANCELLED'],
    ];
    for (const [role, from, to] of cases) {
      const r = checkTransition(role, from, to);
      expect(r.ok, `${role} ${from}->${to}`).toBe(false);
      if (!r.ok) expect(r.httpStatus, `${role} ${from}->${to}`).toBe(409);
    }
  });
  it('a legal move by a role that may not make it is 403 (farmer/buyer cannot COMPLETE)', () => {
    const f = checkTransition('FARMER', 'READY', 'COMPLETED');
    expect(!f.ok && f.httpStatus).toBe(403);
    const b = checkTransition('BUYER', 'PENDING', 'ACCEPTED');
    expect(!b.ok && b.httpStatus).toBe(403);
  });
  it('unknown status is 400', () => {
    const r = checkTransition('FARMER', 'PENDING', 'SHIPPED');
    expect(!r.ok && r.httpStatus).toBe(400);
  });
  it('terminal states have no exits and every status is in the table', () => {
    expect(TRANSITIONS.COMPLETED).toEqual([]);
    expect(TRANSITIONS.CANCELLED).toEqual([]);
    ORDER_STATUSES.forEach((s) => expect(TRANSITIONS[s]).toBeDefined());
  });
});

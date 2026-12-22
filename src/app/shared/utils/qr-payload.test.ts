import { describe, expect, it } from 'vitest';
import { createTicketQrPayload, extractQrToken } from './qr-payload';

describe('ticket QR payload', () => {
  it('extracts the opaque token from a team payload', () => {
    const payload = createTicketQrPayload('11111111-1111-4111-8111-111111111111', 'VITS Eagles');
    expect(extractQrToken(payload)).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('keeps legacy plain-token QR values compatible', () => {
    expect(extractQrToken('11111111-1111-4111-8111-111111111111'))
      .toBe('11111111-1111-4111-8111-111111111111');
  });
});

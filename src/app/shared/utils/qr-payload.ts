export interface TicketQrPayload {
  version: 1;
  token: string;
  team: string;
}

export function createTicketQrPayload(token: string, teamName: string): string {
  const payload: TicketQrPayload = {
    version: 1,
    token,
    team: teamName,
  };
  return JSON.stringify(payload);
}

export function extractQrToken(rawCode: string): string {
  const value = rawCode.trim();
  if (!value) return '';

  try {
    const parsed = JSON.parse(value) as Partial<TicketQrPayload>;
    if (parsed.version === 1 && typeof parsed.token === 'string' && parsed.token) {
      return parsed.token;
    }
  } catch {
    // Legacy QR values are plain UUIDs.
  }

  return value;
}

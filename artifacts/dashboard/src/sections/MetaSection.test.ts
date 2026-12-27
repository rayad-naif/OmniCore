import { describe, expect, it } from 'vitest';
import { extraAnswers, loginResult } from './MetaSection';
import { fmtMoney, statusLabel } from './AdsSection';
import { metaWindow } from './PhoneChannels';

describe('Facebook & Instagram helpers', () => {
  it('explains the Facebook Login result', () => {
    expect(loginResult('?meta=connected&pages=2&ads=1&skipped=1')?.text).toBe(
      'Connected 2 Pages and 1 ad account. 1 Page is already connected to another workspace and was skipped.',
    );
    expect(loginResult('?meta=cancelled')?.kind).toBe('info');
    expect(loginResult('?meta=error&message=Expired')).toEqual({
      kind: 'error',
      text: 'Expired',
    });
    expect(loginResult('?x=1')).toBeNull();
  });
  it('lists extra lead answers', () => {
    expect(
      extraAnswers({
        full_name: 'A',
        email: 'a@x.com',
        'which_service?': 'Bridal',
      }),
    ).toEqual(['which service: Bridal']);
  });
  it('formats ad money and statuses', () => {
    expect(fmtMoney(2500, 'USD', true)).toBe(fmtMoney(25, 'USD'));
    expect(
      statusLabel({ status: 'ACTIVE', effective_status: 'CAMPAIGN_PAUSED' }),
    ).toBe('Paused');
    expect(
      statusLabel({ status: 'ACTIVE', effective_status: 'WITH_ISSUES' }),
    ).toBe('Has issues');
  });
  it('knows the Messenger reply window', () => {
    const now = Date.parse('2027-01-10T12:00:00Z');
    expect(metaWindow('2027-01-10T08:00:00Z', now)).toBe('open');
    expect(metaWindow('2027-01-08T08:00:00Z', now)).toBe('human_agent');
    expect(metaWindow('2027-01-01T08:00:00Z', now)).toBe('closed');
    expect(metaWindow(null, now)).toBe('closed');
  });
});

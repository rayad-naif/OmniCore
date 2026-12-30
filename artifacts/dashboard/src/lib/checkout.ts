export type CheckoutResult = {
  url?: string;
  transactionId?: string;
  provider?: string;
  /** What changing the current subscription costs; nothing is changed yet. */
  preview?: PlanChangePreview;
  changed?: boolean;
};

export type PlanChangePreview = {
  trialing: boolean;
  currency: string;
  dueNow: number | null;
  monthly: number | null;
  nextBilledAt: string | null;
};

/** The question the customer answers before their plan changes. */
export function planChangeQuestion(
  planName: string,
  p: PlanChangePreview,
  money: (cents: number, currency: string) => string,
): string {
  const lines = [`Change your plan to ${planName}?`];
  if (p.trialing) lines.push('You pay nothing now. Your free trial continues.');
  else if (p.dueNow === null)
    lines.push('The price difference for this month is settled now.');
  else if (p.dueNow > 0)
    lines.push(`You pay ${money(p.dueNow, p.currency)} now for this month.`);
  else
    lines.push(
      'You pay nothing now. Any unused amount goes towards your next payments.',
    );
  if (p.monthly !== null)
    lines.push(
      `Then ${money(p.monthly, p.currency)} a month${p.nextBilledAt ? `, next on ${new Date(p.nextBilledAt).toLocaleDateString()}` : ''}.`,
    );
  return lines.join('\n');
}

export function checkoutMode(
  result: CheckoutResult,
  paddleAvailable: boolean,
): 'paddle' | 'redirect' {
  if (result.transactionId && result.provider === 'paddle') {
    if (!paddleAvailable) {
      throw new Error(
        'Paddle checkout is not configured. Set VITE_PADDLE_CLIENT_TOKEN and rebuild the dashboard.',
      );
    }
    return 'paddle';
  }

  if (result.url) return 'redirect';

  throw new Error('Checkout provider did not return a hosted checkout URL.');
}

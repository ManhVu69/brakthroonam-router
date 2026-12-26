export const CLAUDE_BILLING_URL = 'https://platform.claude.com/spending/billing';

const NO_CREDIT = /không có credit|hết credit|credit balance is too low/i;

/** One model probe that Anthropic refused because the organization has no API credit. */
export function isNoCreditProbe(probe) {
  return probe?.errorKind === 'insufficient_credit' || NO_CREDIT.test(probe?.responseSnippet || '');
}

/** Based on the message of the latest check, so it survives reloads and clears after a top-up. */
export function isOutOfCredit(account) {
  return account?.provider === 'claude' && NO_CREDIT.test(account.test_message || '');
}

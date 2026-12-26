/**
 * Anthropic Claude authentication.
 *
 * Claude.ai subscription OAuth (Free/Pro/Max) is reserved by Anthropic for Claude Code
 * and Claude.ai. The router previously reused Claude Code's public OAuth client_id with
 * its own callback URL; Anthropic rejects that redirect URI because it is not registered
 * for that client, and borrowing another product's client is not permitted anyway.
 * Third-party tools must authenticate with a Claude Console API key (x-api-key).
 */
const { getDb } = require('../db');

const CLAUDE_API_BASE = 'https://api.anthropic.com';
const ANTHROPIC_VERSION = '2023-06-01';

const CLAUDE_OAUTH_UNSUPPORTED_CODE = 'CLAUDE_OAUTH_UNSUPPORTED';
const CLAUDE_OAUTH_UNSUPPORTED_MESSAGE =
  'Anthropic không cho phép ứng dụng bên thứ ba đăng nhập Claude bằng OAuth của Claude.ai/Claude Code. ' +
  'Hãy tạo API Key tại https://console.anthropic.com/settings/keys và thêm bằng "Nhập API Key thủ công".';
const LEGACY_OAUTH_ACCOUNT_MESSAGE =
  'Phiên Claude OAuth cũ không còn được hỗ trợ và đã bị vô hiệu hóa. Hãy cập nhật API Key Anthropic (sk-ant-...).';
const CLAUDE_NO_CREDIT_MESSAGE =
  'API Key hợp lệ nhưng organization API (Claude Console) không có credit. ' +
  'Gói Claude Pro trên claude.ai không kèm credit API. ' +
  'Nạp credit tại https://platform.claude.com/spending/billing rồi quét lại.';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

/**
 * Error raised whenever code tries to use Claude OAuth credentials. status 401 lets
 * the proxy rotate to the next account instead of retrying the same one.
 */
function createOAuthUnsupportedError(message = CLAUDE_OAUTH_UNSUPPORTED_MESSAGE) {
  const err = new Error(message);
  err.status = 401;
  err.code = CLAUDE_OAUTH_UNSUPPORTED_CODE;
  return err;
}

/**
 * HTML shown on /api/auth/claude/callback. The flow can no longer be started, so any
 * callback (cancelled, missing code, stale state, replayed code) is rejected without
 * touching Anthropic or creating an account. Query values are escaped, never logged.
 */
function renderCallbackRejectedPage(query = {}) {
  const cancelled = query.error === 'access_denied';
  const title = cancelled ? 'Đã hủy đăng nhập Claude' : 'Không thể đăng nhập Claude bằng OAuth';
  const detail = cancelled
    ? 'Bạn đã hủy đăng nhập. Không có tài khoản nào được tạo.'
    : CLAUDE_OAUTH_UNSUPPORTED_MESSAGE;
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body style="background:#0d0d10;color:#fff;font-family:sans-serif;padding:30px;text-align:center;">
  <h2 style="color:#ef4444;">${escapeHtml(title)}</h2>
  <p>${escapeHtml(detail)}</p>
  <a href="/" style="color:#d97706;">Quay lại Dashboard</a>
  <script>
    if (window.opener) {
      window.opener.postMessage({ type: 'CLAUDE_AUTH_ERROR', code: '${cancelled ? 'CANCELLED' : CLAUDE_OAUTH_UNSUPPORTED_CODE}' }, window.location.origin);
    }
  </script>
</body></html>`;
}

/**
 * True when Anthropic refused a request because the organization has no API credit.
 * Anthropic sends this as 400 invalid_request_error ("credit balance is too low"), so the
 * status alone cannot tell it apart from a malformed request.
 */
function isBillingError(status, text) {
  if (Number(status) === 402) return true;
  return [400, 403].includes(Number(status)) && /credit balance is too low|billing_error/i.test(String(text || ''));
}

/**
 * Listing models works without credit, so send a 1-token message to find out whether the
 * key can actually be used. Returns true only on a definite billing refusal.
 */
async function hasNoCredit(key, model, fetchImpl) {
  try {
    const res = await fetchImpl(`${CLAUDE_API_BASE}/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION, 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'Ping' }] }),
      signal: AbortSignal.timeout(10000)
    });
    return !res.ok && isBillingError(res.status, await res.text());
  } catch (_) {
    return false; // advisory check: the key itself was already accepted
  }
}

/**
 * Validate an Anthropic API key with the lightweight, free GET /v1/models call.
 * fetchImpl is injectable so tests never reach the real API. The key is never logged.
 */
async function verifyClaudeApiKey(apiKey, fetchImpl = fetch) {
  const key = String(apiKey || '').trim();
  if (!key) return { status: 'failed', message: 'Thiếu Anthropic API Key.' };

  let res;
  try {
    res = await fetchImpl(`${CLAUDE_API_BASE}/v1/models?limit=100`, {
      method: 'GET',
      headers: { 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION },
      signal: AbortSignal.timeout(10000)
    });
  } catch (err) {
    return { status: 'failed', message: `Không kết nối được tới Anthropic API: ${err.message}` };
  }

  let data = null;
  try { data = await res.json(); } catch (_) {}

  if (res.ok) {
    const count = Array.isArray(data?.data) ? data.data.length : 0;
    const pingModel = count > 0 && (data.data.find(m => /haiku/i.test(m.id)) || data.data[0]).id;
    if (pingModel && await hasNoCredit(key, pingModel, fetchImpl)) {
      return {
        status: 'warning',
        modelsCount: 0,
        accountTier: 'api',
        accountTierLabel: 'Anthropic API Key',
        message: CLAUDE_NO_CREDIT_MESSAGE
      };
    }
    return {
      status: 'verified',
      modelsCount: count,
      accountTier: 'api',
      accountTierLabel: 'Anthropic API Key',
      message: `Anthropic API Key hợp lệ (${count} models khả dụng)`
    };
  }

  const upstreamMsg = data?.error?.message;
  let message;
  // Rate limit / overload / 5xx say nothing about the key itself: don't mark it invalid
  const isTransient = res.status === 429 || res.status === 529 || res.status >= 500;
  if (res.status === 401) message = 'API Key Anthropic không hợp lệ hoặc đã bị thu hồi.';
  else if (res.status === 403) message = 'API Key Anthropic không có quyền truy cập (403).';
  else message = `Anthropic API trả về HTTP ${res.status}`;
  if (upstreamMsg) message += ` (${upstreamMsg})`;
  return { status: isTransient ? 'warning' : 'failed', modelsCount: 0, accountTier: 'api', accountTierLabel: 'Anthropic API Key', message };
}

/**
 * On startup, disable Claude accounts created by the old OAuth flow and drop their
 * stored tokens: they were issued to a client this router may not use, and refreshing
 * them would require impersonating that client. Returns number of rows retired.
 */
function retireLegacyClaudeOAuthAccounts(db = getDb()) {
  const result = db.prepare(`
    UPDATE provider_accounts
    SET is_active = 0, credentials = NULL, test_status = 'failed', test_message = ?,
        last_error = ?, updated_at = CURRENT_TIMESTAMP
    WHERE provider = 'claude' AND auth_type = 'oauth'
      AND (credentials IS NOT NULL OR is_active = 1 OR test_status != 'failed')
  `).run(LEGACY_OAUTH_ACCOUNT_MESSAGE, LEGACY_OAUTH_ACCOUNT_MESSAGE);
  return result.changes;
}

/**
 * When the user supplies an API key for a retired Claude OAuth account, turn it into a
 * regular API-key account. It stays disabled; the caller re-enables it only once the new
 * key verifies, so a mistyped key never enters rotation. Returns true when converted.
 */
function convertLegacyOAuthAccountToApiKey(accountId, db = getDb()) {
  const result = db.prepare(`
    UPDATE provider_accounts
    SET auth_type = 'api_key', credentials = NULL, is_active = 0, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND provider = 'claude' AND auth_type = 'oauth'
  `).run(accountId);
  return result.changes > 0;
}

module.exports = {
  CLAUDE_API_BASE,
  ANTHROPIC_VERSION,
  CLAUDE_OAUTH_UNSUPPORTED_CODE,
  CLAUDE_OAUTH_UNSUPPORTED_MESSAGE,
  LEGACY_OAUTH_ACCOUNT_MESSAGE,
  CLAUDE_NO_CREDIT_MESSAGE,
  isBillingError,
  createOAuthUnsupportedError,
  renderCallbackRejectedPage,
  verifyClaudeApiKey,
  retireLegacyClaudeOAuthAccounts,
  convertLegacyOAuthAccountToApiKey
};

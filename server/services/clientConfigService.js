const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const os = require('os');
const { getDb } = require('../db');

const CODEX_DIR = path.join(os.homedir(), '.codex');
const CODEX_CONFIG_PATH = path.join(CODEX_DIR, 'config.toml');
const CODEX_CONFIG_BACKUP_PATH = CODEX_CONFIG_PATH + '.bak';
const CODEX_AUTH_PATH = path.join(CODEX_DIR, 'auth.json');
const CODEX_AUTH_BACKUP_PATH = CODEX_AUTH_PATH + '.bak';
const MASTER_KEY_ID = 'key_master_codex';
const MASTER_KEY_NAME = 'Brakthroonam Master Client Key';
// Fixed keys written by earlier versions. They are public in the published source, so a
// router that still accepted them would let anyone on the network spend the user's quota.
const LEGACY_MASTER_KEYS = ['sk-brakthroonam-master', 'sk_brakthroonam'];

function generateMasterKey() {
  return `sk-airouter-master-${crypto.randomBytes(24).toString('hex')}`;
}

function isLegacyMasterKey(key) {
  return LEGACY_MASTER_KEYS.includes(key);
}

/** The install's own master key, created (or re-enabled) on demand. */
function ensureMasterApiKey() {
  const db = getDb();
  const row = db.prepare('SELECT key FROM api_keys WHERE id = ?').get(MASTER_KEY_ID);
  if (row && row.key && !isLegacyMasterKey(row.key)) {
    db.prepare('UPDATE api_keys SET is_active = 1 WHERE id = ?').run(MASTER_KEY_ID);
    return row.key;
  }
  const key = generateMasterKey();
  db.prepare(`
    INSERT INTO api_keys (id, name, key, is_active) VALUES (?, ?, ?, 1)
    ON CONFLICT(id) DO UPDATE SET key = excluded.key, is_active = 1
  `).run(MASTER_KEY_ID, MASTER_KEY_NAME, key);
  return key;
}

function replaceLegacyKeysInText(text, newKey) {
  return LEGACY_MASTER_KEYS.reduce(
    (out, legacy) => out.replace(new RegExp(`(?<![\\w-])${legacy}(?![\\w-])`, 'g'), newKey),
    text
  );
}

/** Point an existing Codex setup that still sends a legacy key at the new master key. */
function rewriteCodexLegacyKey(newKey) {
  let rewritten = false;
  if (fs.existsSync(CODEX_CONFIG_PATH)) {
    const content = fs.readFileSync(CODEX_CONFIG_PATH, 'utf8');
    const next = replaceLegacyKeysInText(content, newKey);
    if (next !== content) {
      fs.writeFileSync(CODEX_CONFIG_PATH, next, 'utf8');
      rewritten = true;
    }
  }
  if (fs.existsSync(CODEX_AUTH_PATH)) {
    try {
      const authJson = JSON.parse(fs.readFileSync(CODEX_AUTH_PATH, 'utf8'));
      if (isLegacyMasterKey(authJson.OPENAI_API_KEY)) {
        authJson.OPENAI_API_KEY = newKey;
        fs.writeFileSync(CODEX_AUTH_PATH, JSON.stringify(authJson, null, 2), 'utf8');
        rewritten = true;
      }
    } catch (_) {
      // Unreadable auth.json is left as the user wrote it
    }
  }
  return rewritten;
}

function codexUsesLegacyKey() {
  try {
    const text = [CODEX_CONFIG_PATH, CODEX_AUTH_PATH]
      .filter((file) => fs.existsSync(file))
      .map((file) => fs.readFileSync(file, 'utf8'))
      .join('\n');
    return replaceLegacyKeysInText(text, '') !== text;
  } catch (_) {
    return false;
  }
}

/**
 * Replace any legacy fixed key in the database with a random one, keeping each row's
 * enabled state, and move Codex config that used it onto the new master key.
 * Returns true when something was rotated.
 */
function retireLegacyMasterKeys() {
  const db = getDb();
  const placeholders = LEGACY_MASTER_KEYS.map(() => '?').join(', ');
  const rows = db.prepare(`SELECT id FROM api_keys WHERE key IN (${placeholders})`).all(...LEGACY_MASTER_KEYS);
  const update = db.prepare('UPDATE api_keys SET key = ? WHERE id = ?');
  for (const row of rows) {
    update.run(row.id === MASTER_KEY_ID ? generateMasterKey() : `sk-airouter-${crypto.randomBytes(24).toString('hex')}`, row.id);
  }

  const rewritten = codexUsesLegacyKey() ? rewriteCodexLegacyKey(ensureMasterApiKey()) : false;
  return rows.length > 0 || rewritten;
}

/** True for a key this router wrote into Codex config: the current master key or a legacy one. */
function isRouterKey(key) {
  if (!key) return false;
  if (isLegacyMasterKey(key)) return true;
  const row = getDb().prepare('SELECT key FROM api_keys WHERE id = ?').get(MASTER_KEY_ID);
  return Boolean(row && row.key === key);
}

/**
 * Check Codex configuration status
 */
function getCodexStatus(port = 20129) {
  const exists = fs.existsSync(CODEX_CONFIG_PATH);
  if (!exists) {
    return {
      installed: false,
      isConfigured: false,
      message: 'Không tìm thấy thư mục ~/.codex trên máy'
    };
  }

  try {
    const content = fs.readFileSync(CODEX_CONFIG_PATH, 'utf8');
    const hasBrakthroonam = content.includes('model_provider = "brakthroonam"') || content.includes("model_provider = 'brakthroonam'");
    const targetUrl = `http://127.0.0.1:${port}/v1`;
    const altTargetUrl = `http://localhost:${port}/v1`;
    const hasCorrectUrl = content.includes(targetUrl) || content.includes(altTargetUrl);

    // Check if auth.json is using router key
    let authClean = false;
    if (fs.existsSync(CODEX_AUTH_PATH)) {
      try {
        const authData = JSON.parse(fs.readFileSync(CODEX_AUTH_PATH, 'utf8'));
        authClean = isRouterKey(authData.OPENAI_API_KEY);
      } catch {}
    }

    const isFullyConfigured = hasBrakthroonam && hasCorrectUrl;

    return {
      installed: true,
      isConfigured: isFullyConfigured,
      hasCorrectUrl,
      hasBrakthroonam,
      authClean,
      hasBackup: fs.existsSync(CODEX_CONFIG_BACKUP_PATH) || fs.existsSync(CODEX_AUTH_BACKUP_PATH),
      configPath: CODEX_CONFIG_PATH,
      authPath: CODEX_AUTH_PATH,
      targetPort: port
    };
  } catch (err) {
    return {
      installed: true,
      isConfigured: false,
      error: err.message
    };
  }
}

/**
 * 1-Click Configure Codex Desktop and CLI
 */
function configureCodex(port = 20129) {
  if (!fs.existsSync(CODEX_DIR)) {
    fs.mkdirSync(CODEX_DIR, { recursive: true });
  }

  const masterKey = ensureMasterApiKey();

  // 1. Backup existing config.toml & auth.json once if not already backed up
  if (fs.existsSync(CODEX_CONFIG_PATH) && !fs.existsSync(CODEX_CONFIG_BACKUP_PATH)) {
    try {
      fs.copyFileSync(CODEX_CONFIG_PATH, CODEX_CONFIG_BACKUP_PATH);
    } catch {}
  }
  if (fs.existsSync(CODEX_AUTH_PATH) && !fs.existsSync(CODEX_AUTH_BACKUP_PATH)) {
    try {
      fs.copyFileSync(CODEX_AUTH_PATH, CODEX_AUTH_BACKUP_PATH);
    } catch {}
  }

  // 2. Read existing config.toml or create default
  let configContent = '';
  if (fs.existsSync(CODEX_CONFIG_PATH)) {
    configContent = fs.readFileSync(CODEX_CONFIG_PATH, 'utf8');
  }

  // Update model_provider at top of file
  if (/^model_provider\s*=\s*.*/m.test(configContent)) {
    configContent = configContent.replace(/^model_provider\s*=\s*.*/m, 'model_provider = "brakthroonam"');
  } else {
    configContent = `model_provider = "brakthroonam"\n` + configContent;
  }

  // Remove old 9router provider block if present
  configContent = configContent.replace(/\[model_providers\.9router\][\s\S]*?(?=\n\[|$)/g, '');
  configContent = configContent.replace(/\[model_providers\.9router\.http_headers\][\s\S]*?(?=\n\[|$)/g, '');

  // Remove existing brakthroonam provider block to rewrite cleanly
  configContent = configContent.replace(/\[model_providers\.brakthroonam\][\s\S]*?(?=\n\[|$)/g, '');
  configContent = configContent.replace(/\[model_providers\.brakthroonam\.http_headers\][\s\S]*?(?=\n\[|$)/g, '');

  // Append new brakthroonam provider definition
  const brakthroonamBlock = `
[model_providers.brakthroonam]
name = "Brakthroonam Router"
base_url = "http://127.0.0.1:${port}/v1"
wire_api = "responses"

[model_providers.brakthroonam.http_headers]
Authorization = "Bearer ${masterKey}"
`;

  configContent = configContent.trim() + '\n' + brakthroonamBlock;

  fs.writeFileSync(CODEX_CONFIG_PATH, configContent, 'utf8');

  // 3. Update auth.json so any fallback also uses the Master API Key instead of invalid keys
  let authJson = { auth_mode: 'apikey', OPENAI_API_KEY: masterKey };
  if (fs.existsSync(CODEX_AUTH_PATH)) {
    try {
      authJson = JSON.parse(fs.readFileSync(CODEX_AUTH_PATH, 'utf8'));
    } catch {}
  }
  authJson.auth_mode = 'apikey';
  authJson.OPENAI_API_KEY = masterKey;

  fs.writeFileSync(CODEX_AUTH_PATH, JSON.stringify(authJson, null, 2), 'utf8');

  return {
    success: true,
    message: `Đã cấu hình Codex 1-Click thành công! Đã trỏ về Brakthroonam Router tại cổng ${port}.`,
    configPath: CODEX_CONFIG_PATH,
    authPath: CODEX_AUTH_PATH
  };
}

/**
 * Strip Brakthroonam Router entries from config.toml content
 */
function stripBrakthroonamFromToml(content) {
  let cleaned = content || '';
  cleaned = cleaned.replace(/^model_provider\s*=\s*["']brakthroonam["'][ \t]*\r?\n?/gm, '');
  cleaned = cleaned.replace(/\[model_providers\.brakthroonam\.http_headers\][\s\S]*?(?=\n\[|$)/g, '');
  cleaned = cleaned.replace(/\[model_providers\.brakthroonam\][\s\S]*?(?=\n\[|$)/g, '');
  return cleaned.replace(/\n{3,}/g, '\n\n').trim() + (cleaned.trim() ? '\n' : '');
}

/**
 * Restore original Codex Desktop and CLI configuration
 */
function restoreCodex() {
  let restoredFromBackup = false;

  // 1. Restore config.toml from backup if available, otherwise strip brakthroonam
  if (fs.existsSync(CODEX_CONFIG_BACKUP_PATH)) {
    fs.copyFileSync(CODEX_CONFIG_BACKUP_PATH, CODEX_CONFIG_PATH);
    try {
      fs.unlinkSync(CODEX_CONFIG_BACKUP_PATH);
    } catch {}
    restoredFromBackup = true;

    // Safety net: if an older version overwrote .bak with brakthroonam config, strip it
    try {
      const restored = fs.readFileSync(CODEX_CONFIG_PATH, 'utf8');
      if (/^model_provider\s*=\s*["']brakthroonam["']/m.test(restored)) {
        fs.writeFileSync(CODEX_CONFIG_PATH, stripBrakthroonamFromToml(restored), 'utf8');
      }
    } catch {}
  } else if (fs.existsSync(CODEX_CONFIG_PATH)) {
    const content = fs.readFileSync(CODEX_CONFIG_PATH, 'utf8');
    fs.writeFileSync(CODEX_CONFIG_PATH, stripBrakthroonamFromToml(content), 'utf8');
  }

  // 2. Restore auth.json from backup if available, otherwise remove router master key
  if (fs.existsSync(CODEX_AUTH_BACKUP_PATH)) {
    fs.copyFileSync(CODEX_AUTH_BACKUP_PATH, CODEX_AUTH_PATH);
    try {
      fs.unlinkSync(CODEX_AUTH_BACKUP_PATH);
    } catch {}
    restoredFromBackup = true;
  } else if (fs.existsSync(CODEX_AUTH_PATH)) {
    try {
      const authJson = JSON.parse(fs.readFileSync(CODEX_AUTH_PATH, 'utf8'));
      if (isRouterKey(authJson.OPENAI_API_KEY)) {
        delete authJson.OPENAI_API_KEY;
        if (authJson.auth_mode === 'apikey' && Object.keys(authJson).length === 1) {
          delete authJson.auth_mode;
        }
        fs.writeFileSync(CODEX_AUTH_PATH, JSON.stringify(authJson, null, 2), 'utf8');
      }
    } catch {}
  }

  return {
    success: true,
    restoredFromBackup,
    message: restoredFromBackup
      ? 'Đã khôi phục cấu hình Codex về bản gốc!'
      : 'Đã gỡ bỏ cấu hình Brakthroonam Router khỏi Codex!',
    configPath: CODEX_CONFIG_PATH,
    authPath: CODEX_AUTH_PATH
  };
}

module.exports = {
  getCodexStatus,
  configureCodex,
  restoreCodex,
  ensureMasterApiKey,
  retireLegacyMasterKeys,
  LEGACY_MASTER_KEYS
};

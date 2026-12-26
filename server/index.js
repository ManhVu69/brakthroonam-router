const express = require('express');
const cors = require('cors');
const path = require('path');
const { getDb } = require('./db');
const { initGlobalSkillsOnStartup } = require('./services/skillSyncService');
const { startAntigravityWatcher } = require('./services/antigravitySyncService');
const antigravityMitmService = require('./services/antigravityMitmService');
const { retireLegacyClaudeOAuthAccounts } = require('./services/claudeAuthService');
const { retireLegacyMasterKeys } = require('./services/clientConfigService');
const apiRoutes = require('./routes/apiRoutes');
const proxyRoutes = require('./routes/proxyRoutes');
const { getPublicDir } = require('./seaRuntime');

function createApp() {
  const app = express();

  // Pure Startup: Không tự ý ghi file Global Skills khi boot để tránh ô nhiễm filesystem máy ảo/máy người dùng
  // Skills được kích hoạt theo nhu cầu (On-Demand) từ Web Dashboard qua module Agent Skills Hub
  // initGlobalSkillsOnStartup();

  // Khởi động Daemon theo dõi live chuyển đổi tài khoản Antigravity IDE (2s polling)
  startAntigravityWatcher();

  // Vô hiệu hóa tài khoản Claude OAuth cũ (Anthropic không cấp OAuth cho app bên thứ ba) và xóa token đã lưu
  try {
    const retired = retireLegacyClaudeOAuthAccounts();
    if (retired > 0) console.warn(`[Claude] Disabled ${retired} legacy Claude OAuth account(s); add an Anthropic API key instead.`);
  } catch (err) {
    console.error('[Claude] Failed to retire legacy OAuth accounts:', err.message);
  }

  // Earlier versions shipped one fixed, public client key; swap it for a per-install random one
  try {
    if (retireLegacyMasterKeys()) console.warn('[Security] Replaced the legacy built-in client key with a random one (Codex config updated).');
  } catch (err) {
    console.error('[Security] Failed to retire the legacy client key:', err.message);
  }

  // Basic middleware
  // CORS only for the proxy APIs (clients authenticate with router keys). /api gets no CORS
  // headers, so other web pages cannot read admin responses; see admin-api-same-origin-guard.
  app.use(['/v1', '/anthropic'], cors());
  // Prompts with images need large bodies; the admin API never does (workflow bundles are the
  // biggest), so it gets a small cap to limit memory a single request can pin.
  app.use(['/v1', '/anthropic'], express.json({ limit: '50mb' }));
  app.use(['/v1', '/anthropic'], express.urlencoded({ extended: true, limit: '50mb' }));
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true, limit: '5mb' }));

  // Request logger (optional debug)
  app.use((req, res, next) => {
    if (req.path.startsWith('/v1') || req.path.startsWith('/anthropic')) {
      console.log(`[${new Date().toLocaleTimeString()}] ${req.method} ${req.path}`);
    }
    next();
  });

  // REST API routes
  app.use('/api', apiRoutes);

  // OpenAI / Claude Proxy routes
  app.use('/v1', proxyRoutes);
  app.use('/anthropic', proxyRoutes.anthropicRouter);

  // Serve Frontend UI static build if exists
  const publicDir = getPublicDir();
  app.use(express.static(publicDir));

  // SPA fallback
  app.use((req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/v1')) {
      return res.status(404).json({ error: 'Endpoint not found' });
    }
    const indexPath = path.join(publicDir, 'index.html');
    res.sendFile(indexPath, (err) => {
      if (err) {
        res.status(200).send(`
          <!DOCTYPE html>
          <html>
            <head>
              <title>Brakthroonam Router</title>
              <style>
                body { background: #0f0f11; color: #fff; font-family: sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
                .box { background: #1c1c21; padding: 32px; border-radius: 12px; border: 1px solid #2d2d38; max-width: 500px; text-align: center; }
                h1 { color: #f97316; margin-top: 0; }
                code { background: #272730; padding: 4px 8px; border-radius: 4px; color: #38bdf8; }
              </style>
            </head>
            <body>
              <div class="box">
                <h1>Brakthroonam Router Server Online 🚀</h1>
                <p>Proxy Endpoint: <code>http://localhost:20129/v1</code></p>
                <p>Web Dashboard is currently building...</p>
              </div>
            </body>
          </html>
        `);
      }
    });
  });

  return app;
}

let runtimeNetwork = { port: null, host: null };

function resolveServerConfig({ cliPort = null, cliHost = null } = {}) {
  let savedPort = null;
  let savedHost = null;
  try {
    const db = getDb();
    const row = db.prepare("SELECT value FROM settings WHERE key = 'app_config'").get();
    if (row && row.value) {
      const cfg = JSON.parse(row.value);
      const parsedPort = Number(cfg.port);
      if (Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535) {
        savedPort = parsedPort;
      }
      if (cfg.host === '0.0.0.0' || cfg.host === '127.0.0.1') {
        savedHost = cfg.host;
      }
    }
  } catch (_) {}

  const parsedCliPort = (cliPort !== null && cliPort !== undefined) ? Number(cliPort) : null;
  const effectivePort = (parsedCliPort !== null && Number.isInteger(parsedCliPort) && parsedCliPort >= 0 && parsedCliPort <= 65535)
    ? parsedCliPort
    : (savedPort ?? 20129);
  const effectiveHost = (cliHost === '0.0.0.0' || cliHost === '127.0.0.1' || (typeof cliHost === 'string' && cliHost.trim()))
    ? cliHost.trim()
    : (savedHost ?? '0.0.0.0');

  return { port: effectivePort, host: effectiveHost };
}

function getRuntimeNetwork() {
  return { ...runtimeNetwork };
}

function startServer(port, host) {
  const resolved = resolveServerConfig({
    cliPort: port !== undefined ? port : null,
    cliHost: host !== undefined ? host : null
  });
  const effectivePort = port !== undefined ? port : resolved.port;
  const effectiveHost = host !== undefined ? host : resolved.host;
  const app = createApp();
  return new Promise((resolve, reject) => {
    const listenArgs = effectiveHost === '0.0.0.0' ? [effectivePort] : [effectivePort, effectiveHost];
    const server = app.listen(...listenArgs, () => {
      const actualPort = server.address()?.port || effectivePort;
      runtimeNetwork = { port: actualPort, host: effectiveHost };
      console.log(`\n🚀 Brakthroonam Router is running at http://${effectiveHost === '0.0.0.0' ? 'localhost' : effectiveHost}:${actualPort}`);
      console.log(`📡 OpenAI-Compatible API: http://localhost:${actualPort}/v1`);
      console.log(`🌐 Dashboard: http://localhost:${actualPort}\n`);

      // Khoi dong lai MITM Proxy neu hosts dang bat hoac nguoi dung da bat mitmAutoEnable truoc do
      try {
        if (antigravityMitmService.isHostsConfigured() || antigravityMitmService.isMitmAutoEnableConfigured()) {
          Promise.resolve(antigravityMitmService.enableMitmAll()).then((res) => {
            if (res && !res.hostsConfigured) {
              console.warn('[Brakthroonam Router] ⚠️ MITM port 443 started, but hosts file needs Admin/UAC. Open Settings -> Enable MITM.');
            }
          }).catch((err) => {
            console.warn('[Brakthroonam Router] Warning starting MITM background:', err.message);
          });
        }
      } catch (err) {
        console.warn('[Brakthroonam Router] Warning starting MITM background:', err.message);
      }

      resolve(server);
    });
    server.on('error', (err) => {
      reject(err);
    });
  });
}

module.exports = {
  createApp,
  startServer,
  resolveServerConfig,
  getRuntimeNetwork
};

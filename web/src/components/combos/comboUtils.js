export const STRATEGY_OPTIONS = [
  { value: 'fallback', label: '2-Tier Fallback (Xoay tài khoản + Trượt model dự phòng)' },
  { value: 'round-robin', label: 'Round-Robin (Chia đều luân phiên qua các model + Fallback)' },
  { value: 'weighted', label: 'Weighted (Phân bổ theo trọng số % từng model + Fallback)' }
];

export const STRATEGY_LABELS = {
  fallback: '2-Tier Fallback',
  'round-robin': 'Round-Robin',
  weighted: 'Weighted'
};

export const PROVIDER_SHORT = {
  gemini: 'GM',
  codex: 'CX',
  claude: 'CL'
};

export const PROVIDER_NAMES = {
  gemini: 'Gemini',
  codex: 'Codex',
  claude: 'Claude'
};

export const COMBO_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;

export function validateComboNameClient(rawName) {
  const clean = String(rawName || '').trim();
  if (!clean) return 'Vui lòng nhập tên Combo.';
  if (!COMBO_NAME_RE.test(clean)) {
    return 'Chỉ dùng chữ cái, số và . _ : - (không có khoảng trắng).';
  }
  return '';
}

export function inferClientProvider(modelId, catalogModels = []) {
  const raw = String(modelId || '').trim();
  if (!raw) return 'gemini';
  const found = catalogModels.find((c) => c.id.toLowerCase() === raw.toLowerCase());
  if (found?.provider) return found.provider;

  const m = raw.toLowerCase();
  if (
    m.includes('4.6') ||
    m.includes('argon') ||
    m.includes('hydrogen') ||
    m.includes('carbon') ||
    m.includes('neon') ||
    m.includes('gpt-oss') ||
    m.startsWith('ag/') ||
    m.includes('gemini') ||
    m.includes('antigravity') ||
    m.includes('vertex')
  ) {
    return 'gemini';
  }
  if (
    m.startsWith('cx/') ||
    m.includes('gpt-') ||
    m.includes('o1') ||
    m.includes('o3') ||
    m.includes('codex') ||
    m.includes('sol') ||
    m.includes('astra') ||
    m.includes('6.2') ||
    m.includes('5.6')
  ) {
    return 'codex';
  }
  if (m.includes('claude')) {
    return 'claude';
  }
  return 'gemini';
}

export function isCatalogModelConnected(modelObj, providers = []) {
  if (!modelObj) return false;
  if (modelObj.isDiscovered || modelObj.isReady) return true;
  if (!providers || providers.length === 0) return true;
  const prov = providers.find((p) => p.id === modelObj.provider);
  return prov ? prov.connectedCount > 0 : false;
}

export function computeWeightShares(models = [], weights = {}) {
  const rawWeights = models.map((m) => {
    const val = Number(weights?.[m]);
    return Number.isFinite(val) && val > 0 ? val : 1;
  });
  const total = rawWeights.reduce((acc, w) => acc + w, 0) || 1;
  return models.reduce((map, m, idx) => {
    map[m] = {
      weight: rawWeights[idx],
      percent: Math.round((rawWeights[idx] / total) * 100)
    };
    return map;
  }, {});
}

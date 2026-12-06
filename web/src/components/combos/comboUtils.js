export const STRATEGY_OPTIONS = [
  {
    value: 'fallback',
    label: '2-Tier Fallback',
    description: 'Xoay hết tài khoản ở model #1 rồi mới trượt xuống dự phòng'
  },
  {
    value: 'round-robin',
    label: 'Round-Robin',
    description: 'Chia đều request luân phiên qua các model + tự fallback'
  },
  {
    value: 'weighted',
    label: 'Weighted (Trọng số %)',
    description: 'Phân bổ lưu lượng theo trọng số % từng model + tự fallback'
  }
];

export const STRATEGY_LABELS = {
  fallback: '2-Tier Fallback',
  'round-robin': 'Round-Robin',
  weighted: 'Weighted'
};

export const PRESET_TEMPLATES = [
  {
    id: 'plan',
    name: 'combo-plan',
    label: 'plan',
    models: ['gemini-3.8-flash-high', 'o3-mini', 'gemini-3.8-flash', 'gemini-2.5-pro']
  },
  {
    id: 'code',
    name: 'combo-code',
    label: 'code',
    models: ['gemini-3.8-flash-high', 'gpt-4o', 'gemini-3.8-flash', 'gemini-3.8-flash-medium']
  },
  {
    id: 'test',
    name: 'combo-test',
    label: 'test',
    models: ['gemini-3.8-flash', 'gpt-4o-mini', 'gemini-3.8-flash-medium', 'gemini-3.8-flash-low']
  },
  {
    id: 'review',
    name: 'combo-review',
    label: 'review',
    models: ['gemini-3.8-flash-high', 'gemini-3.8-flash-medium', 'o1', 'gemini-3.8-flash']
  },
  {
    id: 'ask',
    name: 'combo-ask',
    label: 'ask',
    models: ['gemini-3.8-flash-high', 'o3-mini', 'gpt-4o', 'gemini-3.8-flash', 'gemini-2.5-pro']
  }
];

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

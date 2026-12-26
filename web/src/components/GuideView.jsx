import React, { useState, useRef, useEffect } from 'react';
import {
  BookOpen, Check, Copy, Shield, Terminal, Cpu,
  Gauge, Sparkles, Workflow, BarChart3, Settings,
  Network, ArrowRight, ArrowDown, HelpCircle, CheckCircle2,
  Zap, AlertCircle, AlertTriangle
} from 'lucide-react';
import '../styles/style-lock-guide.css';

function resolveValidPort(rawPort) {
  const parsed = Number(rawPort);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : 20129;
}

function getClientGuides(baseUrl, anthropicUrl) {
  return [
    {
      id: 'antigravity',
      label: 'Google Antigravity IDE',
      badge: 'Cần bật MITM',
      summary: 'Bật MITM để router tự động đổi sang tài khoản còn lượt khi bạn dùng Antigravity IDE.',
      steps: [
        <>Mở tab <strong>Provider</strong> và thêm ít nhất 1 tài khoản <strong>Google Gemini</strong>.</>,
        <>Mở tab <strong>Settings → Kết nối IDE</strong> (hoặc bấm vào thẻ MITM ở góc dưới bên trái) để bật MITM.</>,
        <>Mở <strong>Antigravity IDE</strong> và dùng bình thường — router sẽ tự xử lý việc đổi tài khoản ở nền.</>
      ],
      warning: 'Trên Windows, khi bấm bật MITM lần đầu hệ thống sẽ hỏi quyền Admin (UAC) để cài đặt kết nối cục bộ. Hãy chọn Yes/Đồng ý. Nếu không dùng Antigravity IDE nữa, bạn có thể tắt MITM trong Settings.',
      successSignal: 'Góc dưới bên trái Sidebar hiện chấm xanh "MITM Proxy — Live" (rê chuột để xem tài khoản và model đang chạy).'
    },
    {
      id: 'codex',
      label: 'OpenAI Codex / ChatGPT',
      badge: '1-Click',
      summary: 'Tự động cấu hình chỉ với 1 nút bấm để Codex CLI hoặc ChatGPT Desktop chạy qua router.',
      steps: [
        <>Mở tab <strong>Provider</strong> và thêm tài khoản <strong>OpenAI Codex</strong> của bạn.</>,
        <>Mở tab <strong>Settings → Kết nối IDE</strong> và bấm nút <strong>Cấu hình Codex 1-Click</strong>.</>,
        <>Mở lại <strong>Codex CLI</strong> hoặc <strong>ChatGPT Desktop</strong> để áp dụng kết nối mới.</>
      ],
      warning: null,
      successSignal: 'Nút cấu hình báo thành công và không cần bật MITM. Request sẽ xuất hiện trong tab Usage & Analytics khi bạn chat/code.'
    },
    {
      id: 'openai-compat',
      label: 'Cursor / Cline',
      badge: 'Dán Base URL',
      summary: 'Kết nối trực tiếp bằng địa chỉ máy chủ cục bộ, không cần bật MITM.',
      steps: [
        <>Mở tab <strong>Provider</strong> → thêm tài khoản Google Gemini, OpenAI hoặc Claude và bấm <strong>Probe</strong> để kiểm tra.</>,
        <>Vào phần cài đặt <strong>Model / Custom Provider</strong> trong Cursor, Cline, Roo Code hoặc Windsurf.</>,
        <>Dán <strong>Base URL</strong> là <code className="mono-text">{baseUrl}</code> và nhập <strong>API Key</strong> bất kỳ (ví dụ: <code className="mono-text">dummy-key</code>).</>,
        <>Chọn tên model muốn dùng (như <code className="mono-text">gemini-2.5-pro</code>, <code className="mono-text">gpt-4o</code>, <code className="mono-text">claude-sonnet-5-5</code>) hoặc tên <strong>Combo</strong> bạn tạo.</>
      ],
      warning: null,
      successSignal: 'Góc dưới bên trái hiện chấm xanh "Gateway" kèm cổng cục bộ và khi gửi tin nhắn từ IDE, biểu đồ/logs sẽ nhảy số trong tab Usage & Analytics.'
    },
    {
      id: 'claude-code',
      label: 'Claude Code',
      badge: '1-Click',
      summary: 'Chạy Claude Code qua Router bằng API Key Anthropic Console (không dùng đăng nhập gói Claude.ai).',
      steps: [
        <>Mở tab <strong>Provider</strong> → thêm <strong>API Key Anthropic</strong> (sk-ant-...) và bấm <strong>Probe</strong>.</>,
        <>Vào <strong>Settings</strong> → thẻ <strong>Claude Code</strong> → bấm <strong>Kích hoạt</strong>.</>,
        <>Cấu hình thủ công: trong <code className="mono-text">env</code> của <code className="mono-text">~/.claude/settings.json</code> đặt <code className="mono-text">ANTHROPIC_BASE_URL={anthropicUrl}</code> (không thêm <code className="mono-text">/v1</code>), <code className="mono-text">ANTHROPIC_AUTH_TOKEN</code> là một API Key của Router và <code className="mono-text">CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY=1</code>.</>,
        <>Mở lại Claude Code, gõ <code className="mono-text">/model</code> để chọn trong các model tài khoản của bạn gọi được.</>
      ],
      warning: null,
      successSignal: 'Claude Code trả lời bình thường và request xuất hiện trong tab Usage & Analytics.'
    }
  ];
}

const FEATURE_CARDS = [
  {
    id: 'provider',
    title: 'Provider & Tài khoản',
    icon: Network,
    tone: 'mint',
    desc: 'Quản lý nhiều tài khoản Gemini, Codex, Claude; tự động đổi tài khoản khi gặp giới hạn lượt dùng.'
  },
  {
    id: 'quotas',
    title: 'Quota Tracker',
    icon: Gauge,
    tone: 'sky',
    desc: 'Xem hạn mức còn lại của từng tài khoản và bật/tắt nhanh tài khoản sắp hết lượt.'
  },
  {
    id: 'combos',
    title: 'Combos & Dự phòng',
    icon: Cpu,
    tone: 'peach',
    desc: 'Gom nhiều model vào chung 1 tên gọi để tự chuyển sang model dự phòng khi cần.'
  },
  {
    id: 'skills',
    title: 'Agent Skills Hub',
    icon: Sparkles,
    tone: 'mint',
    desc: 'Quản lý và đồng bộ bộ kỹ năng (todo, fix, planning, ask...) sang Antigravity, Codex, Claude Code.'
  },
  {
    id: 'workflow',
    title: 'Workflow Engine',
    icon: Workflow,
    tone: 'sky',
    desc: 'Thiết lập quy trình làm việc nhiều bước (lên kế hoạch, code, kiểm thử, review) cho AI.'
  },
  {
    id: 'usage',
    title: 'Usage & Topology',
    icon: BarChart3,
    tone: 'peach',
    desc: 'Theo dõi luồng xử lý trực tiếp, thống kê lượng dùng và kiểm tra lịch sử request.'
  }
];

const FAQS = [
  {
    q: 'Mỗi lần mở lại Router có cần đăng nhập lại tài khoản không?',
    a: 'Không. Toàn bộ tài khoản OAuth, API Key, Combo, Workflow và Settings được lưu cục bộ trên máy (SQLite). Bạn chỉ cần thêm 1 lần đầu.'
  },
  {
    q: 'Khi nào cần bật MITM, và bên dưới nó hoạt động thế nào?',
    a: 'Chỉ cần bật MITM khi dùng Google Antigravity IDE. Kỹ thuật bên dưới là Local MITM SSL Proxy trên cổng 443 kèm chứng chỉ CA tự ký cục bộ trong Trust Store và file hosts để hoán đổi token ngầm. Các tool khác dùng trực tiếp qua /v1 nên không cần MITM.'
  },
  {
    q: 'Router xử lý lỗi hết lượt (429) và chia tải Combo ra sao?',
    a: 'Khi gặp lỗi 429 / RESOURCE_EXHAUSTED, router tự trượt sang tài khoản khác trong pool. Với Combo, bạn có thể chọn chiến lược fallback (dự phòng tuần tự), round-robin (xoay vòng đều) hoặc weighted (theo trọng số).'
  },
  {
    q: 'Có cần tạo API Key trong Settings để dùng /v1 không?',
    a: 'IDE chạy trên chính máy này: khi tắt Require API Key có thể điền chuỗi bất kỳ (như dummy-key). Máy khác trong mạng LAN luôn phải gửi API Key tạo trong Settings, kể cả khi tắt tùy chọn này. Bật Require API Key để bắt key với mọi kết nối.'
  },
  {
    q: 'Smart Downgrade và Strict Mode khác nhau thế nào?',
    a: 'Smart Downgrade tự động hạ sang tài khoản Pro/Free hoặc thử lần lượt các model trong Combo dự phòng để giữ mạch làm việc không bị gián đoạn. Strict Mode giữ nguyên tài khoản/model đang chọn và dừng lại báo lỗi 429 khi hết lượt để đảm bảo chất lượng.'
  }
];

export default function GuideView({ status, onNavigateTab }) {
  const [activeClientId, setActiveClientId] = useState('antigravity');
  const [copyState, setCopyState] = useState({ key: null, status: null });
  const copyTimerRef = useRef(null);
  const clientSectionRef = useRef(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const port = resolveValidPort(status?.port);
  const baseUrl = `http://localhost:${port}/v1`;
  const clientGuides = getClientGuides(baseUrl, `http://127.0.0.1:${port}/anthropic`);
  const activeClient = clientGuides.find((c) => c.id === activeClientId) || clientGuides[0];

  const handleCopy = async (text, key) => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    if (!navigator.clipboard?.writeText) {
      setCopyState({ key, status: 'error' });
      copyTimerRef.current = setTimeout(() => setCopyState({ key: null, status: null }), 2500);
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopyState({ key, status: 'success' });
    } catch {
      setCopyState({ key, status: 'error' });
    }
    copyTimerRef.current = setTimeout(() => setCopyState({ key: null, status: null }), 2000);
  };

  const navigate = (tabId, sectionDetail = null) => {
    if (typeof onNavigateTab === 'function') {
      onNavigateTab(tabId);
      if (tabId === 'settings' && sectionDetail) {
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('settings-open-section', { detail: sectionDetail }));
        }, 0);
      }
    }
  };

  const scrollToClientSection = () => {
    clientSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const renderCopyButton = (key, label) => {
    const isSuccess = copyState.key === key && copyState.status === 'success';
    const isError = copyState.key === key && copyState.status === 'error';
    const cls = `guide-pill-btn guide-pill-btn--compact${isSuccess ? ' is-copied' : ''}${isError ? ' is-error' : ''}`;
    return (
      <button type="button" className={cls} onClick={() => handleCopy(baseUrl, key)}>
        {isSuccess ? <Check size={12} /> : isError ? <AlertCircle size={12} /> : <Copy size={12} />}
        <span>{isSuccess ? 'Đã chép' : isError ? 'Không thể chép' : label}</span>
      </button>
    );
  };

  return (
    <div className="guide-page">
      <div className="page-header guide-header">
        <div>
          <h1 className="page-title">
            <BookOpen size={22} />
            <span>Hướng dẫn sử dụng Brakthroonam Router</span>
          </h1>
          <p className="page-subtitle">
            Làm theo 3 bước đơn giản dưới đây để thêm tài khoản và kết nối với công cụ bạn đang dùng.
          </p>
        </div>

        <div className="guide-baseurl-box">
          <span className="guide-baseurl-label">Base URL</span>
          <code className="mono-text guide-baseurl-code">{baseUrl}</code>
          {renderCopyButton('baseurl', 'Copy Base URL')}
        </div>
      </div>

      {/* Quickstart 3 bước */}
      <div className="grid-3" style={{ marginBottom: '20px' }}>
        <div className="guide-card guide-card--mint">
          <div className="guide-step-head">
            <span className="guide-step-badge guide-step-badge--mint">BƯỚC 1</span>
            <Zap size={16} color="var(--ink-secondary)" />
          </div>
          <h3 className="guide-card-title">Router đã sẵn sàng</h3>
          <div className="guide-status-pill">
            <CheckCircle2 size={13} />
            <span>Đang chạy (Port {port})</span>
          </div>
          <p className="guide-hint-note">
            Lần sau muốn mở lại app, bạn chỉ cần chạy lệnh <code className="mono-text">npm start</code> hoặc <code className="mono-text">ai-router</code>.
          </p>
        </div>

        <div className="guide-card guide-card--sky">
          <div className="guide-step-head">
            <span className="guide-step-badge guide-step-badge--sky">BƯỚC 2</span>
            <Network size={16} color="var(--ink-secondary)" />
          </div>
          <h3 className="guide-card-title">Thêm tài khoản (làm 1 lần)</h3>
          <p className="guide-card-desc">
            Đăng nhập Gemini, ChatGPT/Codex hoặc thêm API Key Anthropic (Claude) để router tự động đổi tài khoản khi sắp hết lượt. Xong khi thấy nhãn <strong>Active</strong>.
          </p>
          <button
            type="button"
            className="guide-pill-btn guide-pill-btn--compact"
            onClick={() => navigate('provider')}
          >
            <span>Mở Provider</span>
            <ArrowRight size={12} />
          </button>
        </div>

        <div className="guide-card guide-card--peach">
          <div className="guide-step-head">
            <span className="guide-step-badge guide-step-badge--peach">BƯỚC 3</span>
            <Terminal size={16} color="var(--ink-secondary)" />
          </div>
          <h3 className="guide-card-title">Kết nối với IDE của bạn</h3>
          <p className="guide-card-desc">
            Chọn đúng công cụ bạn đang dùng ở khung bên dưới để xem hướng dẫn kết nối nhanh và dấu hiệu nhận biết thành công.
          </p>
          <button
            type="button"
            className="guide-pill-btn guide-pill-btn--compact"
            onClick={scrollToClientSection}
          >
            <span>Chọn công cụ bên dưới</span>
            <ArrowDown size={12} />
          </button>
        </div>
      </div>

      {/* Hướng dẫn kết nối theo từng IDE */}
      <div className="guide-section" id="guide-client-section" ref={clientSectionRef}>
        <div className="guide-section-head">
          <div>
            <h2 className="guide-section-title">
              <Shield size={17} />
              <span>Kết nối theo từng công cụ</span>
            </h2>
            <p className="guide-section-sub">
              Chỉ cần xem đúng tab của phần mềm bạn đang sử dụng
            </p>
          </div>

          <div className="guide-tablist" role="tablist" aria-label="Chọn công cụ kết nối">
            {clientGuides.map((client) => {
              const isSelected = client.id === activeClientId;
              return (
                <button
                  key={client.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`guide-pill-btn guide-pill-btn--compact${isSelected ? ' is-active' : ''}`}
                  onClick={() => setActiveClientId(client.id)}
                >
                  <span>{client.label}</span>
                  <span className="guide-tab-badge">{client.badge}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="guide-panel-muted" role="tabpanel">
          <p className="guide-panel-summary">{activeClient.summary}</p>
          <div className="guide-step-list">
            {activeClient.steps.map((step, idx) => (
              <div key={`${activeClient.id}-${idx}`} className="guide-step-item">
                <CheckCircle2 size={15} className="guide-step-icon" />
                <span>{step}</span>
              </div>
            ))}
          </div>

          {activeClient.id === 'openai-compat' && (
            <div className="guide-snippet-row">
              <div className="guide-snippet-chip">
                <span className="guide-snippet-label">Base URL: </span>
                <code className="mono-text">{baseUrl}</code>
              </div>
              <div className="guide-snippet-chip">
                <span className="guide-snippet-label">API Key: </span>
                <code className="mono-text">dummy-key</code>
              </div>
              {renderCopyButton('snippet-url', 'Copy Base URL')}
            </div>
          )}

          {activeClient.warning && (
            <div className="guide-callout guide-callout--warning">
              <AlertTriangle size={15} className="guide-callout-icon" />
              <div>
                <strong>Lưu ý quyền Admin:</strong> {activeClient.warning}
              </div>
            </div>
          )}

          <div className="guide-callout guide-callout--success">
            <CheckCircle2 size={15} className="guide-callout-icon" />
            <div>
              <strong>Dấu hiệu thành công:</strong> {activeClient.successSignal}
            </div>
          </div>
        </div>
      </div>

      {/* Bản đồ tính năng */}
      <div style={{ marginBottom: '22px' }}>
        <h2 className="guide-section-title" style={{ marginBottom: '12px' }}>
          Các phân hệ trên Dashboard
        </h2>
        <div className="grid-3">
          {FEATURE_CARDS.map((feat) => {
            const Icon = feat.icon;
            return (
              <div
                key={feat.id}
                onClick={() => navigate(feat.id)}
                role="button"
                tabIndex={0}
                className={`guide-card guide-card--${feat.tone} guide-card--interactive`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    navigate(feat.id);
                  }
                }}
              >
                <div>
                  <div className="guide-feature-head">
                    <span className="guide-feature-title">
                      <Icon size={15} />
                      <span>{feat.title}</span>
                    </span>
                    <ArrowRight size={14} color="var(--ink-muted)" />
                  </div>
                  <p className="guide-feature-desc">{feat.desc}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* FAQ */}
      <div className="guide-section" style={{ marginBottom: 0 }}>
        <div className="guide-section-head" style={{ marginBottom: '12px' }}>
          <h2 className="guide-section-title">
            <HelpCircle size={17} />
            <span>Câu hỏi thường gặp & Chi tiết kỹ thuật</span>
          </h2>
          <button
            type="button"
            className="guide-pill-btn guide-pill-btn--compact"
            onClick={() => navigate('settings', 'ide')}
          >
            <Settings size={12} />
            <span>Mở Settings</span>
          </button>
        </div>

        <div className="grid-2" style={{ marginBottom: 0 }}>
          {FAQS.map((item) => (
            <div key={item.q} className="guide-faq-item">
              <div className="guide-faq-q">{item.q}</div>
              <div className="guide-faq-a">{item.a}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

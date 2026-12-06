import React, { useState, useEffect, useRef } from 'react';
import {
  Heart, Copy, Check, Download, Coffee, Building2,
  Wallet, Gift, QrCode, Maximize2, X
} from 'lucide-react';
import qrMb from '../assets/donate/qr_mb.jpg';
import qrMomo from '../assets/donate/qr_momo.jpg';

const TRANSFER_MEMO = 'Ung ho Brakthroonam Router';

const PAYMENT_CHANNELS = [
  {
    id: 'mb',
    tone: 'is-sky',
    title: 'Ngân Hàng MB Bank',
    subtitle: 'VietQR Chuyển Nhanh 24/7',
    badge: 'MB Quân Đội',
    Icon: Building2,
    qrSrc: qrMb,
    qrAlt: 'Mã QR MB Bank - Vũ Văn Mạnh',
    accountName: 'VŨ VĂN MẠNH',
    accountNumber: '251626666869',
    copyAccountKey: 'bank',
    copyAccountToast: 'Đã sao chép số tài khoản MB Bank: 251626666869',
    channelLabel: 'Ngân hàng',
    channelValue: 'MBBank (Quân Đội)',
    memoCopyKey: 'content_mb',
    downloadName: 'vietqr_mbbank_vumanh.jpg',
    downloadLabel: 'Tải Ảnh QR MB Bank',
  },
  {
    id: 'momo',
    tone: 'is-peach',
    title: 'Ví Điện Tử MoMo',
    subtitle: 'Quét Mã Chuyển Tiền Tức Thì',
    badge: 'MoMo QR',
    Icon: Wallet,
    qrSrc: qrMomo,
    qrAlt: 'Mã QR MoMo - Vũ Văn Mạnh',
    accountName: 'VŨ VĂN MẠNH',
    accountNumber: '*******870',
    copyAccountKey: null,
    copyAccountToast: null,
    channelLabel: 'Kênh thanh toán',
    channelValue: 'Ví MoMo (Napas 247)',
    memoCopyKey: 'content_momo',
    downloadName: 'momo_qr_vumanh.jpg',
    downloadLabel: 'Tải Ảnh QR MoMo',
  },
];

const FUND_IMPACTS = [
  'Mua account & API key test độ trễ các mô hình mới',
  'Duy trì hạ tầng phát triển và tài liệu mã nguồn mở',
  'Nâng cấp tính năng Auto-Healing & Smart Load Balancing',
];

export default function DonateView() {
  const [copiedKey, setCopiedKey] = useState(null);
  const [toastMessage, setToastMessage] = useState(null);
  const [zoomedQr, setZoomedQr] = useState(null);

  const copyTimerRef = useRef(null);
  const toastTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!zoomedQr) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setZoomedQr(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [zoomedQr]);

  const showToast = (msg) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 3000);
  };

  const handleCopy = (text, key, toastText) => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedKey(key);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedKey(null), 2000);
    showToast(toastText);
  };

  const openZoomModal = (channel) => {
    setZoomedQr({
      title: channel.title,
      subtitle: channel.subtitle,
      src: channel.qrSrc,
      alt: channel.qrAlt,
      accountName: channel.accountName,
      accountNumber: channel.accountNumber,
      downloadName: channel.downloadName,
    });
  };

  return (
    <div className="donate-shell">
      {toastMessage && (
        <div className="donate-toast-fixed" role="status" aria-live="polite">
          <Check size={16} />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* 1. Page Header */}
      <header className="donate-page-header">
        <div className="donate-title-group">
          <div className="donate-title-badge" aria-hidden="true">
            <Heart size={18} />
          </div>
          <div>
            <h1 className="donate-page-title">Đồng Hành Cùng Brakthroonam Router</h1>
            <p className="donate-page-subtitle">
              Ủng hộ duy trì mã nguồn mở, tối ưu xoay tua quota và hạ tầng thử nghiệm AI Agent
            </p>
          </div>
        </div>

        <div className="donate-header-actions">
          <span className="donate-coffee-chip">
            <Coffee size={14} />
            <span>Mời tác giả 1 ly cà phê</span>
          </span>
        </div>
      </header>

      {/* 2. Muted Editorial Mission Banner */}
      <section className="donate-intro-banner" aria-label="Giới thiệu ủng hộ dự án">
        <div className="donate-intro-copy">
          <div className="donate-intro-eyebrow">
            <Heart size={13} />
            <span>Ủng Hộ &amp; Đồng Hành Cùng Dự Án</span>
          </div>
          <p className="donate-intro-text">
            <mark className="donate-mark-mint">Brakthroonam Router</mark> là dự án mã nguồn mở phát triển phi lợi nhuận nhằm hỗ trợ các kỹ sư AI và lập trình viên Việt Nam quản trị đa tài khoản, tối ưu xoay tua quota và vận hành hệ thống Agent AI tự động. Sự ủng hộ dù nhỏ nhất (<mark className="donate-mark-peach">một ly cà phê</mark>) cũng là nguồn động viên vô giá giúp dự án hoàn thiện!
          </p>
        </div>

        <div className="donate-intro-memo">
          <span className="donate-intro-memo-label">Nội dung CK</span>
          <span className="donate-mono-memo">{TRANSFER_MEMO}</span>
          <button
            type="button"
            className={`donate-btn-pill donate-btn-sm ${copiedKey === 'content_banner' ? 'is-copied' : ''}`}
            onClick={() => handleCopy(TRANSFER_MEMO, 'content_banner', `Đã sao chép nội dung chuyển khoản: ${TRANSFER_MEMO}`)}
            title="Sao chép nội dung chuyển khoản"
          >
            {copiedKey === 'content_banner' ? <Check size={12} /> : <Copy size={12} />}
            <span>{copiedKey === 'content_banner' ? 'Đã chép' : 'Sao chép'}</span>
          </button>
        </div>
      </section>

      {/* 3. Symmetrical 2-Channel QR Cards */}
      <section className="donate-cards-grid" aria-label="Kênh chuyển khoản ủng hộ">
        {PAYMENT_CHANNELS.map((channel) => {
          const ChannelIcon = channel.Icon;
          const isAccountCopied = copiedKey === channel.copyAccountKey;
          const isMemoCopied = copiedKey === channel.memoCopyKey;

          return (
            <article key={channel.id} className={`donate-card ${channel.tone}`}>
              <div className="donate-card-head">
                <div className="donate-channel-wrap">
                  <div className={`donate-channel-icon ${channel.tone}`} aria-hidden="true">
                    <ChannelIcon size={18} />
                  </div>
                  <div>
                    <div className="donate-channel-title">{channel.title}</div>
                    <div className="donate-channel-sub">{channel.subtitle}</div>
                  </div>
                </div>
                <span className={`donate-badge ${channel.tone}`}>{channel.badge}</span>
              </div>

              <div className="donate-qr-stage">
                <button
                  type="button"
                  className="donate-qr-frame"
                  onClick={() => openZoomModal(channel)}
                  title={`Phóng to ${channel.qrAlt}`}
                >
                  <img
                    src={channel.qrSrc}
                    alt={channel.qrAlt}
                    className="donate-qr-img"
                  />
                </button>
                <span className="donate-qr-caption">
                  <QrCode size={13} />
                  <span>Nhấp vào mã QR để phóng to khi quét</span>
                </span>
              </div>

              <div className="donate-details-list">
                <div className="donate-detail-row">
                  <span className="donate-detail-label">Chủ tài khoản</span>
                  <span className="donate-detail-value">{channel.accountName}</span>
                </div>

                <div className="donate-detail-row">
                  <span className="donate-detail-label">Số tài khoản</span>
                  <div className="donate-detail-value">
                    <span className="donate-mono-code donate-tnum">{channel.accountNumber}</span>
                    {channel.copyAccountKey ? (
                      <button
                        type="button"
                        className={`donate-btn-pill donate-btn-sm ${isAccountCopied ? 'is-copied' : ''}`}
                        onClick={() => handleCopy(channel.accountNumber, channel.copyAccountKey, channel.copyAccountToast)}
                        title="Sao chép số tài khoản"
                      >
                        {isAccountCopied ? <Check size={12} /> : <Copy size={12} />}
                        <span>{isAccountCopied ? 'Đã chép' : 'Sao chép'}</span>
                      </button>
                    ) : (
                      <span className="donate-badge is-peach" title="Quét mã QR trên ứng dụng MoMo">
                        <QrCode size={12} />
                        <span>Quét mã QR</span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="donate-detail-row">
                  <span className="donate-detail-label">{channel.channelLabel}</span>
                  <span className="donate-detail-value">{channel.channelValue}</span>
                </div>

                <div className="donate-detail-row">
                  <span className="donate-detail-label">Nội dung CK</span>
                  <div className="donate-detail-value">
                    <span className="donate-mono-memo">{TRANSFER_MEMO}</span>
                    <button
                      type="button"
                      className="donate-btn-icon is-sm"
                      onClick={() => handleCopy(TRANSFER_MEMO, channel.memoCopyKey, `Đã sao chép nội dung chuyển khoản: ${TRANSFER_MEMO}`)}
                      title="Sao chép nội dung"
                      aria-label={`Sao chép nội dung chuyển khoản cho ${channel.title}`}
                    >
                      {isMemoCopied ? <Check size={13} /> : <Copy size={13} />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="donate-card-actions">
                <a
                  href={channel.qrSrc}
                  download={channel.downloadName}
                  className="donate-btn-pill is-full"
                >
                  <Download size={14} />
                  <span>{channel.downloadLabel}</span>
                </a>
                <button
                  type="button"
                  className="donate-btn-icon"
                  onClick={() => openZoomModal(channel)}
                  title="Phóng to mã QR"
                  aria-label={`Phóng to mã QR ${channel.title}`}
                >
                  <Maximize2 size={15} />
                </button>
              </div>
            </article>
          );
        })}
      </section>

      {/* 4. Thank-You & Fund Transparency Card */}
      <section className="donate-thanks-card" aria-label="Lời cảm ơn và mục đích sử dụng quỹ ủng hộ">
        <div className="donate-thanks-head">
          <div className="donate-thanks-title">
            <span className="donate-thanks-icon" aria-hidden="true">
              <Gift size={15} />
            </span>
            <span>Lời Cảm Ơn Từ Đội Ngũ Phát Triển</span>
          </div>
          <span className="donate-badge is-mint">100% Minh Bạch Quỹ Phát Triển</span>
        </div>

        <p className="donate-thanks-desc">
          Dự án <strong>Brakthroonam Router Pro</strong> được sinh ra với mục tiêu giải phóng lập trình viên khỏi gánh nặng quản lý API key, xoay tua tài khoản thủ công và thiết lập môi trường phức tạp cho AI Coding Agents. Toàn bộ tiền donate sẽ được dùng trực tiếp để:
        </p>

        <div className="donate-impact-grid">
          {FUND_IMPACTS.map((item) => (
            <div key={item} className="donate-impact-item">
              <span className="donate-impact-check" aria-hidden="true">
                <Check size={13} />
              </span>
              <span>{item}</span>
            </div>
          ))}
        </div>
      </section>

      {/* 5. QR Zoom Modal */}
      {zoomedQr && (
        <div
          className="donate-modal-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) setZoomedQr(null);
          }}
        >
          <div
            className="donate-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="donate-qr-modal-title"
          >
            <div className="donate-modal-head">
              <div>
                <div id="donate-qr-modal-title" className="donate-modal-title">{zoomedQr.title}</div>
                <div className="donate-modal-sub">{zoomedQr.subtitle}</div>
              </div>
              <button
                type="button"
                className="donate-btn-icon"
                onClick={() => setZoomedQr(null)}
                aria-label="Đóng khung phóng to mã QR"
                title="Đóng (Esc)"
              >
                <X size={16} />
              </button>
            </div>

            <div className="donate-modal-qr-box">
              <img src={zoomedQr.src} alt={zoomedQr.alt} className="donate-modal-qr-img" />
            </div>

            <div className="donate-modal-meta">
              <span className="donate-modal-account-name">{zoomedQr.accountName}</span>
              <span className="donate-mono-code donate-tnum">{zoomedQr.accountNumber}</span>
            </div>

            <div className="donate-card-actions">
              <a
                href={zoomedQr.src}
                download={zoomedQr.downloadName}
                className="donate-btn-pill is-full"
              >
                <Download size={14} />
                <span>Tải Ảnh QR</span>
              </a>
              <button
                type="button"
                className="donate-btn-pill"
                onClick={() => setZoomedQr(null)}
              >
                <span>Đóng</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

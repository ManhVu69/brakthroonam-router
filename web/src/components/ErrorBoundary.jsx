import React from 'react';
import { AlertTriangle, RefreshCw, ArrowLeft } from 'lucide-react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("ErrorBoundary caught an error:", error, errorInfo);
  }

  handleBack = () => {
    this.setState({ hasError: false, error: null });
    if (this.props.onNavigateHome) {
      this.props.onNavigateHome();
    } else {
      window.location.hash = '#gateway';
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" style={{
          padding: '32px 28px',
          margin: '30px auto',
          maxWidth: '600px',
          background: 'var(--bg-surface)',
          borderRadius: 'var(--radius-md)',
          border: 'var(--border-width) solid var(--border-ink)',
          textAlign: 'center',
          color: 'var(--ink-primary)',
          boxShadow: 'var(--shadow-peach)'
        }}>
          <div style={{
            width: '56px',
            height: '56px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--highlight-peach)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 16px',
            border: 'var(--border-width) solid var(--border-ink)'
          }}>
            <AlertTriangle size={28} style={{ color: 'var(--status-danger)' }} />
          </div>
          <h2 style={{ fontSize: '18px', fontWeight: '700', letterSpacing: '-0.3px' }}>Đã xảy ra sự cố hiển thị</h2>
          <p style={{
            color: 'var(--ink-secondary)',
            fontSize: '12.5px',
            margin: '10px 0 24px',
            fontFamily: 'var(--font-mono)',
            background: 'var(--bg-surface-muted)',
            padding: '12px',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--border-subtle)',
            textAlign: 'left',
            overflowWrap: 'anywhere'
          }}>
            {this.state.error?.message || 'Lỗi không xác định.'}
          </p>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px' }}>
            <button
              className="btn btn-secondary"
              onClick={this.handleBack}
              style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '9px 18px', fontSize: '13px' }}
            >
              <ArrowLeft size={15} /> Quay lại Gateway
            </button>
            <button
              className="btn btn-primary"
              onClick={() => {
                this.setState({ hasError: false, error: null });
                window.location.reload();
              }}
              style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '9px 18px', fontSize: '13px' }}
            >
              <RefreshCw size={15} /> Tải lại trang
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

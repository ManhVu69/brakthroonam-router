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
          padding: 'var(--space-4)',
          margin: 'var(--space-6) auto',
          maxWidth: '600px',
          background: 'var(--bg-surface)',
          borderRadius: 'var(--radius-lg)',
          border: '1px solid var(--border-subtle)',
          textAlign: 'center',
          color: 'var(--ink-primary)',
          boxShadow: 'var(--shadow-card)'
        }}>
          <div style={{
            width: '56px',
            height: '56px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-danger-soft)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto var(--space-4)'
          }}>
            <AlertTriangle size={28} style={{ color: 'var(--status-danger)' }} />
          </div>
          <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 600, letterSpacing: 'var(--tracking-tight)' }}>Đã xảy ra sự cố hiển thị</h2>
          <p style={{
            color: 'var(--ink-secondary)',
            fontSize: 'var(--text-xs)',
            margin: 'var(--space-3) 0 var(--space-6)',
            fontFamily: 'var(--font-mono)',
            background: 'var(--bg-surface-muted)',
            padding: 'var(--space-3)',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--border-subtle)',
            textAlign: 'left',
            overflowWrap: 'anywhere'
          }}>
            {this.state.error?.message || 'Lỗi không xác định.'}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 'var(--space-3)' }}>
            <button
              className="btn btn-secondary"
              onClick={this.handleBack}
              style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', paddingInline: 'var(--space-4)', fontSize: 'var(--text-body-sm)' }}
            >
              <ArrowLeft size={15} /> Quay lại Gateway
            </button>
            <button
              className="btn btn-primary"
              onClick={() => {
                this.setState({ hasError: false, error: null });
                window.location.reload();
              }}
              style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', paddingInline: 'var(--space-4)', fontSize: 'var(--text-body-sm)' }}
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

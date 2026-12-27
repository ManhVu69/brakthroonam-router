import React, { useState, useEffect, useCallback } from 'react';
import Sidebar from './components/Sidebar';
import GatewayProvidersView from './components/GatewayProvidersView';
import QuotaTrackerView from './components/QuotaTrackerView';
import SkillsView from './components/SkillsView';
import CombosView from './components/CombosView';
import WorkflowView from './components/WorkflowView';
import UsageView from './components/UsageView';
import SettingsView from './components/SettingsView';
import DonateView from './components/DonateView';
import GuideView from './components/GuideView';
import ErrorBoundary from './components/ErrorBoundary';
import { Menu, X } from 'lucide-react';
import { initTheme, subscribeThemeChanges } from './utils/theme';

const VALID_TABS = ['provider', 'gateway', 'quotas', 'skills', 'combos', 'workflow', 'usage', 'settings', 'guide', 'donate'];

function getTabFromHash() {
  const raw = window.location.hash.replace(/^#\/?/, '').toLowerCase();
  if (raw.startsWith('combos/roles')) return 'workflow';
  const root = raw.split('/')[0].split('?')[0];
  if (root === 'gateway') return 'provider';
  if (root === 'tasks') return 'usage';
  return VALID_TABS.includes(root) ? root : 'provider';
}

export default function App() {
  const [currentTab, setCurrentTab] = useState(getTabFromHash);
  const [status, setStatus] = useState(null);
  // Only matters below 768px, where the sidebar is an off-canvas drawer
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    if (!mobileNavOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setMobileNavOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileNavOpen]);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/status');
      const data = await res.json();
      setStatus(data);
    } catch (e) {
      console.error(e);
    }
  }, []);

  useEffect(() => {
    initTheme();
    const unsubTheme = subscribeThemeChanges(() => {});

    // Async fetch: state is set after the response arrives, not during this effect
    // eslint-disable-next-line react/set-state-in-effect
    fetchStatus();

    const handleHashChange = () => {
      const tab = getTabFromHash();
      setCurrentTab(tab);
    };

    window.addEventListener('hashchange', handleHashChange);
    return () => {
      unsubTheme();
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, [fetchStatus]);

  const handleSelectTab = (tabId) => {
    if (!VALID_TABS.includes(tabId)) return;
    setMobileNavOpen(false);
    setCurrentTab(tabId);
    window.location.hash = `#${tabId}`;
  };

  return (
    <ErrorBoundary onNavigateHome={() => handleSelectTab('provider')}>
      <div className="app-container">
        <header className="mobile-topbar">
          <button
            type="button"
            className="mobile-nav-toggle"
            onClick={() => setMobileNavOpen((open) => !open)}
            aria-label={mobileNavOpen ? 'Đóng menu điều hướng' : 'Mở menu điều hướng'}
            aria-expanded={mobileNavOpen}
            aria-controls="app-sidebar"
          >
            {mobileNavOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
          <span className="mobile-topbar-title">Brakthroonam Router</span>
        </header>

        <div
          className={`mobile-nav-backdrop${mobileNavOpen ? ' mobile-nav-backdrop--open' : ''}`}
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />

        <Sidebar
          currentTab={currentTab}
          setCurrentTab={handleSelectTab}
          status={status}
          isMobileOpen={mobileNavOpen}
        />

        <main className="main-content">
          <ErrorBoundary key={currentTab} onNavigateHome={() => handleSelectTab('provider')}>
            <div className="view-enter">
              {(currentTab === 'provider' || currentTab === 'gateway') && (
                <GatewayProvidersView
                  status={status}
                  onStatusChange={fetchStatus}
                />
              )}

              {currentTab === 'quotas' && (
                <QuotaTrackerView />
              )}

              {currentTab === 'skills' && (
                <SkillsView />
              )}

              {currentTab === 'combos' && (
                <CombosView />
              )}

              {currentTab === 'workflow' && (
                <WorkflowView />
              )}

              {currentTab === 'usage' && (
                <UsageView />
              )}

              {currentTab === 'settings' && (
                <SettingsView
                  status={status}
                  onStatusChange={fetchStatus}
                />
              )}

              {currentTab === 'guide' && (
                <GuideView
                  status={status}
                  onNavigateTab={handleSelectTab}
                />
              )}

              {currentTab === 'donate' && (
                <DonateView />
              )}
            </div>
          </ErrorBoundary>
        </main>
      </div>
    </ErrorBoundary>
  );
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  GitBranch,
  Layers,
  RefreshCw,
  Search,
  Workflow,
  Zap
} from 'lucide-react';

export default function TaskHeaderBar({
  totalRunningCount = 0,
  sessionsCount = 0,
  autoRefresh = true,
  onToggleAutoRefresh,
  onRefresh,
  loading = false
}) {
  return (
    <header className="tasks-page-header">
      <div className="tasks-title-group">
        <div className="tasks-title-badge">
          <Workflow size={18} />
        </div>
        <h1 className="tasks-page-title">Task Execution</h1>
      </div>

      <div className="tasks-header-actions">
        <span className={`tasks-badge ${totalRunningCount > 0 ? 'is-nav' : 'is-mint'} tnum`}>
          <span className={`tasks-status-dot ${totalRunningCount > 0 ? 'is-running' : 'is-done'}`} />
          {totalRunningCount > 0
            ? `${totalRunningCount} Đang chạy • ${sessionsCount} Phiên`
            : `${sessionsCount} Phiên`}
        </span>

        <button
          type="button"
          onClick={onToggleAutoRefresh}
          className={`tasks-btn-pill ${autoRefresh ? 'is-active' : ''}`}
          title={autoRefresh ? 'Tự động đồng bộ mỗi 2.5 giây' : 'Đã tạm dừng đồng bộ'}
        >
          <span className={`tasks-status-dot ${autoRefresh ? 'is-running' : 'is-muted'}`} />
          <span>{autoRefresh ? 'Live Sync' : 'Tạm dừng'}</span>
        </button>

        <button
          type="button"
          onClick={onRefresh}
          className="tasks-btn-icon"
          title="Làm mới"
          aria-label="Làm mới"
        >
          <RefreshCw size={14} className={loading ? 'tasks-spin' : ''} />
        </button>
      </div>
    </header>
  );
}

export function TaskSessionBar({
  project,
  task,
  activeSessions = [],
  currentSelectedSession,
  selectedConversationId,
  autoFollowLatest = true,
  onSelectSession,
  onToggleAutoFollow
}) {
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [searchTaskQuery, setSearchTaskQuery] = useState('');
  const dropdownRef = useRef(null);
  const searchInputRef = useRef(null);

  useEffect(() => {
    if (!isDropdownOpen) return undefined;

    const focusTimer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 0);

    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsDropdownOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setIsDropdownOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isDropdownOpen]);

  const filteredSessions = useMemo(() => {
    const q = searchTaskQuery.trim().toLowerCase();
    if (!q) return activeSessions;
    return activeSessions.filter((s) => (
      (s.id && s.id.toLowerCase().includes(q)) ||
      (s.title && s.title.toLowerCase().includes(q)) ||
      (s.command && s.command.toLowerCase().includes(q))
    ));
  }, [activeSessions, searchTaskQuery]);

  const displayId = currentSelectedSession?.id || task?.id || 'task-standby';
  const displayCommand = currentSelectedSession?.command || task?.command || '/todo';
  const displayTitle = currentSelectedSession?.shortTitle || currentSelectedSession?.title || task?.title || 'Chưa có tác vụ';
  const isCurrentRunning = (currentSelectedSession?.status || task?.status) === 'running';

  return (
    <div className="tasks-switcher-bar">
      <div
        className="tasks-project-chip"
        title={project?.path || 'D:\\startup\\ai-router'}
      >
        <GitBranch size={13} />
        <span className="tasks-project-name">{project?.name || 'ai-router'}</span>
      </div>

      <div ref={dropdownRef} className="tasks-dropdown">
        <button
          type="button"
          onClick={() => activeSessions.length > 0 && setIsDropdownOpen((prev) => !prev)}
          className={`tasks-dropdown-trigger ${isDropdownOpen ? 'is-open' : ''}`}
          disabled={activeSessions.length === 0}
          title={activeSessions.length > 0 ? 'Chọn phiên làm việc khác' : 'Chưa có phiên nào'}
        >
          <div className="tasks-dropdown-left">
            <Layers size={13} className="tasks-shrink-0" />
            <span className={`tasks-status-dot ${isCurrentRunning ? 'is-running' : 'is-done'}`} />
            <span className="tasks-mono-chip">{displayId}</span>
            {displayCommand && (
              <span className="tasks-badge is-mint mono-text">{displayCommand}</span>
            )}
            <span className="tasks-dropdown-title">{displayTitle}</span>
          </div>

          <div className="tasks-dropdown-right">
            <span className="tasks-badge is-muted tnum">
              {activeSessions.length} tác vụ
            </span>
            <ChevronDown
              size={14}
              className={`tasks-dropdown-chevron ${isDropdownOpen ? 'is-open' : ''}`}
            />
          </div>
        </button>

        {isDropdownOpen && (
          <div className="tasks-dropdown-menu">
            <div className="tasks-dropdown-search">
              <Search size={13} />
              <input
                ref={searchInputRef}
                type="text"
                value={searchTaskQuery}
                onChange={(e) => setSearchTaskQuery(e.target.value)}
                placeholder="Tìm theo ID, nội dung hoặc lệnh (/todo, /fix, /ask)..."
                onClick={(e) => e.stopPropagation()}
                className="tasks-dropdown-input"
              />
              {searchTaskQuery && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSearchTaskQuery('');
                  }}
                  className="tasks-dropdown-clear"
                >
                  Xóa
                </button>
              )}
            </div>

            <div className="tasks-dropdown-list">
              {filteredSessions.length === 0 ? (
                <div className="tasks-dropdown-empty">
                  Không tìm thấy tác vụ khớp với &ldquo;{searchTaskQuery}&rdquo;
                </div>
              ) : (
                filteredSessions.map((sess) => {
                  const isSelected = sess.conversationId === selectedConversationId;
                  const isRunning = sess.status === 'running';

                  return (
                    <button
                      key={sess.conversationId}
                      type="button"
                      onClick={() => {
                        setIsDropdownOpen(false);
                        onSelectSession(sess.conversationId);
                      }}
                      className={`tasks-session-item ${isSelected ? 'is-selected' : ''}`}
                    >
                      <div className="tasks-dropdown-left">
                        <span className={`tasks-status-dot ${isRunning ? 'is-running' : 'is-done'}`} />
                        <span className="tasks-mono-chip">{sess.id}</span>
                        {sess.command && (
                          <span className="tasks-badge is-mint mono-text">{sess.command}</span>
                        )}
                        <span className="tasks-session-title">{sess.title}</span>
                      </div>

                      <div className="tasks-dropdown-right">
                        <span className="tasks-session-time tnum">{sess.timeAgo}</span>
                        {isSelected && <Check size={14} strokeWidth={2.5} />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="tasks-dropdown-foot">
              <span>Nhấn <b>Esc</b> để đóng</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleAutoFollow();
                  setIsDropdownOpen(false);
                }}
                className="tasks-dropdown-foot-btn"
              >
                <Zap size={11} />
                <span>{autoFollowLatest ? 'Đang Auto-Follow (Bật)' : 'Chuyển sang Auto-Follow'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={onToggleAutoFollow}
        className={`tasks-btn-pill is-sm ${autoFollowLatest ? 'is-active' : ''}`}
        title={autoFollowLatest ? 'Tự động theo dõi phiên mới nhất' : 'Đang ghim phiên đang xem'}
      >
        <Zap size={12} />
        <span>{autoFollowLatest ? 'Auto-Follow' : 'Đã ghim'}</span>
      </button>
    </div>
  );
}

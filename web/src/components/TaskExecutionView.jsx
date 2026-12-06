import React, { useState, useEffect, useRef } from 'react';
import {
  ListTodo,
  Workflow,
  Cpu,
  Layers,
  Terminal,
  FileText,
  Clock,
  Play,
  RefreshCw,
  Search,
  FileCode,
  ShieldCheck,
  Eye,
  Activity,
  Check,
  Copy,
  Sparkles,
  Zap,
  Globe,
  ChevronDown,
  ChevronUp,
  GitBranch,
  Minus
} from 'lucide-react';

export default function TaskExecutionView() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [selectedSubagentId, setSelectedSubagentId] = useState(null);
  const [selectedStageId, setSelectedStageId] = useState(null);
  const [selectedConversationId, setSelectedConversationId] = useState(null);
  const [autoFollowLatest, setAutoFollowLatest] = useState(true);
  const [copiedText, setCopiedText] = useState(null);
  const [showDetailPanel, setShowDetailPanel] = useState(true);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [searchTaskQuery, setSearchTaskQuery] = useState('');

  const refreshTimerRef = useRef(null);
  const dropdownRef = useRef(null);

  const fetchData = async (overrideConvId = null) => {
    try {
      const activeId = overrideConvId !== null ? overrideConvId : (autoFollowLatest ? '' : selectedConversationId || '');
      const url = `/api/tasks/live?t=${Date.now()}${activeId ? `&conversationId=${encodeURIComponent(activeId)}` : ''}`;
      const res = await fetch(url);
      if (res.ok) {
        const json = await res.json();
        setData(json);

        if (!selectedConversationId || autoFollowLatest) {
          if (json.conversationId) {
            setSelectedConversationId(json.conversationId);
          }
        }

        if (!selectedSubagentId && json.subagents && json.subagents.length > 0) {
          const running = json.subagents.find((s) => s.status === 'running');
          setSelectedSubagentId(running ? running.id : json.subagents[0].id);
        }
      }
    } catch (err) {
      console.error('Failed to fetch live task execution:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const initTimer = setTimeout(() => {
      fetchData();
    }, 0);

    if (autoRefresh) {
      refreshTimerRef.current = setInterval(() => {
        fetchData();
      }, 2500);
    }

    return () => {
      clearTimeout(initTimer);
      if (refreshTimerRef.current) clearInterval(refreshTimerRef.current);
    };
  }, [autoRefresh, autoFollowLatest, selectedConversationId]);

  useEffect(() => {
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

    if (isDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isDropdownOpen]);

  const handleSelectSession = (convId) => {
    setSelectedConversationId(convId);
    setAutoFollowLatest(false);
    setIsDropdownOpen(false);
    fetchData(convId);
  };

  const handleToggleAutoFollow = () => {
    const next = !autoFollowLatest;
    setAutoFollowLatest(next);
    if (next) {
      fetchData('');
    }
  };

  const handleCopy = (text, e) => {
    if (e) e.stopPropagation();
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedText(text);
    setTimeout(() => setCopiedText(null), 2000);
  };

  const activeSessions = data?.activeSessions || [];
  const totalRunningCount = data?.totalActiveSessions || activeSessions.filter((s) => s.status === 'running').length;
  const currentSelectedSession = activeSessions.find(
    (s) => s.conversationId === (data?.conversationId || selectedConversationId)
  ) || activeSessions[0] || null;

  const filteredSessions = activeSessions.filter((s) => {
    if (!searchTaskQuery.trim()) return true;
    const q = searchTaskQuery.toLowerCase();
    return (s.id && s.id.toLowerCase().includes(q)) ||
      (s.title && s.title.toLowerCase().includes(q)) ||
      (s.command && s.command.toLowerCase().includes(q));
  });
  const project = data?.project || { name: 'ai-router', path: 'D:\\startup\\ai-router' };
  const task = data?.task || { id: 'task-active', command: '/todo', title: 'Quy trình phát triển tính năng / sửa lỗi tuần hoàn khép kín', status: 'running' };
  const pipelineStages = data?.pipelineStages || [];
  const parentCombo = data?.parentCombo || {};
  const subagents = data?.subagents || [];
  const selectedSubagent = subagents.find((s) => s.id === selectedSubagentId) || subagents[0] || null;

  const activeOrLatestStage = pipelineStages.find((s) => s.status === 'running' || s.status === 'waiting_approval' || s.status === 'revising_plan') ||
    [...pipelineStages].reverse().find((s) => (s.status === 'completed' || s.status === 'auto_approved') && s.status !== 'bypassed') ||
    pipelineStages.find((s) => s.status !== 'bypassed') ||
    pipelineStages[0] || null;

  const selectedStage = pipelineStages.find((s) => s.id === selectedStageId) || activeOrLatestStage;

  const getComboStyle = (comboId = '') => {
    const id = (comboId || '').toLowerCase();
    if (id.includes('test')) {
      return { variantClass: 'is-test', icon: Terminal, label: 'Kiểm Thử & Test' };
    }
    if (id.includes('plan') || id.includes('gate') || id.includes('approval')) {
      return { variantClass: 'is-plan', icon: Workflow, label: 'Lên Kế Hoạch' };
    }
    if (id.includes('review')) {
      return { variantClass: 'is-review', icon: ShieldCheck, label: 'Thẩm Định Đa Chiều' };
    }
    if (id.includes('ask')) {
      return { variantClass: 'is-ask', icon: Sparkles, label: 'Cố Vấn Kỹ Thuật' };
    }
    if (id.includes('todo')) {
      return { variantClass: 'is-todo', icon: ListTodo, label: 'Chu Trình /todo' };
    }
    return { variantClass: 'is-code', icon: Cpu, label: 'Lập Trình & Code' };
  };

  const getActionIcon = (type = '') => {
    const t = (type || '').toLowerCase();
    if (t === 'read_file') return <FileText size={16} />;
    if (t === 'run_command') return <Terminal size={16} />;
    if (t === 'edit_file' || t === 'write_file') return <FileCode size={16} />;
    if (t.includes('browser') || t.includes('webview')) return <Globe size={16} />;
    if (t.includes('review') || t.includes('shield')) return <ShieldCheck size={16} />;
    return <Activity size={16} />;
  };

  const comboTheme = getComboStyle(parentCombo.id);
  const ParentIcon = comboTheme.icon;

  const stageRightBadgeVariant = selectedStage?.risk?.level === 'high'
    ? 'is-danger'
    : selectedStage?.risk?.level === 'low'
      ? 'is-mint'
      : selectedStage?.status === 'running'
        ? 'is-nav'
        : selectedStage?.status === 'waiting_approval'
          ? 'is-peach'
          : 'is-mint';

  const subagentsGridClass = subagents.length <= 1
    ? 'is-single'
    : subagents.length === 2
      ? 'is-two'
      : 'is-three';

  return (
    <div className="tasks-shell">
      {/* 1. TOP TOOLBAR: TIÊU ĐỀ & ĐỒNG BỘ */}
      <div className="tasks-page-header">
        <div className="tasks-title-group">
          <div className="tasks-title-badge">
            <Workflow size={20} />
          </div>
          <div>
            <h1 className="tasks-page-title">
              Sơ Đồ Tiến Trình &amp; Điều Phối Subagents
            </h1>
            <p className="tasks-page-subtitle">
              Bức tranh toàn cảnh: Chu trình 5 bước /todo, bối cảnh Dự Án &amp; Tác Vụ và mạng lưới Subagents thời gian thực
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="tasks-header-actions">
          <div className="tasks-runtime-pill">
            <Zap size={14} />
            <span>Dữ Liệu Thời Gian Thực (Antigravity Runtime)</span>
          </div>

          <button
            type="button"
            onClick={() => setAutoRefresh(!autoRefresh)}
            className={`tasks-btn-pill ${autoRefresh ? 'is-active' : ''}`}
          >
            <span className={`tasks-status-dot ${autoRefresh ? 'is-running' : 'is-muted'}`} />
            <span>{autoRefresh ? 'Live Sync' : 'Dừng'}</span>
          </button>

          <button
            type="button"
            onClick={() => fetchData()}
            className="tasks-btn-icon"
            title="Làm mới"
            aria-label="Làm mới"
          >
            <RefreshCw size={14} className={loading ? 'tasks-spin' : ''} />
          </button>
        </div>
      </div>

      {/* 2. BẢNG ĐIỀU PHỐI ĐA NHIỆM & BỐI CẢNH DỰ ÁN */}
      <div className="tasks-panel">
        {/* Top Header: Workspace Info + Auto-Follow Toolbar */}
        <div className="tasks-console-head">
          <div className="tasks-project-group">
            <div className="tasks-project-icon">
              <GitBranch size={16} />
            </div>
            <div className="tasks-project-meta">
              <span className="tasks-project-name">
                {project.name || 'ai-router'}
              </span>
              <span className="tasks-mono-chip">
                {project.path || 'D:\\startup\\ai-router'}
              </span>
            </div>
          </div>

          <div className="tasks-console-controls">
            <span className={`tasks-badge ${totalRunningCount > 0 ? 'is-sky' : 'is-mint'} tnum`}>
              <span className={`tasks-status-dot ${totalRunningCount > 0 ? 'is-running' : 'is-done'}`} />
              {totalRunningCount > 0 ? `${totalRunningCount} Task Đang Chạy` : 'Đã Hoàn Tất'} • {activeSessions.length} Phiên
            </span>

            <button
              type="button"
              onClick={handleToggleAutoFollow}
              className={`tasks-btn-pill is-sm ${autoFollowLatest ? 'is-active' : ''}`}
              title={autoFollowLatest ? 'Tự động nhảy sang task mới nhất' : 'Đang ghim xem task đã chọn'}
            >
              <Zap size={12} />
              <span>{autoFollowLatest ? 'Auto-Follow: BẬT' : 'Ghim Task Này'}</span>
            </button>
          </div>
        </div>

        {/* Middle Stream: Dropdown Task Selector */}
        {activeSessions && activeSessions.length > 0 && (
          <div ref={dropdownRef} className="tasks-dropdown">
            <button
              type="button"
              onClick={() => setIsDropdownOpen(!isDropdownOpen)}
              className={`tasks-dropdown-trigger ${isDropdownOpen ? 'is-open' : ''}`}
              title="Click để chọn tác vụ khác"
            >
              <div className="tasks-dropdown-left">
                <Layers size={14} style={{ flexShrink: 0 }} />
                <span className={`tasks-status-dot ${currentSelectedSession?.status === 'running' ? 'is-running' : 'is-done'}`} />
                <span className="tasks-mono-chip">
                  {currentSelectedSession?.id || task.id}
                </span>

                {(currentSelectedSession?.command || task.command) && (
                  <span className="tasks-badge is-mint mono-text">
                    {currentSelectedSession?.command || task.command}
                  </span>
                )}

                <span className="tasks-dropdown-title">
                  {currentSelectedSession?.shortTitle || currentSelectedSession?.title || task.title}
                </span>
              </div>

              <div className="tasks-dropdown-right">
                <span className="tasks-badge is-muted tnum">
                  {activeSessions.length} tác vụ
                </span>
                <ChevronDown
                  size={15}
                  style={{
                    transition: 'transform 0.2s ease',
                    transform: isDropdownOpen ? 'rotate(180deg)' : 'none'
                  }}
                />
              </div>
            </button>

            {isDropdownOpen && (
              <div className="tasks-dropdown-menu">
                <div className="tasks-dropdown-search">
                  <Search size={14} />
                  <input
                    type="text"
                    value={searchTaskQuery}
                    onChange={(e) => setSearchTaskQuery(e.target.value)}
                    placeholder="Tìm tác vụ theo nội dung, ID hoặc lệnh (/todo, /fix)..."
                    onClick={(e) => e.stopPropagation()}
                    className="tasks-dropdown-input"
                    autoFocus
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
                      Không tìm thấy tác vụ nào khớp với &ldquo;{searchTaskQuery}&rdquo;
                    </div>
                  ) : (
                    filteredSessions.map((sess) => {
                      const isSelected = sess.conversationId === (data?.conversationId || selectedConversationId);
                      const isRunning = sess.status === 'running';

                      return (
                        <div
                          key={sess.conversationId}
                          onClick={() => handleSelectSession(sess.conversationId)}
                          className={`tasks-session-item ${isSelected ? 'is-selected' : ''}`}
                        >
                          <div className="tasks-dropdown-left">
                            <span className={`tasks-status-dot ${isRunning ? 'is-running' : 'is-done'}`} />
                            <span className="tasks-mono-chip">
                              {sess.id}
                            </span>

                            {sess.command && (
                              <span className="tasks-badge is-mint mono-text">
                                {sess.command}
                              </span>
                            )}

                            <span className="tasks-session-title">
                              {sess.title}
                            </span>
                          </div>

                          <div className="tasks-dropdown-right">
                            <span className="tasks-session-time tnum">
                              {sess.timeAgo}
                            </span>
                            {isSelected && (
                              <Check size={14} strokeWidth={2.5} />
                            )}
                          </div>
                        </div>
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
                      handleToggleAutoFollow();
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
        )}

        {/* Bottom Panel: Focused Active Task Execution Card */}
        <div className="tasks-active-box">
          <div className="tasks-active-meta">
            <span className="tasks-badge is-mint is-caps mono-text">
              {task.command || '/todo'} WORKFLOW
            </span>

            <span
              onClick={(e) => handleCopy(task.id, e)}
              className="tasks-mono-chip is-clickable"
              title="Click để sao chép Task ID"
            >
              <span>ID: {task.id || 'task-active'}</span>
              {copiedText === task.id ? <Check size={10} /> : <Copy size={10} />}
            </span>

            <span className={`tasks-badge ${task.status === 'running' ? 'is-nav' : 'is-mint'}`}>
              <span className={`tasks-status-dot ${task.status === 'running' ? 'is-running' : 'is-done'}`} />
              {task.status === 'running' ? 'Đang điều phối' : 'Đã nghiệm thu'}
            </span>

            {data?.conversationId && (
              <span className="tasks-mono-chip">
                Phiên: {data.conversationId.slice(0, 8)}
              </span>
            )}

            {activeOrLatestStage?.combo && (() => {
              const activeTheme = getComboStyle(activeOrLatestStage.combo);
              const ActiveIcon = activeTheme.icon;
              return (
                <span className={`tasks-combo-badge ${activeTheme.variantClass}`}>
                  <ActiveIcon size={12} />
                  <span>Combo Cầm Trịch: <strong>{activeOrLatestStage.combo}</strong></span>
                </span>
              );
            })()}
          </div>

          <div className="tasks-active-prompt">
            {task.title || 'Quy trình phát triển tính năng / sửa lỗi tuần hoàn khép kín'}
          </div>
        </div>
      </div>

      {/* 3. THANH TIẾN TRÌNH CHU TRÌNH 5 GIAI ĐOẠN (/TODO PIPELINE STAGES) */}
      <div className="tasks-panel">
        <div className="tasks-panel-head">
          <div className="tasks-panel-title-wrap">
            <Layers size={17} />
            <span className="tasks-panel-title">
              Chu Trình {task.command === '/fix' ? 'Sửa Lỗi /fix (Code -> Test -> Review)' : task.command === '/ask' ? 'Cố Vấn Kiến Trúc /ask' : task.command === '/planning' ? 'Lập Kế Hoạch /planning' : '5 Giai Đoạn /todo'} (Click Node Để Mở Quy Trình Con)
            </span>
          </div>

          <div className="tasks-panel-meta">
            Đang xem chi tiết: <strong>{selectedStage?.name || '1. Plan (Lập Kế Hoạch)'}</strong>
          </div>
        </div>

        {/* Pipeline Stepper Track */}
        <div className="tasks-stepper-scroll hide-scrollbar">
          <div
            className="tasks-stepper-grid"
            style={{ gridTemplateColumns: `repeat(${pipelineStages.length || 5}, 1fr)` }}
          >
            {pipelineStages.map((stage, idx) => {
              const isSelected = selectedStage?.id === stage.id;
              const isAutoApproved = stage.status === 'auto_approved';
              const isCompleted = stage.status === 'completed' || isAutoApproved;
              const isRunning = stage.status === 'running';
              const isWaiting = stage.status === 'waiting_approval' || stage.status === 'revising_plan';
              const isBypassed = stage.status === 'bypassed';
              const isFirst = idx === 0;
              const isLast = idx === pipelineStages.length - 1;

              const prevStage = idx > 0 ? pipelineStages[idx - 1] : null;
              const isLeftLineActive = prevStage && (prevStage.status === 'completed' || prevStage.status === 'auto_approved');
              const isLeftLineBypassed = prevStage && prevStage.status === 'bypassed';
              const isRightLineActive = isCompleted;
              const isRightLineBypassed = isBypassed;

              const dotStateCls = isCompleted
                ? 'is-completed'
                : isRunning
                  ? 'is-running'
                  : isWaiting
                    ? 'is-waiting'
                    : isBypassed
                      ? 'is-bypassed'
                      : 'is-pending';

              const badgeVariantCls = isBypassed
                ? 'is-muted'
                : isCompleted
                  ? 'is-mint'
                  : isRunning
                    ? 'is-nav'
                    : isWaiting
                      ? 'is-peach'
                      : 'is-muted';

              const badgeLabel = isBypassed
                ? 'Bỏ qua'
                : isAutoApproved
                  ? 'Tự duyệt'
                  : isCompleted
                    ? 'Đã xong'
                    : isRunning
                      ? 'Đang chạy'
                      : isWaiting
                        ? 'Chờ duyệt'
                        : 'Chờ';

              return (
                <div
                  key={stage.id}
                  onClick={() => setSelectedStageId(stage.id)}
                  className="tasks-stage-col"
                >
                  {/* 1. TOP PIPELINE TRACK ROW */}
                  <div className="tasks-step-track">
                    {!isFirst && (
                      <div className={`tasks-step-line is-left ${isLeftLineBypassed ? 'is-bypassed' : (isLeftLineActive ? 'is-active' : '')}`} />
                    )}
                    {!isLast && (
                      <div className={`tasks-step-line is-right ${isRightLineBypassed ? 'is-bypassed' : (isRightLineActive ? 'is-active' : '')}`} />
                    )}

                    <div className={`tasks-step-dot ${dotStateCls} ${isSelected ? 'is-selected' : ''}`}>
                      {isAutoApproved ? (
                        <Zap size={15} />
                      ) : isCompleted ? (
                        <Check size={16} strokeWidth={2.75} />
                      ) : isRunning ? (
                        <Play size={13} fill="currentColor" style={{ marginLeft: '2px' }} />
                      ) : isWaiting ? (
                        <Clock size={15} strokeWidth={2.5} />
                      ) : isBypassed ? (
                        <Minus size={14} strokeWidth={2.5} />
                      ) : (
                        <span className="tnum" style={{ fontSize: '12px', fontWeight: 700 }}>
                          {stage.stageIndex}
                        </span>
                      )}

                      {isRunning && <div className="tasks-step-pulse" />}
                    </div>
                  </div>

                  {/* 2. STAGE CARD BELOW THE DOT */}
                  <div className={`tasks-stage-card ${isSelected ? 'is-selected' : ''} ${isBypassed ? 'is-bypassed' : ''}`}>
                    <div className="tasks-stage-card-top">
                      <div className="tasks-stage-name">
                        {stage.shortName || stage.name}
                      </div>

                      <span className={`tasks-badge is-caps ${badgeVariantCls}`}>
                        {badgeLabel}
                      </span>
                    </div>

                    <div className="tasks-stage-role">
                      {stage.role}
                    </div>

                    {stage.combo && (() => {
                      const cTheme = getComboStyle(stage.combo);
                      const CIcon = cTheme.icon;
                      return (
                        <div className={`tasks-combo-badge ${cTheme.variantClass}`}>
                          <CIcon size={10} style={{ flexShrink: 0 }} />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{stage.combo}</span>
                        </div>
                      );
                    })()}

                    {isSelected && <div className="tasks-stage-arrow" />}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 4. BẢNG CHI TIẾT ĐIỀU PHỐI CON CỦA GIAI ĐOẠN ĐANG CHỌN */}
      {selectedStage && (
        <div className="tasks-panel">
          {/* Header of Stage */}
          <div className="tasks-stage-detail-head">
            <div>
              <div className="tasks-stage-detail-title-row">
                <span className="tasks-badge is-sky is-caps tnum">
                  GIAI ĐOẠN {selectedStage.stageIndex} / {pipelineStages.length || 5}
                </span>
                <h3 className="tasks-stage-detail-title">
                  {selectedStage.name}
                </h3>
                <span className="tasks-mono-chip">
                  Model: {selectedStage.model}
                </span>

                {selectedStage.combo && (() => {
                  const sComboTheme = getComboStyle(selectedStage.combo);
                  const SComboIcon = sComboTheme.icon;
                  return (
                    <span className={`tasks-combo-badge ${sComboTheme.variantClass}`}>
                      <SComboIcon size={12} />
                      Combo Điều Phối: <strong>{selectedStage.combo}</strong>
                    </span>
                  );
                })()}
              </div>
              <p className="tasks-stage-detail-desc">
                {selectedStage.description}
              </p>
            </div>

            <div className={`tasks-badge ${stageRightBadgeVariant}`}>
              {selectedStage.status === 'auto_approved' ? <Zap size={14} /> : <Sparkles size={14} />}
              <span>{selectedStage.badge || 'ĐIỀU PHỐI CHUẨN'}</span>
            </div>
          </div>

          {/* 2 Columns: Sub-Pipeline Steps vs Real-time Details/Logs */}
          <div className="tasks-stage-grid">
            {/* Left: Sub-Pipeline Steps */}
            <div className="tasks-subbox">
              <div className="tasks-subbox-title">
                <Workflow size={14} />
                <span>Quy Trình Các Bước Điều Phối Con (Sub-Pipeline)</span>
              </div>

              <div className="tasks-substep-list">
                {selectedStage.subSteps?.map((st, sIdx) => {
                  const isDone = st.status === 'completed';
                  const isRun = st.status === 'running';

                  return (
                    <div
                      key={sIdx}
                      className={`tasks-substep-row ${isRun ? 'is-running' : (isDone ? 'is-done' : '')}`}
                    >
                      <div className={`tasks-substep-index tnum ${isDone ? 'is-done' : (isRun ? 'is-running' : '')}`}>
                        {isDone ? <Check size={12} /> : st.index}
                      </div>

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className={`tasks-substep-name ${isRun || isDone ? 'is-active' : ''}`}>
                          {st.name}
                        </div>
                        {st.note && (
                          <div className="tasks-substep-note">
                            💡 {st.note}
                          </div>
                        )}
                      </div>

                      <span className={`tasks-substep-status ${isRun || isDone ? 'is-active' : ''}`}>
                        {isDone ? 'Đã xong' : (isRun ? 'Đang thực hiện' : 'Chờ')}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right: Stage Details & Logs */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
              {/* Box 1: Đặc trưng & Quy tắc điều phối */}
              <div className="tasks-subbox">
                <div className="tasks-subbox-title">
                  <span>Đặc Trưng &amp; Ràng Buộc Kiến Trúc</span>
                </div>

                {selectedStage.id === 'approval' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div className={`tasks-risk-card ${selectedStage.risk?.level === 'low' ? 'is-low' : (selectedStage.risk?.level === 'high' ? 'is-high' : '')}`}>
                      <div className="tasks-risk-title">
                        {selectedStage.risk?.level === 'low' ? <Zap size={14} /> : <ShieldCheck size={14} />}
                        <span>{selectedStage.risk?.label || 'CỔNG DUYỆT THÍCH ỨNG (ADAPTIVE APPROVAL GATE)'}</span>
                      </div>
                      <div className="tasks-risk-reason">
                        {selectedStage.risk?.reason || selectedStage.details?.riskReason || 'Cơ chế tự thích ứng: Đánh giá mức độ rủi ro của tác vụ để quyết định tự động thông qua hoặc yêu cầu xác nhận thủ công an toàn.'}
                      </div>
                    </div>

                    <div className="tasks-constraint-block">
                      <div className="tasks-constraint-heading">
                        ⚡ Cơ chế sửa đổi phương án qua /planning:
                      </div>
                      <div>
                        Tại bước chờ duyệt, nếu người dùng muốn tinh chỉnh kế hoạch, Brakthroonam Router sẽ tự động điều phối gọi <strong>/planning</strong> để tái thiết kế phương án mà <strong>tuyệt đối không nhảy cóc vào code</strong>.
                      </div>
                    </div>
                  </div>
                )}

                {selectedStage.id === 'plan' && (
                  <div className="tasks-constraint-block">
                    <div className="tasks-constraint-heading">
                      🧠 Góc phản biện Devil&apos;s Advocate:
                    </div>
                    <div>
                      Phân tích 3 câu hỏi bắt buộc: Giả định sai, Kịch bản sập production, và Giải pháp tối giản KISS/YAGNI trước khi trình người dùng.
                    </div>
                  </div>
                )}

                {selectedStage.id === 'code' && (
                  <div className="tasks-constraint-block">
                    <div className="tasks-constraint-heading">
                      💻 Triển khai phân tầng Clean Architecture:
                    </div>
                    <div>
                      Chỉ sửa đổi các file trong phạm vi In-scope đã duyệt: {selectedStage.details?.editedFiles?.join(', ') || 'Các tệp tin theo kế hoạch'}.
                    </div>
                  </div>
                )}

                {selectedStage.id === 'test' && (
                  <div className="tasks-constraint-block">
                    <div className="tasks-constraint-heading">
                      🛡️ Circuit Breaker (Lặp tối đa 3 lần):
                    </div>
                    <div>
                      Tự động chạy kiểm thử build &amp; syntax. Nếu phát hiện bug lặp đến lần thứ 4, lập tức ngắt mạch và báo cáo RCA kèm ma trận giải pháp.
                    </div>
                  </div>
                )}

                {selectedStage.id === 'review' && (
                  <div className="tasks-constraint-block">
                    <div className="tasks-constraint-heading">
                      🔍 Thẩm định 3 chiều &amp; Bằng chứng thực tế:
                    </div>
                    <div>
                      Thẩm định Functional/UX qua ảnh chụp màn hình Chrome Headless, Architecture và Security trước khi đóng gói task.
                    </div>
                  </div>
                )}

                {selectedStage.details?.planMatrix && selectedStage.details.planMatrix.length > 0 && (
                  <div className="tasks-plan-matrix">
                    <div className="tasks-plan-matrix-heading">
                      📋 Bản Kế Hoạch Kiến Trúc Chi Tiết (Full Architecture Plan)
                    </div>
                    <div className="tasks-plan-matrix-grid">
                      {selectedStage.details.planMatrix.map((item, pIdx) => (
                        <div key={pIdx} className="tasks-plan-matrix-card">
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                            <span className="tasks-plan-matrix-title">
                              {item.title}
                            </span>
                            <span className="tasks-badge is-muted is-caps mono-text">
                              {item.badge}
                            </span>
                          </div>
                          <div className="tasks-plan-matrix-body">
                            {item.content}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Box 2: Logs / Nhật ký của giai đoạn */}
              <div className="tasks-logs-box">
                <div className="tasks-subbox-title" style={{ marginBottom: '8px' }}>
                  <Terminal size={13} />
                  <span>Nhật Ký Điều Phối (Stage Logs)</span>
                </div>

                <div className="tasks-logs-stream">
                  {selectedStage.logs && selectedStage.logs.length > 0 ? (
                    selectedStage.logs.map((l, lIdx) => (
                      <div key={lIdx} className="tasks-log-line">
                        <span className="tasks-log-caret">&gt;</span>
                        <span className="tasks-log-text">{l}</span>
                      </div>
                    ))
                  ) : (
                    <div className="tasks-log-empty">
                      [Chưa phát sinh nhật ký mới cho giai đoạn này]
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5. SƠ ĐỒ CÂY TẬP TRUNG (VISUAL FLOW TREE CONTAINER) */}
      <div className="tasks-panel">
        {/* TẦNG 1: NODE GỐC - COMBO CHA ĐIỀU PHỐI */}
        <div className="tasks-parent-combo">
          <div className="tasks-parent-left">
            <div className="tasks-parent-icon">
              <ParentIcon size={20} />
            </div>

            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span className={`tasks-combo-badge ${comboTheme.variantClass} is-caps`}>
                  COMBO CHA CHỈ HUY
                </span>
                <span className="tasks-mono-chip">
                  {parentCombo.id || 'combo-todo'}
                </span>
                <span className={`tasks-badge ${parentCombo.status === 'running' ? 'is-nav' : 'is-mint'}`}>
                  <span className={`tasks-status-dot ${parentCombo.status === 'running' ? 'is-running' : 'is-done'}`} />
                  {parentCombo.status === 'running' ? 'Đang điều phối' : 'Hoàn thành'}
                </span>
              </div>

              <div className="tasks-parent-name">
                {parentCombo.name || 'Todo Full-Lifecycle Pipeline'}
              </div>
            </div>
          </div>

          <div className="tasks-parent-meta">
            <div className="tasks-parent-meta-col">
              <div className="tasks-parent-meta-label">Model Chỉ Định</div>
              <div className="tasks-parent-meta-val mono-text">
                {parentCombo.model || 'gemini-3.8-flash-high'}
              </div>
            </div>

            <div className="tasks-parent-meta-col">
              <div className="tasks-parent-meta-label">Cấu Trúc Thực Thi</div>
              <div className="tasks-parent-meta-val tnum">
                {subagents.length > 1 ? `${subagents.length} Subagents` : '1 Agent (Đơn nhiệm)'}
              </div>
            </div>
          </div>
        </div>

        {/* ĐƯỜNG DÂY NỐI CÂY TRỰC QUAN */}
        <div className="tasks-tree-connector">
          <div className="tasks-tree-stem" />
          {subagents.length > 1 && <div className="tasks-tree-branch" />}

          <div className="tasks-tree-badge">
            {subagents.length > 1 ? (
              <>
                <GitBranch size={11} />
                <span>Phân rã luồng {subagents.length} Subagents song song</span>
              </>
            ) : (
              <>
                <Activity size={11} />
                <span>Thực thi trực tiếp qua Agent chính (Chưa rẽ nhánh Subagents)</span>
              </>
            )}
          </div>
        </div>

        {/* TẦNG 2: LƯỚI THẺ SUBAGENTS NGANG */}
        <div className={`tasks-subagents-grid ${subagentsGridClass}`}>
          {subagents.map((sub, idx) => {
            const isSelected = selectedSubagentId === sub.id;
            const isRunning = sub.status === 'running';
            const isCompleted = sub.status === 'completed';
            const act = sub.currentAction || {};

            return (
              <div
                key={sub.id || idx}
                onClick={() => setSelectedSubagentId(sub.id)}
                className={`tasks-subagent-card ${isSelected ? 'is-selected' : ''} ${isRunning ? 'is-running' : ''}`}
              >
                <div className={`tasks-subagent-pin ${isRunning ? 'is-running' : (isCompleted ? 'is-completed' : '')}`} />

                <div className="tasks-subagent-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                    <div className={`tasks-subagent-icon ${isRunning ? 'is-running' : ''}`}>
                      {getActionIcon(act.type)}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="tasks-subagent-name">
                        {sub.name}
                      </div>
                      <div className="tasks-subagent-sub">
                        {sub.role} • <span className="mono-text">{sub.model || 'flash'}</span>
                      </div>
                    </div>
                  </div>

                  <span className={`tasks-badge is-caps ${isRunning ? 'is-nav' : (isCompleted ? 'is-mint' : 'is-muted')}`}>
                    {isRunning && <span className="tasks-status-dot is-running" />}
                    {isRunning ? 'Đang chạy' : (isCompleted ? 'Đã xong' : 'Chờ lượt')}
                  </span>
                </div>

                {/* Real-time Action Box */}
                <div className={`tasks-action-box ${isRunning ? 'is-running' : ''}`}>
                  <div className="tasks-action-head">
                    <span className={`tasks-action-kicker ${isRunning ? 'is-running' : ''}`}>
                      {act.badge || 'HÀNH ĐỘNG'}
                    </span>

                    {act.target && (
                      <button
                        type="button"
                        onClick={(e) => handleCopy(act.target, e)}
                        className="tasks-copy-mini-btn"
                        title="Chép Target"
                      >
                        {copiedText === act.target ? <Check size={11} /> : <Copy size={11} />}
                        <span>{copiedText === act.target ? 'Đã chép' : 'Chép'}</span>
                      </button>
                    )}
                  </div>

                  <div className="tasks-action-target">
                    {act.target || act.title || 'Sẵn sàng nhận tác vụ'}
                  </div>

                  <div className="tasks-action-summary">
                    {act.title || act.detail || 'Chờ tín hiệu từ Combo cha...'}
                  </div>
                </div>

                {/* Progress Bar & Current Step */}
                <div>
                  <div className="tasks-progress-head">
                    <span className="tnum">
                      {sub.steps && sub.steps.length > 0 ? `Bước ${sub.steps.filter((s) => s.status === 'completed').length}/${sub.steps.length}` : 'Tiến trình'}
                    </span>
                    <span className="tasks-progress-pct tnum">
                      {sub.progress || 0}%
                    </span>
                  </div>

                  <div className="tasks-progress-track">
                    <div
                      className={`tasks-progress-fill ${isRunning ? 'is-running' : (isCompleted ? 'is-completed' : '')}`}
                      style={{ width: `${sub.progress || 0}%` }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 6. TẦNG 4: LIVE INSPECTOR - CHI TIẾT CỦA SUBAGENT ĐƯỢC CHỌN */}
      {selectedSubagent && (
        <div className="tasks-panel is-flush">
          <div className="tasks-inspector-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <div className="tasks-inspector-icon">
                <Eye size={15} />
              </div>
              <span style={{ fontSize: 'var(--text-sm)', fontWeight: 700, color: 'var(--ink-primary)' }}>
                Chi Tiết Hoạt Động: {selectedSubagent.name}
              </span>
              <span className="tasks-mono-chip">
                Model: {selectedSubagent.model}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setShowDetailPanel(!showDetailPanel)}
              className="tasks-inspector-toggle"
            >
              {showDetailPanel ? (
                <>Thu gọn <ChevronUp size={16} /></>
              ) : (
                <>Xem chi tiết <ChevronDown size={16} /></>
              )}
            </button>
          </div>

          {showDetailPanel && (
            <div className="tasks-inspector-grid">
              {/* Cột Trái: Execution Pipeline Steps */}
              <div className="tasks-subbox">
                <div className="tasks-subbox-title">
                  <Layers size={13} />
                  <span>Các Bước Đã Đi Qua (Pipeline Steps)</span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {selectedSubagent.steps && selectedSubagent.steps.length > 0 ? (
                    selectedSubagent.steps.map((st, sIdx) => {
                      const isDone = st.status === 'completed';
                      const isRunning = st.status === 'running';

                      return (
                        <div
                          key={sIdx}
                          className={`tasks-step-mini-row ${isRunning ? 'is-running' : ''}`}
                        >
                          <div className={`tasks-substep-index tnum ${isDone ? 'is-done' : (isRunning ? 'is-running' : '')}`} style={{ width: '18px', height: '18px', marginTop: 0 }}>
                            {isDone ? <Check size={11} /> : (isRunning ? <Activity size={11} className="tasks-spin" /> : sIdx + 1)}
                          </div>

                          <div className={`tasks-step-mini-name ${isDone || isRunning ? 'is-active' : ''}`}>
                            {st.name}
                          </div>

                          <span className={`tasks-substep-status ${isDone || isRunning ? 'is-active' : ''}`}>
                            {isDone ? 'Đã xong' : (isRunning ? 'Đang chạy' : 'Chờ')}
                          </span>
                        </div>
                      );
                    })
                  ) : (
                    <div className="tasks-log-empty" style={{ padding: '8px', fontSize: 'var(--text-xs)' }}>
                      Chưa có bước thực thi chi tiết
                    </div>
                  )}
                </div>
              </div>

              {/* Cột Phải: Live Terminal Logs */}
              <div className="tasks-logs-box">
                <div className="tasks-subbox-title" style={{ marginBottom: '8px' }}>
                  <Terminal size={13} />
                  <span>Cửa Sổ Dòng Lệnh &amp; Nhật Ký (Live Output)</span>
                </div>

                <div className="tasks-logs-stream is-scrollable">
                  {selectedSubagent.logs && selectedSubagent.logs.length > 0 ? (
                    selectedSubagent.logs.map((line, lIdx) => (
                      <div key={lIdx} className="tasks-log-line">
                        <span className="tasks-log-caret">&gt;</span>
                        <span className="tasks-log-text" style={{ wordBreak: 'break-all' }}>{line}</span>
                      </div>
                    ))
                  ) : (
                    <div className="tasks-log-empty">
                      [Chưa phát sinh nhật ký mới]
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

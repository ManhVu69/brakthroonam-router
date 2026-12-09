import React from 'react';
import {
  Activity,
  Check,
  Copy,
  FileCode,
  FolderGit2,
  Layers,
  ShieldCheck,
  Terminal,
  X,
  Zap
} from 'lucide-react';
import {
  formatTimeShort,
  getComboStyle,
  getStageStatusMeta,
  getToolIcon
} from './taskUtils';

export default function TaskWorkbench({
  activeTab = 'activity',
  onChangeTab,
  pipelineStages = [],
  selectedStage,
  stageFilterId,
  onClearStageFilter,
  timeline = [],
  selectedTimelineId,
  onSelectTimelineItem,
  subagents = [],
  selectedSubagentId,
  onSelectSubagent,
  metrics,
  copiedText,
  onCopy
}) {
  const editedFiles = Array.isArray(metrics?.editedFiles) ? metrics.editedFiles : [];
  const editedFilesCount = typeof metrics?.editedFilesCount === 'number'
    ? metrics.editedFilesCount
    : editedFiles.length;

  const filterStage = stageFilterId
    ? pipelineStages.find((s) => s.id === stageFilterId) || null
    : null;

  const filteredTimeline = stageFilterId
    ? timeline.filter((item) => item.stageId === stageFilterId)
    : timeline;

  const displayTimeline = [...filteredTimeline].reverse();
  const selectedTimelineItem = displayTimeline.find((item) => item.id === selectedTimelineId)
    || displayTimeline[0]
    || null;

  const selectedSubagent = subagents.find((s) => s.id === selectedSubagentId)
    || subagents[0]
    || null;

  const stageLabelMap = new Map(pipelineStages.map((s) => [s.id, s.shortName || s.name]));

  const renderStageTab = () => {
    if (!selectedStage) {
      return (
        <div className="tasks-empty-banner">
          Chưa có dữ liệu giai đoạn cho phiên hiện tại.
        </div>
      );
    }

    const stMeta = getStageStatusMeta(selectedStage.status);
    const comboTheme = getComboStyle(selectedStage.combo);
    const stageLogs = Array.isArray(selectedStage.logs) ? [...selectedStage.logs].reverse() : [];
    const stageFiles = Array.isArray(selectedStage.files) ? selectedStage.files : [];
    const stageCommands = Array.isArray(selectedStage.commands) ? selectedStage.commands : [];

    return (
      <div className="tasks-stage-panel">
        <div className="tasks-stage-detail-head">
          <div className="tasks-stage-detail-title-row">
            <span className="tasks-badge is-sky is-caps tnum">
              Bước {selectedStage.stageIndex}/{pipelineStages.length || 1}
            </span>
            <h2 className="tasks-stage-detail-title">{selectedStage.name}</h2>
            {selectedStage.model &&
              selectedStage.model.trim().toLowerCase() !== String(selectedStage.combo || '').trim().toLowerCase() && (
                <span className="tasks-mono-chip">{selectedStage.model}</span>
              )}
            {selectedStage.combo && (
              <span className={`tasks-combo-badge ${comboTheme.variantClass}`}>
                {selectedStage.combo}
              </span>
            )}
          </div>

          <span className={`tasks-badge ${stMeta.badgeClass}`}>
            <span className={`tasks-status-dot ${stMeta.dotClass}`} />
            {stMeta.label}
          </span>
        </div>

        {selectedStage.id === 'approval' && selectedStage.risk && (
          <div
            className={`tasks-risk-card ${selectedStage.risk.level === 'low' ? 'is-low' : (selectedStage.risk.level === 'high' ? 'is-high' : '')}`}
          >
            <div className="tasks-risk-title">
              {selectedStage.risk.level === 'low' ? <Zap size={13} /> : <ShieldCheck size={13} />}
              <span>{selectedStage.risk.label}</span>
            </div>
            <div className="tasks-risk-reason">{selectedStage.risk.reason}</div>
          </div>
        )}

        <div className="tasks-workbench-split">
          {/* Left: Real Stage Tool Calls / Logs */}
          <div className="tasks-subbox">
            <div className="tasks-subbox-title">
              <Activity size={13} />
              <span>Hoạt động thực tế ({stageLogs.length})</span>
            </div>

            {stageLogs.length === 0 ? (
              <div className="tasks-empty-note">
                Chưa có hoạt động tool nào ở giai đoạn này.
              </div>
            ) : (
              <div className="tasks-stage-log-list">
                {stageLogs.map((entry, idx) => {
                  if (typeof entry === 'string') {
                    return (
                      <div key={idx} className="tasks-stage-log-row">
                        <span className="tasks-log-caret">&gt;</span>
                        <span className="tasks-stage-log-text">{entry}</span>
                      </div>
                    );
                  }
                  const timeText = entry.timeLabel || formatTimeShort(entry.timestamp);
                  return (
                    <div
                      key={entry.id || idx}
                      className={`tasks-stage-log-row ${entry.status === 'running' ? 'is-running' : ''}`}
                    >
                      <span className="tasks-row-icon">{getToolIcon(entry.type, 13)}</span>
                      <span className="tasks-badge is-muted is-caps mono-text">{entry.badge || entry.type}</span>
                      <span className="tasks-stage-log-text">{entry.title}</span>
                      {timeText && <span className="tasks-row-time tnum">{timeText}</span>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: Real Files & Commands in Stage */}
          <div className="tasks-subbox">
            <div className="tasks-subbox-title">
              <FileCode size={13} />
              <span>Tệp &amp; Lệnh trong bước</span>
            </div>

            {stageFiles.length === 0 && stageCommands.length === 0 ? (
              <div className="tasks-empty-note">
                Không có tệp hoặc lệnh shell nào được ghi nhận ở bước này.
              </div>
            ) : (
              <div className="tasks-stage-artifacts">
                {stageFiles.length > 0 && (
                  <div className="tasks-artifact-group">
                    <div className="tasks-artifact-label">Tệp đã đọc / sửa ({stageFiles.length})</div>
                    <div className="tasks-chip-wrap">
                      {stageFiles.map((f) => (
                        <span key={f} className="tasks-mono-chip">{f}</span>
                      ))}
                    </div>
                  </div>
                )}

                {stageCommands.length > 0 && (
                  <div className="tasks-artifact-group">
                    <div className="tasks-artifact-label">Lệnh shell ({stageCommands.length})</div>
                    <div className="tasks-cmd-list">
                      {stageCommands.map((cmd, idx) => (
                        <div key={idx} className="tasks-cmd-line mono-text">
                          <Terminal size={12} className="tasks-shrink-0" />
                          <span>{cmd}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderActivityTab = () => {
    if (displayTimeline.length === 0) {
      return (
        <div className="tasks-empty-banner">
          Chưa ghi nhận hoạt động tool nào trong phiên này.
        </div>
      );
    }

    const itemTime = selectedTimelineItem
      ? (selectedTimelineItem.timeLabel || formatTimeShort(selectedTimelineItem.timestamp))
      : '';
    const itemTarget = selectedTimelineItem?.target || selectedTimelineItem?.title || '';

    return (
      <div className="tasks-workbench-split">
        {/* Left: Compact Chronological (Newest-First) Tool List */}
        <div className="tasks-list-pane">
          {displayTimeline.map((item) => {
            const isSelected = selectedTimelineItem?.id === item.id;
            const isRunning = item.status === 'running';
            const timeText = item.timeLabel || formatTimeShort(item.timestamp);
            const stageName = stageLabelMap.get(item.stageId) || item.stageId;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTimelineItem(item.id)}
                className={`tasks-activity-row ${isSelected ? 'is-selected' : ''} ${isRunning ? 'is-running' : ''}`}
              >
                <span className={`tasks-row-icon ${isRunning ? 'is-running' : ''}`}>
                  {getToolIcon(item.type, 13)}
                </span>
                <span className="tasks-badge is-muted is-caps mono-text">{item.badge}</span>
                <span className="tasks-row-title">{item.title}</span>
                {stageName && (
                  <span className="tasks-row-stage">{stageName}</span>
                )}
                {timeText && (
                  <span className="tasks-row-time tnum">{timeText}</span>
                )}
                <span className={`tasks-status-dot ${isRunning ? 'is-running' : 'is-done'}`} />
              </button>
            );
          })}
        </div>

        {/* Right: Selected Tool Inspector */}
        <div className="tasks-inspector-pane">
          {selectedTimelineItem ? (
            <div className="tasks-inspector-body">
              <div className="tasks-inspector-top">
                <div className="tasks-inspector-badges">
                  <span className={`tasks-badge ${selectedTimelineItem.status === 'running' ? 'is-nav' : 'is-mint'} is-caps`}>
                    {selectedTimelineItem.badge}
                  </span>
                  {selectedTimelineItem.stageId && (
                    <span className="tasks-badge is-muted">
                      {stageLabelMap.get(selectedTimelineItem.stageId) || selectedTimelineItem.stageId}
                    </span>
                  )}
                  {itemTime && (
                    <span className="tasks-mono-chip tnum">{itemTime}</span>
                  )}
                </div>

                {itemTarget && (
                  <button
                    type="button"
                    onClick={(e) => onCopy(itemTarget, e)}
                    className="tasks-copy-mini-btn"
                    title="Chép target"
                  >
                    {copiedText === itemTarget ? <Check size={11} /> : <Copy size={11} />}
                    <span>{copiedText === itemTarget ? 'Đã chép' : 'Chép'}</span>
                  </button>
                )}
              </div>

              <div className="tasks-inspector-title">{selectedTimelineItem.title}</div>

              {itemTarget && (
                <pre className="tasks-inspector-target mono-text">{itemTarget}</pre>
              )}

              {selectedTimelineItem.detail && selectedTimelineItem.detail !== itemTarget && (
                <div className="tasks-inspector-detail">{selectedTimelineItem.detail}</div>
              )}

              {editedFiles.length > 0 && (
                <div className="tasks-edited-strip">
                  <div className="tasks-artifact-label">
                    <FolderGit2 size={12} />
                    <span>Tệp đã chỉnh sửa ({editedFiles.length})</span>
                  </div>
                  <div className="tasks-chip-wrap">
                    {editedFiles.map((file) => (
                      <span key={file} className="tasks-mono-chip">{file}</span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="tasks-empty-note">Chọn một dòng hoạt động để xem chi tiết.</div>
          )}
        </div>
      </div>
    );
  };

  const renderSubagentsTab = () => {
    if (subagents.length === 0) {
      return (
        <div className="tasks-empty-banner">
          Phiên này thực thi trực tiếp qua Agent chính (chưa phân nhánh Subagent).
        </div>
      );
    }

    const subPrompt = selectedSubagent?.prompt || selectedSubagent?.currentAction?.target || '';

    return (
      <div className="tasks-workbench-split">
        {/* Left: Subagent Cards */}
        <div className="tasks-list-pane">
          {subagents.map((sub) => {
            const isSelected = selectedSubagent?.id === sub.id;
            const isRunning = sub.status === 'running';

            return (
              <button
                key={sub.id}
                type="button"
                onClick={() => onSelectSubagent(sub.id)}
                className={`tasks-subagent-row ${isSelected ? 'is-selected' : ''} ${isRunning ? 'is-running' : ''}`}
              >
                <div className="tasks-subagent-row-head">
                  <div className="tasks-subagent-title-wrap">
                    <span className={`tasks-row-icon ${isRunning ? 'is-running' : ''}`}>
                      {getToolIcon(sub.role, 13)}
                    </span>
                    <div className="tasks-subagent-meta-text">
                      <div className="tasks-subagent-name">{sub.name}</div>
                      <div className="tasks-subagent-sub">
                        {sub.role} • <span className="mono-text">{sub.model || 'inherit'}</span>
                      </div>
                    </div>
                  </div>

                  <div className="tasks-subagent-row-right">
                    {sub.timeLabel && (
                      <span className="tasks-row-time tnum">{sub.timeLabel}</span>
                    )}
                    <span className={`tasks-badge is-caps ${isRunning ? 'is-nav' : 'is-mint'}`}>
                      <span className={`tasks-status-dot ${isRunning ? 'is-running' : 'is-done'}`} />
                      {isRunning ? 'Đang chạy' : 'Xong'}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Right: Subagent Inspector */}
        <div className="tasks-inspector-pane">
          {selectedSubagent && (
            <div className="tasks-inspector-body">
              <div className="tasks-inspector-top">
                <div className="tasks-inspector-badges">
                  <span className="tasks-inspector-title-inline">{selectedSubagent.name}</span>
                  <span className="tasks-mono-chip">{selectedSubagent.model || 'inherit'}</span>
                  <span className={`tasks-badge is-caps ${selectedSubagent.status === 'running' ? 'is-nav' : 'is-mint'}`}>
                    {selectedSubagent.status === 'running' ? 'Đang chạy' : 'Hoàn tất'}
                  </span>
                </div>

                {subPrompt && (
                  <button
                    type="button"
                    onClick={(e) => onCopy(subPrompt, e)}
                    className="tasks-copy-mini-btn"
                    title="Chép prompt"
                  >
                    {copiedText === subPrompt ? <Check size={11} /> : <Copy size={11} />}
                    <span>{copiedText === subPrompt ? 'Đã chép' : 'Chép prompt'}</span>
                  </button>
                )}
              </div>

              {subPrompt && (
                <div className="tasks-subagent-prompt-box">
                  <div className="tasks-artifact-label">Nhiệm vụ giao phó (Prompt)</div>
                  <div className="tasks-subagent-prompt-text">{subPrompt}</div>
                </div>
              )}

              {Array.isArray(selectedSubagent.steps) && selectedSubagent.steps.length > 0 && (
                <div className="tasks-artifact-group">
                  <div className="tasks-artifact-label">Tiến trình thực thi</div>
                  <div className="tasks-substep-mini-list">
                    {selectedSubagent.steps.map((st, idx) => (
                      <div key={idx} className="tasks-step-mini-row">
                        <span className={`tasks-status-dot ${st.status === 'running' ? 'is-running' : 'is-done'}`} />
                        <span className="tasks-step-mini-name">{st.name}</span>
                        <span className="tasks-step-mini-state">
                          {st.status === 'running' ? 'Đang chạy' : 'Xong'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <section className="tasks-panel tasks-workbench">
      <div className="tasks-tabs-bar">
        <div className="tasks-tabs-group" role="tablist" aria-label="Chi tiết thực thi">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'activity'}
            onClick={() => onChangeTab('activity')}
            className={`tasks-tab-btn ${activeTab === 'activity' ? 'is-active' : ''}`}
          >
            <Activity size={13} />
            <span>Hoạt động</span>
            <span className="tasks-tab-count tnum">{timeline.length}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'stage'}
            onClick={() => onChangeTab('stage')}
            className={`tasks-tab-btn ${activeTab === 'stage' ? 'is-active' : ''}`}
          >
            <Layers size={13} />
            <span>Chi tiết bước{selectedStage?.shortName ? `: ${selectedStage.shortName}` : ''}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'subagents'}
            onClick={() => onChangeTab('subagents')}
            className={`tasks-tab-btn ${activeTab === 'subagents' ? 'is-active' : ''}`}
          >
            <Terminal size={13} />
            <span>Subagents</span>
            <span className="tasks-tab-count tnum">{subagents.length}</span>
          </button>
        </div>

        <div className="tasks-tabs-right">
          {activeTab === 'activity' && filterStage && (
            <button
              type="button"
              onClick={onClearStageFilter}
              className="tasks-filter-chip"
              title="Bỏ lọc theo bước"
            >
              <span>Đang lọc: {filterStage.shortName}</span>
              <X size={12} />
            </button>
          )}

          {editedFilesCount > 0 && (
            <span className="tasks-badge is-muted tnum">
              {editedFilesCount} file sửa
            </span>
          )}
        </div>
      </div>

      {activeTab === 'activity' && renderActivityTab()}
      {activeTab === 'stage' && renderStageTab()}
      {activeTab === 'subagents' && renderSubagentsTab()}
    </section>
  );
}

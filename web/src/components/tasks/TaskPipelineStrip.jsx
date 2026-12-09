import React, { useState } from 'react';
import {
  ArrowRight,
  Check,
  Clock,
  Copy,
  Minus,
  Play,
  Zap
} from 'lucide-react';
import {
  formatDuration,
  getComboStyle,
  getStageStatusMeta,
  getTaskStatusMeta
} from './taskUtils';

function StageStatusGlyph({ stage }) {
  const s = stage.status;
  if (s === 'auto_approved') return <Zap size={11} strokeWidth={2.5} />;
  if (s === 'completed') return <Check size={11} strokeWidth={2.75} />;
  if (s === 'running') return <Play size={10} fill="currentColor" />;
  if (s === 'waiting_approval' || s === 'revising_plan') return <Clock size={11} strokeWidth={2.5} />;
  if (s === 'bypassed') return <Minus size={11} strokeWidth={2.5} />;
  return <span className="tnum">{stage.stageIndex}</span>;
}

export default function TaskPipelineStrip({
  task,
  workflowMeta,
  parentCombo,
  pipelineStages = [],
  selectedStageId,
  onSelectStage,
  metrics,
  copiedText,
  onCopy
}) {
  const [expandedTaskKey, setExpandedTaskKey] = useState(null);

  const taskKey = task?.id || 'active';
  const promptText = task?.title || 'Chưa có mô tả tác vụ.';
  const isLongPrompt = promptText.length > 160;
  const isExpanded = expandedTaskKey === taskKey;

  const statusMeta = getTaskStatusMeta(task?.status);
  const comboTheme = getComboStyle(parentCombo?.id);
  const ComboIcon = comboTheme.icon;

  const totalToolCalls = typeof metrics?.totalToolCalls === 'number' ? metrics.totalToolCalls : 0;
  const editedFilesCount = typeof metrics?.editedFilesCount === 'number' ? metrics.editedFilesCount : 0;
  const durationLabel = formatDuration(metrics?.durationMs);

  const workflowModeText = workflowMeta?.mode === 'readonly'
    ? `${workflowMeta.command} • Read-Only`
    : `${workflowMeta?.command || '/todo'} • ${pipelineStages.length} bước`;

  return (
    <div className="tasks-summary-and-stepper">
      {/* Compact Active Task Summary */}
      <div className="tasks-active-box">
        <div className="tasks-active-meta">
          <span className="tasks-badge is-mint is-caps mono-text">
            {workflowModeText}
          </span>

          <span className={`tasks-badge ${statusMeta.badgeClass}`}>
            <span className={`tasks-status-dot ${statusMeta.dotClass}`} />
            {statusMeta.label}
          </span>

          {parentCombo?.id && (
            <span className={`tasks-combo-badge ${comboTheme.variantClass}`}>
              <ComboIcon size={11} />
              <span>{parentCombo.id}</span>
              {parentCombo.model &&
                parentCombo.model.trim().toLowerCase() !== String(parentCombo.id || '').trim().toLowerCase() && (
                  <span className="tasks-combo-model">• {parentCombo.model}</span>
                )}
            </span>
          )}

          <button
            type="button"
            onClick={(e) => onCopy(taskKey, e)}
            className="tasks-mono-chip is-clickable"
            title="Sao chép Task ID"
          >
            <span>{taskKey}</span>
            {copiedText === taskKey ? <Check size={10} /> : <Copy size={10} />}
          </button>

          {(totalToolCalls > 0 || editedFilesCount > 0 || durationLabel) && (
            <div className="tasks-inline-metrics tnum">
              {totalToolCalls > 0 && <span>{totalToolCalls} tools</span>}
              {editedFilesCount > 0 && <span>{editedFilesCount} file sửa</span>}
              {durationLabel && <span>{durationLabel}</span>}
            </div>
          )}
        </div>

        <div className="tasks-prompt-row">
          <p className={`tasks-prompt-text ${!isExpanded ? 'is-clamped' : ''}`}>
            {promptText}
          </p>
          {isLongPrompt && (
            <button
              type="button"
              onClick={() => setExpandedTaskKey(isExpanded ? null : taskKey)}
              className="tasks-text-toggle"
            >
              {isExpanded ? 'Thu gọn' : 'Xem thêm'}
            </button>
          )}
        </div>
      </div>

      {/* Responsive Pipeline Stepper */}
      <div className="tasks-stepper-block">
        <div className="tasks-stepper-head">
          <span className="tasks-stepper-label">
            {workflowMeta?.label || 'Tiến trình thực thi'}
          </span>
          <a
            href="#workflow"
            onClick={(e) => {
              e.preventDefault();
              window.location.hash = '#workflow';
            }}
            className="tasks-workflow-link"
          >
            <span>Quy chuẩn #workflow</span>
            <ArrowRight size={12} />
          </a>
        </div>

        <div
          className="tasks-stepper-grid"
          style={{ '--stage-count': pipelineStages.length || 1 }}
        >
          {pipelineStages.map((stage) => {
            const isSelected = selectedStageId === stage.id;
            const stMeta = getStageStatusMeta(stage.status);
            const toolCount = typeof stage.toolCount === 'number' ? stage.toolCount : 0;

            return (
              <button
                key={stage.id}
                type="button"
                onClick={() => onSelectStage(stage.id)}
                className={`tasks-stage-card ${isSelected ? 'is-selected' : ''} ${stage.status === 'running' ? 'is-running' : ''} ${stage.status === 'bypassed' ? 'is-bypassed' : ''}`}
                title={`${stage.name} (${stMeta.label})`}
              >
                <div className="tasks-stage-row-top">
                  <span className={`tasks-stage-dot ${stMeta.dotClass}`}>
                    <StageStatusGlyph stage={stage} />
                  </span>
                  <span className="tasks-stage-name">
                    {stage.shortName || stage.name}
                  </span>
                </div>

                <div className="tasks-stage-row-bottom">
                  <span className="tasks-stage-combo mono-text">
                    {stage.combo || 'agent'}
                  </span>
                  {toolCount > 0 ? (
                    <span className={`tasks-stage-count tnum ${stage.status === 'running' ? 'is-running' : ''}`}>
                      {toolCount}
                    </span>
                  ) : (
                    <span className={`tasks-stage-state ${stage.status === 'running' ? 'is-running' : ''}`}>
                      {stMeta.label}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

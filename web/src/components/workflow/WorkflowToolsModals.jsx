import React, { useState } from 'react';
import {
  AlertTriangle, Check, CheckCircle2, Copy, FolderGit2, Globe,
  History, Play, RotateCcw, Save, ShieldCheck, Trash2, Upload, X
} from 'lucide-react';

function renderPreflightSummary(preflight) {
  if (!preflight) return null;
  const cls =
    preflight.status === 'blocked'
      ? 'is-blocked'
      : preflight.status === 'warning'
        ? 'is-warning'
        : 'is-ready';
  const label =
    preflight.status === 'blocked'
      ? `Cần sửa ${preflight.errorCount} lỗi combo`
      : preflight.status === 'warning'
        ? `${preflight.warningCount} cảnh báo tài nguyên`
        : `Sẵn sàng (${preflight.readyCount}/${(preflight.steps || []).length} bước khỏe)`;

  return (
    <div className={`wf-preflight-summary ${cls}`}>
      {preflight.status === 'ready' ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
      <span>Preflight: <strong>{label}</strong></span>
    </div>
  );
}

export function FlowSimulatorModal({
  isOpen,
  onClose,
  simInput,
  setSimInput,
  simLoading,
  simResult,
  draftPreflight,
  checkingDraft,
  onRunSimulate,
  onCheckCurrentDraft,
  workflows,
  draft
}) {
  if (!isOpen) return null;

  const preflightStepsByNum = new Map(
    ((simResult?.preflight || draftPreflight)?.steps || []).map((p) => [p.stepNumber, p])
  );
  const activePreflight = simResult?.preflight || draftPreflight;

  return (
    <div
      className="combos-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="combos-modal-card" role="dialog" aria-modal="true" style={{ maxWidth: '780px' }}>
        <div className="combos-modal-head">
          <div>
            <h3 className="combos-modal-title">Thử Phân Giải &amp; Preflight /flow</h3>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)', marginTop: '2px' }}>
              Kiểm tra cú pháp <code className="combos-inline-code">/flow</code> và rà soát sức khỏe Combo / Skill từng bước trước khi chạy.
            </div>
          </div>
          <button
            type="button"
            className="combos-btn-pill secondary is-sm"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={14} />
          </button>
        </div>

        <div className="combos-modal-body">
          <form className="wf-sim-bar" onSubmit={(e) => onRunSimulate(e)}>
            <input
              type="text"
              className="wf-text-input"
              value={simInput}
              onChange={(e) => setSimInput(e.target.value)}
              placeholder="/flow plan code test Thêm chức năng dark mode"
              aria-label="Nhập lệnh /flow cần kiểm tra"
            />
            <button type="submit" className="combos-btn-pill primary" disabled={simLoading}>
              <Play size={13} />
              <span>{simLoading ? 'Đang chạy...' : 'Chạy thử'}</span>
            </button>
            {draft && (
              <button
                type="button"
                className="combos-btn-pill secondary"
                onClick={onCheckCurrentDraft}
                disabled={checkingDraft}
                title="Kiểm tra sức khỏe Combo & Skill của Flow đang soạn thảo"
              >
                <ShieldCheck size={13} />
                <span>{checkingDraft ? 'Đang rà...' : 'Kiểm tra bản nháp'}</span>
              </button>
            )}
          </form>

          <div className="wf-sim-samples">
            <span style={{ fontSize: '11px', color: 'var(--ink-muted)', fontWeight: 600 }}>Mẫu nhanh:</span>
            {[
              `/flow ${draft?.slug || 'todo'} Xây dựng tính năng mới`,
              '/flow plan code test Tối ưu hiệu năng API',
              '/flow list',
              ...workflows.filter((w) => w.isActive && !w.isBuiltin).slice(0, 2).map((w) => `/flow ${w.slug} Kiểm thử luồng tùy chỉnh`)
            ].map((sample) => (
              <button
                key={sample}
                type="button"
                className="wf-sim-sample-btn"
                onClick={() => onRunSimulate(null, sample)}
              >
                {sample}
              </button>
            ))}
          </div>

          {!simResult && draftPreflight && (
            <div className="wf-sim-result">
              {renderPreflightSummary(draftPreflight)}
              <div className="wf-sim-steps">
                {(draftPreflight.steps || []).map((ps) => (
                  <div key={ps.stepNumber} className="wf-sim-step-row">
                    <div className="wf-sim-step-top">
                      <span className="wf-step-rank tnum">#{ps.stepNumber}</span>
                      <span className="wf-step-key-tag">{ps.key}</span>
                      <span>{ps.title}</span>
                      <span className={`wf-health-pill is-${ps.comboHealth.status}`}>
                        Combo: {ps.comboHealth.name} ({ps.comboHealth.message})
                      </span>
                      {ps.skillHealth && (
                        <span className={`wf-health-pill is-${ps.skillHealth.status}`}>
                          Skill: {ps.skillHealth.id} ({ps.skillHealth.message})
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {simResult && (
            <div className={`wf-sim-result ${!simResult.matched ? 'is-error' : ''}`}>
              <div className="wf-sim-meta-row">
                <span className="wf-micro-tag">
                  {!simResult.matched
                    ? `Lỗi phân giải (${simResult.mode})`
                    : simResult.mode === 'adhoc'
                      ? 'Ghép bước nóng (Ad-hoc)'
                      : simResult.mode === 'list'
                        ? 'Liệt kê danh sách Flows'
                        : `Flow: ${simResult.flowName}`}
                </span>
                {simResult.flowSlug && (
                  <code className="combos-inline-code">model: &quot;flow:{simResult.flowSlug}&quot;</code>
                )}
                {simResult.flowMode && (
                  <span style={{ fontSize: '11px', color: 'var(--ink-secondary)' }}>
                    Chế độ: <strong>{simResult.flowMode === 'readonly' ? 'Read-Only' : 'Thực thi'}</strong>
                  </span>
                )}
              </div>

              {renderPreflightSummary(activePreflight)}

              {!simResult.matched && (
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-primary)' }}>
                  <div>{simResult.reason}</div>
                  {simResult.availableFlows?.length > 0 && (
                    <div style={{ marginTop: '6px', color: 'var(--ink-secondary)' }}>
                      Flow đang bật: {simResult.availableFlows.map((s) => `/flow ${s}`).join(', ')}
                    </div>
                  )}
                  {simResult.availableStepBlocks?.length > 0 && (
                    <div style={{ marginTop: '4px', color: 'var(--ink-secondary)' }}>
                      Mã bước ghép nóng: {simResult.availableStepBlocks.join(', ')}
                    </div>
                  )}
                </div>
              )}

              {simResult.matched && simResult.mode === 'list' && (
                <div className="wf-sim-samples">
                  {(simResult.activeFlows || []).map((f) => (
                    <button
                      key={f.slug}
                      type="button"
                      className="wf-sim-sample-btn"
                      onClick={() => onRunSimulate(null, `/flow ${f.slug} Thực thi yêu cầu`)}
                    >
                      /flow {f.slug} ({(f.stepKeys || []).join(' → ')})
                    </button>
                  ))}
                </div>
              )}

              {simResult.matched && simResult.promptRemainder && (
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                  Yêu cầu tách được: <strong style={{ color: 'var(--ink-primary)' }}>{simResult.promptRemainder}</strong>
                </div>
              )}

              {Array.isArray(simResult.steps) && simResult.steps.length > 0 && (
                <div className="wf-sim-steps">
                  {simResult.steps.map((s) => {
                    const pCheck = preflightStepsByNum.get(s.stepNumber);
                    return (
                      <div key={`${s.stepNumber}-${s.key}`} className="wf-sim-step-row">
                        <div className="wf-sim-step-top">
                          <span className="wf-step-rank tnum">#{s.stepNumber}</span>
                          <span className="wf-step-key-tag">{s.key}</span>
                          <span>{s.title}</span>
                          <code className="combos-inline-code">{s.effectiveCombo}</code>
                          {s.parallelGroup && <span className="wf-parallel-tag">‖ {s.parallelGroup}</span>}
                          {s.skillRef && <span className="wf-micro-tag">skill:{s.skillRef}</span>}
                          {s.runAsSubagent && <span className="wf-live-sub">Subagent: {s.subagentModel || 'inherit'}</span>}
                          {s.approvalMode === 'adaptive' ? (
                            <span className="wf-live-gate is-adaptive">Duyệt thích ứng</span>
                          ) : s.requireApproval ? (
                            <span className="wf-live-gate">Dừng duyệt</span>
                          ) : null}
                          {pCheck && (
                            <span className={`wf-health-pill is-${pCheck.comboHealth.status}`}>
                              {pCheck.comboHealth.message}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--ink-muted)', fontFamily: 'var(--font-mono)' }}>
                          Marker: {s.progressMarker}
                        </div>
                        {s.outputContract && (
                          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                            <strong>Đầu ra:</strong> {s.outputContract}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="combos-modal-foot">
          <button type="button" className="combos-btn-pill primary" onClick={onClose}>
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}

export function FlowImportModal({
  isOpen,
  onClose,
  onImportJson,
  onImportUrl,
  importing,
  importError,
  setImportError
}) {
  const [importTab, setImportTab] = useState('file');
  const [importMode, setImportMode] = useState('merge');
  const [jsonText, setJsonText] = useState('');
  const [urlText, setUrlText] = useState('');

  if (!isOpen) return null;

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setJsonText(String(reader.result || ''));
      setImportError('');
    };
    reader.readAsText(file, 'utf8');
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (importTab === 'url') {
      onImportUrl(urlText, importMode);
    } else {
      onImportJson(jsonText, importMode);
    }
  };

  return (
    <div
      className="combos-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="combos-modal-card" role="dialog" aria-modal="true" style={{ maxWidth: '680px' }}>
        <div className="combos-modal-head">
          <h3 className="combos-modal-title">Import Flows (JSON hoặc URL)</h3>
          <button
            type="button"
            className="combos-btn-pill secondary is-sm"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={14} />
          </button>
        </div>

        <form className="combos-modal-body" onSubmit={handleSubmit}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
            <div className="wf-preview-tabs">
              <button
                type="button"
                className={`wf-preview-tab ${importTab === 'file' ? 'is-active' : ''}`}
                onClick={() => { setImportTab('file'); setImportError(''); }}
              >
                Từ File / JSON
              </button>
              <button
                type="button"
                className={`wf-preview-tab ${importTab === 'url' ? 'is-active' : ''}`}
                onClick={() => { setImportTab('url'); setImportError(''); }}
              >
                Từ URL / Gist
              </button>
            </div>

            <div className="wf-segmented" role="group" aria-label="Chế độ gộp khi Import">
              <button
                type="button"
                className={`wf-seg-btn ${importMode === 'merge' ? 'is-active' : ''}`}
                onClick={() => setImportMode('merge')}
              >
                Gộp thêm (Merge)
              </button>
              <button
                type="button"
                className={`wf-seg-btn is-readonly ${importMode === 'overwrite' ? 'is-active' : ''}`}
                onClick={() => setImportMode('overwrite')}
              >
                Ghi đè trùng slug
              </button>
            </div>
          </div>

          {importTab === 'file' ? (
            <>
              <div>
                <label className="wf-file-label">
                  <Upload size={13} />
                  <span>Chọn file .json từ máy</span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={handleFileChange}
                    style={{ display: 'none' }}
                  />
                </label>
              </div>

              <div className="wf-field-group">
                <label className="wf-field-label" htmlFor="wf-import-json">Hoặc dán nội dung JSON Export vào đây</label>
                <textarea
                  id="wf-import-json"
                  className="wf-textarea-input is-mono"
                  value={jsonText}
                  onChange={(e) => {
                    setJsonText(e.target.value);
                    setImportError('');
                  }}
                  placeholder={'{\n  "workflows": [\n    { "slug": "custom-flow", "name": "My Flow", "steps": [...] }\n  ]\n}'}
                />
              </div>
            </>
          ) : (
            <div className="wf-field-group">
              <label className="wf-field-label" htmlFor="wf-import-url">URL file JSON công khai (GitHub Raw / Gist Raw)</label>
              <input
                id="wf-import-url"
                type="url"
                className="wf-text-input mono-text"
                value={urlText}
                onChange={(e) => {
                  setUrlText(e.target.value);
                  setImportError('');
                }}
                placeholder="https://gist.githubusercontent.com/.../flows.json"
              />
              <span style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>
                Chỉ chấp nhận HTTPS/HTTP công khai (tối đa 512KB), chặn mạng nội bộ để đảm bảo an toàn.
              </span>
            </div>
          )}

          {importError && (
            <div className="wf-sim-result is-error" style={{ padding: '8px 10px', fontSize: 'var(--text-xs)' }}>
              {importError}
            </div>
          )}

          <div className="combos-modal-foot" style={{ padding: '8px 0 0 0', borderTop: '1px solid var(--border-subtle)' }}>
            <button type="button" className="combos-btn-pill secondary" onClick={onClose}>
              Hủy
            </button>
            <button
              type="submit"
              className="combos-btn-pill primary"
              disabled={importing || (importTab === 'file' ? !jsonText.trim() : !urlText.trim())}
            >
              {importTab === 'url' ? <Globe size={14} /> : <Upload size={14} />}
              <span>{importing ? 'Đang nhập...' : 'Nhập Flows'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function FlowVersionsModal({
  isOpen,
  onClose,
  workflow,
  versions,
  loading,
  restoringId,
  onRestore
}) {
  if (!isOpen || !workflow) return null;

  return (
    <div
      className="combos-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="combos-modal-card" role="dialog" aria-modal="true" style={{ maxWidth: '680px' }}>
        <div className="combos-modal-head">
          <div>
            <h3 className="combos-modal-title">Lịch Sử Phiên Bản — /flow {workflow.slug}</h3>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)', marginTop: '2px' }}>
              Tự động lưu snapshot trước mỗi lần cập nhật (giữ 20 bản gần nhất).
            </div>
          </div>
          <button
            type="button"
            className="combos-btn-pill secondary is-sm"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={14} />
          </button>
        </div>

        <div className="combos-modal-body">
          {loading ? (
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)', padding: '16px 0' }}>
              Đang tải lịch sử phiên bản...
            </div>
          ) : versions.length === 0 ? (
            <div className="wf-sim-result" style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
              Flow này chưa có snapshot lịch sử nào. Bản snapshot đầu tiên sẽ được tạo tự động khi bạn lưu chỉnh sửa.
            </div>
          ) : (
            <div className="wf-versions-list">
              {versions.map((ver) => (
                <div key={ver.id} className="wf-version-row">
                  <div className="wf-version-meta">
                    <div className="wf-version-title">
                      <span className="wf-micro-tag tnum">v{ver.versionNum}</span>
                      <span>{ver.name}</span>
                      <span className="wf-live-pill tnum">{ver.stepCount} bước</span>
                      {ver.note && <span className="wf-version-note">{ver.note}</span>}
                    </div>
                    <div className="wf-version-sub">
                      <code className="combos-inline-code">{(ver.stepKeys || []).join(' → ')}</code>
                      <span className="tnum">{ver.createdAt}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="combos-btn-pill secondary is-sm"
                    onClick={() => onRestore(ver.id)}
                    disabled={Boolean(restoringId)}
                  >
                    <RotateCcw size={12} />
                    <span>{restoringId === ver.id ? 'Đang khôi phục...' : 'Khôi phục'}</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="combos-modal-foot">
          <button type="button" className="combos-btn-pill primary" onClick={onClose}>
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}

export function ProjectFlowsModal({
  isOpen,
  onClose,
  projectDir,
  setProjectDir,
  busy,
  onSaveProject,
  onLoadProject,
  projectFeedback,
  projectError
}) {
  const [loadMode, setLoadMode] = useState('merge');
  if (!isOpen) return null;

  return (
    <div
      className="combos-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="combos-modal-card" role="dialog" aria-modal="true" style={{ maxWidth: '640px' }}>
        <div className="combos-modal-head">
          <div>
            <h3 className="combos-modal-title">Flows Theo Từng Dự Án (.ai-router/flows.json)</h3>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)', marginTop: '2px' }}>
              Xuất hoặc nạp bộ flows riêng của repository tại <code className="combos-inline-code">&lt;repo&gt;/.ai-router/flows.json</code>.
            </div>
          </div>
          <button
            type="button"
            className="combos-btn-pill secondary is-sm"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={14} />
          </button>
        </div>

        <div className="combos-modal-body">
          <div className="wf-field-group">
            <label className="wf-field-label" htmlFor="wf-project-dir">Đường dẫn thư mục gốc dự án</label>
            <input
              id="wf-project-dir"
              type="text"
              className="wf-text-input mono-text"
              value={projectDir}
              onChange={(e) => setProjectDir(e.target.value)}
              placeholder="Ví dụ: d:\startup\ai-router"
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>Khi nạp từ dự án:</span>
            <div className="wf-segmented" role="group" aria-label="Chế độ nạp project flows">
              <button
                type="button"
                className={`wf-seg-btn ${loadMode === 'merge' ? 'is-active' : ''}`}
                onClick={() => setLoadMode('merge')}
              >
                Gộp thêm (Merge)
              </button>
              <button
                type="button"
                className={`wf-seg-btn is-readonly ${loadMode === 'overwrite' ? 'is-active' : ''}`}
                onClick={() => setLoadMode('overwrite')}
              >
                Ghi đè trùng slug
              </button>
            </div>
          </div>

          {projectFeedback && (
            <div className="wf-preflight-summary is-ready">
              <CheckCircle2 size={14} />
              <span>{projectFeedback}</span>
            </div>
          )}

          {projectError && (
            <div className="wf-sim-result is-error" style={{ padding: '8px 10px', fontSize: 'var(--text-xs)' }}>
              {projectError}
            </div>
          )}

          <div className="combos-modal-foot" style={{ padding: '8px 0 0 0', borderTop: '1px solid var(--border-subtle)' }}>
            <button
              type="button"
              className="combos-btn-pill secondary"
              disabled={busy || !projectDir.trim()}
              onClick={() => onLoadProject(projectDir, loadMode)}
            >
              <FolderGit2 size={14} />
              <span>Nạp từ dự án</span>
            </button>
            <button
              type="button"
              className="combos-btn-pill primary"
              disabled={busy || !projectDir.trim()}
              onClick={() => onSaveProject(projectDir)}
            >
              <Save size={14} />
              <span>Lưu ra dự án</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function FlowPreviewModal({
  previewData,
  previewTab,
  setPreviewTab,
  activePreviewContent,
  copiedKey,
  onCopy,
  onClose
}) {
  if (!previewData) return null;

  return (
    <div
      className="combos-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="combos-modal-card" role="dialog" aria-modal="true" style={{ maxWidth: '780px' }}>
        <div className="combos-modal-head">
          <div>
            <h3 className="combos-modal-title">Xem Trước Skill /flow</h3>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)', marginTop: '2px' }}>
              Bao gồm 1 file chính <code className="combos-inline-code">SKILL.md</code> và {previewData.activeCount} file flow đang bật.
            </div>
          </div>
          <button
            type="button"
            className="combos-btn-pill secondary is-sm"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={14} />
          </button>
        </div>

        <div className="combos-modal-body">
          <div className="wf-preview-tabs">
            <button
              type="button"
              className={`wf-preview-tab ${previewTab === 'SKILL.md' ? 'is-active' : ''}`}
              onClick={() => setPreviewTab('SKILL.md')}
            >
              SKILL.md
            </button>
            {(previewData.flowFiles || []).map((file) => (
              <button
                key={file.filename}
                type="button"
                className={`wf-preview-tab ${previewTab === file.filename ? 'is-active' : ''}`}
                onClick={() => setPreviewTab(file.filename)}
              >
                {file.filename}
              </button>
            ))}
          </div>

          <pre className="wf-preview-pre">{activePreviewContent}</pre>
        </div>

        <div className="combos-modal-foot">
          <button
            type="button"
            className="combos-btn-pill secondary"
            onClick={() => onCopy(activePreviewContent, 'preview-copy')}
          >
            {copiedKey === 'preview-copy' ? <Check size={14} /> : <Copy size={14} />}
            <span>{copiedKey === 'preview-copy' ? 'Đã copy' : 'Copy nội dung'}</span>
          </button>
          <button type="button" className="combos-btn-pill primary" onClick={onClose}>
            <span>Đóng</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function CreateFlowModal({ isOpen, onClose, templates, onSelectTemplate }) {
  if (!isOpen) return null;

  return (
    <div
      className="combos-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="combos-modal-card" role="dialog" aria-modal="true">
        <div className="combos-modal-head">
          <h3 className="combos-modal-title">Tạo Flow Mới Từ Mẫu</h3>
          <button
            type="button"
            className="combos-btn-pill secondary is-sm"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={14} />
          </button>
        </div>

        <div className="combos-modal-body">
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
            Chọn 1 mẫu khởi đầu — bạn có thể sửa lại tên, lệnh <code className="combos-inline-code">/flow</code> và thêm/bớt các bước ngay sau khi tạo.
          </p>

          <div className="wf-template-grid">
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className="wf-template-card"
                onClick={() => onSelectTemplate(tpl)}
              >
                <div className="wf-template-title">
                  <span>{tpl.name}</span>
                  <span className="wf-micro-tag">/flow {tpl.slug}</span>
                </div>
                <div className="wf-template-desc">{tpl.description}</div>
                <div className="wf-template-chain">
                  {tpl.steps.map((s) => s.key).join(' → ')}
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ConfirmActionModal({
  isOpen,
  title,
  message,
  primaryLabel,
  primaryVariant = 'primary',
  secondaryLabel = '',
  cancelLabel = 'Hủy',
  busy = false,
  onPrimary,
  onSecondary = null,
  onClose
}) {
  if (!isOpen) return null;

  return (
    <div
      className="combos-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="combos-modal-card is-compact" role="dialog" aria-modal="true">
        <div className="combos-modal-head">
          <h3 className="combos-modal-title">{title}</h3>
          <button
            type="button"
            className="combos-btn-pill secondary is-sm"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={14} />
          </button>
        </div>

        <div className="combos-modal-body">
          <p style={{ fontSize: 'var(--text-sm)', lineHeight: 'var(--leading-normal)', margin: 0 }}>
            {message}
          </p>
        </div>

        <div className="combos-modal-foot">
          <button type="button" className="combos-btn-pill secondary" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </button>
          {secondaryLabel && onSecondary && (
            <button type="button" className="combos-btn-pill danger" onClick={onSecondary} disabled={busy}>
              <span>{secondaryLabel}</span>
            </button>
          )}
          <button
            type="button"
            className={`combos-btn-pill ${primaryVariant === 'danger' ? 'danger' : 'primary'}`}
            onClick={onPrimary}
            disabled={busy}
          >
            {primaryVariant === 'danger' ? <Trash2 size={14} /> : <History size={14} />}
            <span>{primaryLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

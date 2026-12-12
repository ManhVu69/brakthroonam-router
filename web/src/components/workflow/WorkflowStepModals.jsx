import React, { useState } from 'react';
import { Cpu, Plus, Save, ShieldAlert, X } from 'lucide-react';
import CustomSelect from '../CustomSelect';

const STEP_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const PARALLEL_GROUP_RE = /^[a-z0-9][a-z0-9_-]{0,23}$/;

const APPROVAL_MODE_OPTIONS = [
  { value: 'off', label: 'Không dừng duyệt' },
  { value: 'always', label: 'Luôn dừng duyệt (Thủ công)' },
  { value: 'adaptive', label: 'Duyệt thích ứng (Adaptive Gate)' }
];

function buildInitialStepForm(editingStep) {
  if (!editingStep?.step) {
    return {
      key: '',
      title: '',
      instruction: '',
      outputContract: '',
      skillRef: '',
      comboRef: 'combo-code',
      approvalMode: 'off',
      parallelGroup: '',
      condition: '',
      runAsSubagent: false,
      subagentModel: 'inherit'
    };
  }
  const s = editingStep.step;
  const approvalMode = s.approvalMode || (s.requireApproval ? 'always' : 'off');
  return {
    key: s.key || '',
    title: s.title || '',
    instruction: s.instruction || '',
    outputContract: s.outputContract || '',
    skillRef: s.skillRef || '',
    comboRef: s.comboRef || '',
    approvalMode,
    parallelGroup: s.parallelGroup || '',
    condition: s.condition || '',
    runAsSubagent: Boolean(s.runAsSubagent),
    subagentModel: s.subagentModel || 'inherit'
  };
}

function StepDetailForm({
  editingStep,
  buildStepComboOptions,
  buildStepSkillOptions,
  subagentModelOptions,
  onSubmitStep,
  onClose
}) {
  const [form, setForm] = useState(() => buildInitialStepForm(editingStep));
  const [formError, setFormError] = useState('');
  const isEditing = Boolean(editingStep);

  const handleSubmit = (e) => {
    e.preventDefault();
    const cleanKey = String(form.key || '')
      .trim()
      .toLowerCase()
      .replace(/[\s]+/g, '-');
    const cleanTitle = String(form.title || '').trim();
    const cleanParallel = String(form.parallelGroup || '')
      .trim()
      .toLowerCase()
      .replace(/[\s]+/g, '-');

    if (!cleanKey || !STEP_KEY_RE.test(cleanKey)) {
      setFormError('Mã bước chỉ dùng chữ thường, số, dấu _ hoặc - (ví dụ: benchmark).');
      return;
    }
    if (!cleanTitle) {
      setFormError('Tên hiển thị bước không được để trống.');
      return;
    }
    if (cleanParallel && !PARALLEL_GROUP_RE.test(cleanParallel)) {
      setFormError('Tên nhóm song song chỉ dùng chữ thường, số, _ hoặc - (tối đa 24 ký tự).');
      return;
    }

    const approvalMode = ['off', 'always', 'adaptive'].includes(form.approvalMode)
      ? form.approvalMode
      : 'off';

    onSubmitStep(
      {
        key: cleanKey,
        title: cleanTitle,
        instruction: String(form.instruction || '').trim() || `Thực hiện bước "${cleanTitle}".`,
        outputContract: String(form.outputContract || '').trim(),
        skillRef: String(form.skillRef || '').trim(),
        comboRef: String(form.comboRef || '').trim(),
        approvalMode,
        requireApproval: approvalMode !== 'off',
        parallelGroup: cleanParallel,
        condition: String(form.condition || '').trim(),
        runAsSubagent: Boolean(form.runAsSubagent),
        subagentModel: form.subagentModel || 'inherit'
      },
      isEditing ? editingStep.index : null
    );
  };

  return (
    <form className="wf-form-stack" onSubmit={handleSubmit}>
      <div className="wf-form-row-2">
        <div className="wf-field-group">
          <label className="wf-field-label" htmlFor="wf-step-key">Mã bước (ghép nóng)</label>
          <input
            id="wf-step-key"
            type="text"
            className="wf-text-input mono-text"
            value={form.key}
            onChange={(e) => setForm((p) => ({ ...p, key: e.target.value }))}
            placeholder="benchmark"
          />
        </div>
        <div className="wf-field-group">
          <label className="wf-field-label" htmlFor="wf-step-title">Tên hiển thị bước</label>
          <input
            id="wf-step-title"
            type="text"
            className="wf-text-input"
            value={form.title}
            onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
            placeholder="Đo hiệu năng & benchmark"
          />
        </div>
      </div>

      <div className="wf-field-group">
        <label className="wf-field-label" htmlFor="wf-step-inst">Hướng dẫn thực thi cho AI</label>
        <textarea
          id="wf-step-inst"
          className="wf-textarea-input"
          value={form.instruction}
          onChange={(e) => setForm((p) => ({ ...p, instruction: e.target.value }))}
          placeholder="Mô tả rõ agent cần làm gì ở bước này..."
        />
      </div>

      <div className="wf-field-group">
        <label className="wf-field-label" htmlFor="wf-step-contract">Đầu ra bắt buộc (Output Contract)</label>
        <input
          id="wf-step-contract"
          type="text"
          className="wf-text-input is-body"
          value={form.outputContract}
          onChange={(e) => setForm((p) => ({ ...p, outputContract: e.target.value }))}
          placeholder="Ví dụ: Bảng so sánh latency P95 trước và sau khi tối ưu"
        />
      </div>

      <div className="wf-form-row-2">
        <div className="wf-field-group">
          <label className="wf-field-label" htmlFor="wf-step-parallel">Nhóm chạy song song (tùy chọn)</label>
          <input
            id="wf-step-parallel"
            type="text"
            className="wf-text-input mono-text is-mono-sm"
            value={form.parallelGroup}
            onChange={(e) => setForm((p) => ({ ...p, parallelGroup: e.target.value }))}
            placeholder="Để trống = tuần tự (vd: checks)"
          />
        </div>
        <div className="wf-field-group">
          <label className="wf-field-label" htmlFor="wf-step-condition">Điều kiện kích hoạt (tùy chọn)</label>
          <input
            id="wf-step-condition"
            type="text"
            className="wf-text-input is-body"
            value={form.condition}
            onChange={(e) => setForm((p) => ({ ...p, condition: e.target.value }))}
            placeholder="Vd: Chỉ chạy khi sửa DB, Auth hoặc API"
          />
        </div>
      </div>

      <div className="wf-form-row-2">
        <div className="wf-attach-field">
          <span className="wf-attach-label">Skill tham chiếu</span>
          <CustomSelect
            className="wf-step-select"
            ariaLabel="Skill tham chiếu bước"
            value={form.skillRef}
            onChange={(val) => setForm((p) => ({ ...p, skillRef: val }))}
            options={buildStepSkillOptions(form.skillRef)}
          />
        </div>
        <div className="wf-attach-field">
          <span className="wf-attach-label">Combo ưu tiên</span>
          <CustomSelect
            className="wf-step-select mono-text"
            ariaLabel="Combo ưu tiên bước"
            value={form.comboRef}
            onChange={(val) => setForm((p) => ({ ...p, comboRef: val }))}
            options={buildStepComboOptions(form.comboRef)}
          />
        </div>
      </div>

      <div className="wf-form-row-2">
        <div className="wf-attach-field">
          <span className="wf-attach-label">Chế độ cổng duyệt</span>
          <CustomSelect
            className="wf-step-select"
            ariaLabel="Chế độ cổng duyệt"
            value={form.approvalMode}
            onChange={(val) => setForm((p) => ({ ...p, approvalMode: val }))}
            options={APPROVAL_MODE_OPTIONS}
          />
        </div>
        {form.runAsSubagent ? (
          <div className="wf-attach-field">
            <span className="wf-attach-label">Model Subagent</span>
            <CustomSelect
              className="wf-step-select mono-text"
              ariaLabel="Model Subagent cho bước"
              value={form.subagentModel}
              onChange={(val) => setForm((p) => ({ ...p, subagentModel: val }))}
              options={subagentModelOptions}
            />
          </div>
        ) : (
          <div className="wf-attach-field" style={{ justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="wf-subagent-toggle"
              onClick={() => setForm((p) => ({ ...p, runAsSubagent: true }))}
            >
              <Cpu size={12} />
              <span>Bật Subagent độc lập</span>
            </button>
          </div>
        )}
      </div>

      {form.runAsSubagent && (
        <div className="wf-form-checks">
          <button
            type="button"
            className="wf-subagent-toggle is-on"
            aria-pressed
            onClick={() => setForm((p) => ({ ...p, runAsSubagent: false }))}
          >
            <Cpu size={12} />
            <span>Subagent: Đang bật (Bấm để tắt)</span>
          </button>
        </div>
      )}

      {formError && (
        <div className="wf-sim-result is-error" style={{ padding: '8px 10px', fontSize: 'var(--text-xs)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <ShieldAlert size={13} />
            {formError}
          </span>
        </div>
      )}

      <div className="combos-modal-foot" style={{ padding: '8px 0 0 0', borderTop: '1px solid var(--border-subtle)' }}>
        <button type="button" className="combos-btn-pill secondary" onClick={onClose}>
          Hủy
        </button>
        <button type="submit" className="combos-btn-pill primary">
          {isEditing ? <Save size={14} /> : <Plus size={14} />}
          <span>{isEditing ? 'Lưu chi tiết bước' : 'Thêm bước vào Flow'}</span>
        </button>
      </div>
    </form>
  );
}

export function AddOrEditStepModal({
  isOpen,
  editingStep,
  initialTab = 'presets',
  onClose,
  stepPresets,
  skills,
  buildStepComboOptions,
  buildStepSkillOptions,
  subagentModelOptions,
  onAddPreset,
  onAddSkill,
  onSubmitStep
}) {
  const [tab, setTab] = useState(initialTab);
  if (!isOpen) return null;

  const isEditing = Boolean(editingStep);

  return (
    <div
      className="combos-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="combos-modal-card" role="dialog" aria-modal="true" style={{ maxWidth: '720px' }}>
        <div className="combos-modal-head">
          <h3 className="combos-modal-title">
            {isEditing ? `Chỉnh Sửa Bước #${editingStep.index + 1} (${editingStep.step.key})` : 'Thêm Bước Vào Flow'}
          </h3>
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
          {!isEditing && (
            <div className="wf-preview-tabs">
              <button
                type="button"
                className={`wf-preview-tab ${tab === 'presets' ? 'is-active' : ''}`}
                onClick={() => setTab('presets')}
              >
                Bước chuẩn ({stepPresets.length})
              </button>
              <button
                type="button"
                className={`wf-preview-tab ${tab === 'skills' ? 'is-active' : ''}`}
                onClick={() => setTab('skills')}
              >
                Từ Skill đã cài ({skills.length})
              </button>
              <button
                type="button"
                className={`wf-preview-tab ${tab === 'custom' ? 'is-active' : ''}`}
                onClick={() => setTab('custom')}
              >
                Tạo bước riêng
              </button>
            </div>
          )}

          {!isEditing && tab === 'presets' && (
            <div className="wf-step-picker-grid">
              {stepPresets.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  className="wf-template-card"
                  onClick={() => onAddPreset(preset)}
                >
                  <div className="wf-template-title">
                    <span>{preset.title}</span>
                    <span className="wf-micro-tag">{preset.key}</span>
                  </div>
                  <div className="wf-template-desc">{preset.instruction}</div>
                </button>
              ))}
            </div>
          )}

          {!isEditing && tab === 'skills' && (
            <div>
              {skills.length === 0 ? (
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)', padding: '12px 0' }}>
                  Chưa có skill nào đang bật trong thư mục Skills.
                </div>
              ) : (
                <div className="wf-skill-pick-wrap">
                  {skills.map((skill) => (
                    <button
                      key={skill.id}
                      type="button"
                      className="wf-skill-pick-btn"
                      onClick={() => onAddSkill(skill)}
                      title={skill.description || skill.name || skill.id}
                    >
                      <Plus size={12} />
                      <span>{skill.id}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {(isEditing || tab === 'custom') && (
            <StepDetailForm
              key={editingStep ? `edit-${editingStep.index}-${editingStep.step?.id || editingStep.step?.key}` : 'add-custom'}
              editingStep={editingStep}
              buildStepComboOptions={buildStepComboOptions}
              buildStepSkillOptions={buildStepSkillOptions}
              subagentModelOptions={subagentModelOptions}
              onSubmitStep={onSubmitStep}
              onClose={onClose}
            />
          )}
        </div>
      </div>
    </div>
  );
}

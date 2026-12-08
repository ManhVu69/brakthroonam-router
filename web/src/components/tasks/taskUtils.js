import React from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  FileCode,
  FileText,
  GitBranch,
  Globe,
  HelpCircle,
  ListTodo,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  Workflow
} from 'lucide-react';

export function getComboStyle(comboId = '') {
  const id = String(comboId || '').toLowerCase();
  if (id.includes('test')) {
    return { variantClass: 'is-test', icon: Terminal, label: 'Kiểm thử' };
  }
  if (id.includes('plan') || id.includes('gate') || id.includes('approval')) {
    return { variantClass: 'is-plan', icon: Workflow, label: 'Kế hoạch' };
  }
  if (id.includes('review')) {
    return { variantClass: 'is-review', icon: ShieldCheck, label: 'Thẩm định' };
  }
  if (id.includes('ask')) {
    return { variantClass: 'is-ask', icon: Sparkles, label: 'Tư vấn' };
  }
  if (id.includes('todo')) {
    return { variantClass: 'is-todo', icon: ListTodo, label: 'Chu trình /todo' };
  }
  return { variantClass: 'is-code', icon: Cpu, label: 'Triển khai' };
}

export function getTaskStatusMeta(status = '') {
  if (status === 'running') {
    return { label: 'Đang chạy', badgeClass: 'is-nav', dotClass: 'is-running' };
  }
  if (status === 'waiting_approval') {
    return { label: 'Chờ duyệt', badgeClass: 'is-peach', dotClass: 'is-waiting' };
  }
  if (status === 'idle') {
    return { label: 'Sẵn sàng', badgeClass: 'is-muted', dotClass: 'is-muted' };
  }
  return { label: 'Hoàn tất', badgeClass: 'is-mint', dotClass: 'is-done' };
}

export function getStageStatusMeta(status = '') {
  if (status === 'auto_approved') {
    return { label: 'Tự duyệt', dotClass: 'is-completed', badgeClass: 'is-mint' };
  }
  if (status === 'completed') {
    return { label: 'Xong', dotClass: 'is-completed', badgeClass: 'is-mint' };
  }
  if (status === 'running') {
    return { label: 'Đang chạy', dotClass: 'is-running', badgeClass: 'is-nav' };
  }
  if (status === 'waiting_approval' || status === 'revising_plan') {
    return { label: 'Chờ duyệt', dotClass: 'is-waiting', badgeClass: 'is-peach' };
  }
  if (status === 'bypassed') {
    return { label: 'Bỏ qua', dotClass: 'is-bypassed', badgeClass: 'is-muted' };
  }
  return { label: 'Chờ', dotClass: 'is-pending', badgeClass: 'is-muted' };
}

export function getToolIcon(type = '', size = 14) {
  const t = String(type || '').toLowerCase();
  let Icon = Activity;
  if (t === 'read_file') Icon = FileText;
  else if (t === 'edit_file' || t === 'write_file') Icon = FileCode;
  else if (t === 'run_command') Icon = Terminal;
  else if (t.includes('browser') || t.includes('webview')) Icon = Globe;
  else if (t === 'search_web') Icon = Search;
  else if (t === 'ask_question') Icon = HelpCircle;
  else if (t === 'invoke_subagent') Icon = GitBranch;
  else if (t === 'exit_plan_mode' || t === 'idle') Icon = CheckCircle2;
  return React.createElement(Icon, { size });
}

export function formatDuration(ms) {
  if (ms === null || ms === undefined) return '';
  const num = Number(ms);
  if (Number.isNaN(num) || num < 0) return '';
  const totalSec = Math.round(num / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  if (totalSec < 3600) {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  }
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

export function formatTimeShort(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function deriveWorkflowMeta(data) {
  if (data?.workflowMeta?.command && data?.workflowMeta?.label) {
    return data.workflowMeta;
  }
  const cmd = data?.task?.command || '/todo';
  if (cmd === '/ask') {
    return { command: '/ask', label: 'Tư vấn kiến trúc /ask', mode: 'readonly' };
  }
  if (cmd === '/planning') {
    return { command: '/planning', label: 'Lập kế hoạch /planning', mode: 'readonly' };
  }
  if (cmd === '/fix') {
    return { command: '/fix', label: 'Sửa lỗi /fix', mode: 'standard' };
  }
  return { command: cmd, label: 'Chu trình /todo', mode: 'standard' };
}

export function normalizeSubagents(rawSubagents) {
  if (!Array.isArray(rawSubagents)) return [];
  return rawSubagents.filter(
    (s) => s && s.typeName !== 'mono_agent' && !String(s.id || '').startsWith('mono-agent-')
  );
}

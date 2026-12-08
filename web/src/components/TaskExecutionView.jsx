import React, { useCallback, useEffect, useRef, useState } from 'react';
import TaskHeaderBar, { TaskSessionBar } from './tasks/TaskHeaderBar';
import TaskPipelineStrip from './tasks/TaskPipelineStrip';
import TaskWorkbench from './tasks/TaskWorkbench';
import { deriveWorkflowMeta, normalizeSubagents } from './tasks/taskUtils';

export default function TaskExecutionView() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [autoFollowLatest, setAutoFollowLatest] = useState(true);
  const [selectedConversationId, setSelectedConversationId] = useState(null);
  const [activeTab, setActiveTab] = useState('activity');
  const [selectedStageId, setSelectedStageId] = useState(null);
  const [stageFilterId, setStageFilterId] = useState(null);
  const [selectedTimelineId, setSelectedTimelineId] = useState(null);
  const [selectedSubagentId, setSelectedSubagentId] = useState(null);
  const [copiedText, setCopiedText] = useState(null);

  const abortControllerRef = useRef(null);
  const lastConvIdRef = useRef(null);
  const copyTimerRef = useRef(null);

  const resetSelections = useCallback(() => {
    setSelectedStageId(null);
    setStageFilterId(null);
    setSelectedTimelineId(null);
    setSelectedSubagentId(null);
  }, []);

  const fetchData = useCallback(async (overrideConvId = null) => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const targetId = overrideConvId !== null
        ? overrideConvId
        : (autoFollowLatest ? '' : selectedConversationId || '');
      const url = `/api/tasks/live?t=${Date.now()}${targetId ? `&conversationId=${encodeURIComponent(targetId)}` : ''}`;
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) return;

      const json = await res.json();
      if (controller.signal.aborted) return;

      setData(json);

      const nextConvId = json?.conversationId || null;
      if (nextConvId && lastConvIdRef.current && lastConvIdRef.current !== nextConvId) {
        resetSelections();
      }
      if (nextConvId) {
        lastConvIdRef.current = nextConvId;
        if (autoFollowLatest || !selectedConversationId) {
          setSelectedConversationId(nextConvId);
        }
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        console.error('Failed to fetch live task execution:', err);
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [autoFollowLatest, resetSelections, selectedConversationId]);

  useEffect(() => {
    const initTimer = setTimeout(() => {
      fetchData();
    }, 0);

    let intervalId = null;
    if (autoRefresh) {
      intervalId = setInterval(() => {
        if (document.visibilityState === 'visible') {
          fetchData();
        }
      }, 2500);
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && autoRefresh) {
        fetchData();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      clearTimeout(initTimer);
      if (intervalId) clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [autoRefresh, fetchData]);

  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

  const handleSelectSession = useCallback((convId) => {
    lastConvIdRef.current = convId;
    setSelectedConversationId(convId);
    setAutoFollowLatest(false);
    resetSelections();
    fetchData(convId);
  }, [fetchData, resetSelections]);

  const handleToggleAutoFollow = useCallback(() => {
    setAutoFollowLatest((prev) => {
      const next = !prev;
      if (next) {
        resetSelections();
        fetchData('');
      }
      return next;
    });
  }, [fetchData, resetSelections]);

  const handleSelectStage = useCallback((stageId) => {
    setSelectedStageId(stageId);
    setActiveTab('stage');
  }, []);

  const handleCopy = useCallback((text, e) => {
    if (e) e.stopPropagation();
    if (!text) return;
    navigator.clipboard?.writeText(text);
    setCopiedText(text);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedText(null), 1800);
  }, []);

  const activeSessions = Array.isArray(data?.activeSessions) ? data.activeSessions : [];
  const totalRunningCount = typeof data?.totalActiveSessions === 'number'
    ? data.totalActiveSessions
    : activeSessions.filter((s) => s.status === 'running').length;

  const activeConvId = data?.conversationId || selectedConversationId;
  const currentSelectedSession = activeSessions.find((s) => s.conversationId === activeConvId)
    || activeSessions[0]
    || null;

  const project = data?.project || { name: 'ai-router', path: 'D:\\startup\\ai-router' };
  const task = data?.task || {
    id: 'task-standby',
    command: '/todo',
    title: 'Đang tải trạng thái thực thi...',
    status: 'idle'
  };
  const workflowMeta = deriveWorkflowMeta(data);
  const pipelineStages = Array.isArray(data?.pipelineStages) ? data.pipelineStages : [];
  const parentCombo = data?.parentCombo || {};
  const timeline = Array.isArray(data?.timeline) ? data.timeline : [];
  const metrics = data?.metrics || {
    totalToolCalls: timeline.length,
    editedFilesCount: 0,
    editedFiles: [],
    durationMs: null
  };
  const subagents = normalizeSubagents(data?.subagents);

  const activeOrLatestStage = pipelineStages.find(
    (s) => s.status === 'running' || s.status === 'waiting_approval' || s.status === 'revising_plan'
  ) || [...pipelineStages].reverse().find(
    (s) => (s.status === 'completed' || s.status === 'auto_approved') && s.status !== 'bypassed'
  ) || pipelineStages[0] || null;

  const selectedStage = pipelineStages.find((s) => s.id === selectedStageId) || activeOrLatestStage;

  return (
    <div className="tasks-shell">
      <TaskHeaderBar
        totalRunningCount={totalRunningCount}
        sessionsCount={activeSessions.length}
        autoRefresh={autoRefresh}
        onToggleAutoRefresh={() => setAutoRefresh((prev) => !prev)}
        onRefresh={() => fetchData()}
        loading={loading}
      />

      <section className="tasks-panel">
        <TaskSessionBar
          project={project}
          task={task}
          activeSessions={activeSessions}
          currentSelectedSession={currentSelectedSession}
          selectedConversationId={activeConvId}
          autoFollowLatest={autoFollowLatest}
          onSelectSession={handleSelectSession}
          onToggleAutoFollow={handleToggleAutoFollow}
        />

        <TaskPipelineStrip
          task={task}
          workflowMeta={workflowMeta}
          parentCombo={parentCombo}
          pipelineStages={pipelineStages}
          selectedStageId={selectedStage?.id || null}
          onSelectStage={handleSelectStage}
          metrics={metrics}
          copiedText={copiedText}
          onCopy={handleCopy}
        />
      </section>

      <TaskWorkbench
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        pipelineStages={pipelineStages}
        selectedStage={selectedStage}
        stageFilterId={stageFilterId}
        onClearStageFilter={() => setStageFilterId(null)}
        timeline={timeline}
        selectedTimelineId={selectedTimelineId}
        onSelectTimelineItem={setSelectedTimelineId}
        subagents={subagents}
        selectedSubagentId={selectedSubagentId}
        onSelectSubagent={setSelectedSubagentId}
        metrics={metrics}
        copiedText={copiedText}
        onCopy={handleCopy}
      />
    </div>
  );
}

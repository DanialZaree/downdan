'use client';

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import {
  getQueues,
  removeDownloadFromQueues,
  subscribeQueues,
  updateQueue,
  type DownloadQueue,
} from '@/lib/queues';
import { labelForMime, resolveEffectiveMime } from '@/utils/mime-utils';

import { Status, type DownloadType } from './types';

export const POST_ACTION_TRIGGER_EVENT = 'danDown-trigger-post-action';

function isActiveStatus(s: Status): boolean {
  return (
    s === Status.Downloading || s === Status.Queued || s === Status.Trying || s === Status.Writing
  );
}

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function parseHhMm(val: string): number | null {
  const m = /^\s*(\d{1,2}):(\d{2})/.exec(val || '');
  if (!m) return null;
  const h = Number.parseInt(m[1], 10);
  const min = Number.parseInt(m[2], 10);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return null;
  }
  return h * 60 + min;
}

function isWithinWindow(nowMin: number, startMin: number, stopMin: number): boolean {
  if (startMin === stopMin) return nowMin === startMin;
  if (startMin < stopMin) return nowMin >= startMin && nowMin < stopMin;
  return nowMin >= startMin || nowMin < stopMin;
}

interface DownloadContextType {
  downloads: DownloadType[];
  filteredDownloads: DownloadType[];
  selectedMimeType: string | null;
  queues: DownloadQueue[];
  selectedQueueId: string | null;
  isLoading: boolean;
  setSelectedMimeType: (mimeType: string | null) => void;
  setSelectedQueueId: (queueId: string | null) => void;
  removeDownload: (id: number, removeFile?: boolean) => Promise<void>;
}

const DownloadContext = createContext<DownloadContextType | undefined>(undefined);

export function useDownloads() {
  const ctx = useContext(DownloadContext);
  if (!ctx) throw new Error('useDownloads must be used within a DownloadProvider');
  return ctx;
}

export function DownloadProvider({ children }: { children: ReactNode }) {
  const [downloads, setDownloads] = useState<DownloadType[]>([]);
  const [selectedMimeType, setSelectedMimeTypeState] = useState<string | null>(null);
  const [queues, setQueues] = useState<DownloadQueue[]>([]);
  const [selectedQueueId, setSelectedQueueIdState] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    setQueues(getQueues());
    const unsubQueues = subscribeQueues(() => {
      const next = getQueues();
      setQueues(next);
      setSelectedQueueIdState((curr) => (curr && !next.some((q) => q.id === curr) ? null : curr));
    });

    if (!isTauriRuntime()) {
      setIsLoading(false);
      return unsubQueues;
    }

    const stopItem = listen<DownloadType>('download_item', (ev) => {
      setDownloads((prev) => {
        const clone = structuredClone(prev);
        const idx = clone.findIndex((i) => i.id === ev.payload.id);
        if (idx > -1) clone[idx] = ev.payload;
        else clone.unshift(ev.payload);
        return clone;
      });
    });

    const stopRemoved = listen<number>('download_removed', (ev) => {
      setDownloads((prev) => prev.filter((d) => d.id !== ev.payload));
      removeDownloadFromQueues(ev.payload);
    });

    (async () => {
      try {
        const list = await invoke<DownloadType[]>('get_download_list');
        setDownloads(list);
      } catch (err) {
        console.error('Failed to load downloads:', err);
      } finally {
        setIsLoading(false);
      }
    })();

    return () => {
      unsubQueues();
      stopItem.then((fn) => fn());
      stopRemoved.then((fn) => fn());
    };
  }, []);

  const downloadsRef = useRef<DownloadType[]>([]);
  const queuesRef = useRef<DownloadQueue[]>([]);
  const scheduleStateRef = useRef<Record<string, { configKey: string; inWindow: boolean }>>({});
  const hadWorkInRunRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    downloadsRef.current = downloads;
  }, [downloads]);

  useEffect(() => {
    queuesRef.current = queues;
  }, [queues]);

  const runSchedulerTick = useCallback(async () => {
    if (!isTauriRuntime()) return;
    const currentDownloads = downloadsRef.current;
    const currentQueues = queuesRef.current;
    if (currentQueues.length === 0) return;

    const byId = new Map(currentDownloads.map((d) => [d.id, d]));
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();

    for (const q of currentQueues) {
      let isRunning = q.running;

      const startMin = parseHhMm(q.startTime);
      const stopMin = parseHhMm(q.stopTime);

      if (q.scheduleEnabled && startMin !== null && stopMin !== null) {
        const configKey = `${q.scheduleEnabled}|${q.startTime}|${q.stopTime}`;
        const inWindow = isWithinWindow(nowMin, startMin, stopMin);
        const prev = scheduleStateRef.current[q.id];
        scheduleStateRef.current[q.id] = { configKey, inWindow };

        if (!prev || prev.configKey !== configKey) {
          if (inWindow && !isRunning) {
            isRunning = true;
            updateQueue(q.id, { running: true });
          }
        } else if (!prev.inWindow && inWindow) {
          if (!isRunning) {
            isRunning = true;
            updateQueue(q.id, { running: true });
          }
        } else if (prev.inWindow && !inWindow) {
          if (isRunning) {
            isRunning = false;
            updateQueue(q.id, { running: false });
            for (const did of q.downloadIds) {
              const item = byId.get(did);
              if (item && isActiveStatus(item.status)) {
                void invoke('pause_download', { id: did }).catch(() => {});
              }
            }
          }
        }
      } else {
        delete scheduleStateRef.current[q.id];
      }

      if (!isRunning) {
        hadWorkInRunRef.current.delete(q.id);
        continue;
      }

      const items = q.downloadIds
        .map((did) => byId.get(did))
        .filter((item): item is DownloadType => Boolean(item));
      const activeItems = items.filter((item) => isActiveStatus(item.status));
      const waitingItems = items.filter(
        (item) => item.status === Status.Paused || item.status === Status.Failed,
      );
      const completedCount = items.filter((item) => item.status === Status.Completed).length;

      if (activeItems.length > 0 || waitingItems.length > 0) {
        hadWorkInRunRef.current.add(q.id);
      }

      if (activeItems.length < q.maxConcurrent && waitingItems.length > 0) {
        const slots = q.maxConcurrent - activeItems.length;
        for (const target of waitingItems.slice(0, slots)) {
          void invoke('resume_download', { id: target.id }).catch(() => {});
        }
      } else if (activeItems.length > q.maxConcurrent) {
        const excess = activeItems.slice(q.maxConcurrent);
        for (const target of excess) {
          void invoke('pause_download', { id: target.id }).catch(() => {});
        }
      } else if (
        hadWorkInRunRef.current.has(q.id) &&
        activeItems.length === 0 &&
        waitingItems.length === 0
      ) {
        hadWorkInRunRef.current.delete(q.id);
        updateQueue(q.id, { running: false });
        if (completedCount > 0 && q.postAction !== 'none') {
          window.dispatchEvent(
            new CustomEvent(POST_ACTION_TRIGGER_EVENT, {
              detail: { action: q.postAction, source: `Queue "${q.name}"` },
            }),
          );
        }
      }
    }
  }, []);

  useEffect(() => {
    void runSchedulerTick();
    const timer = setInterval(() => {
      void runSchedulerTick();
    }, 1000);
    return () => clearInterval(timer);
  }, [runSchedulerTick]);

  useEffect(() => {
    void runSchedulerTick();
  }, [queues, downloads, runSchedulerTick]);

  const setSelectedMimeType = (mimeType: string | null) => {
    setSelectedMimeTypeState(mimeType);
    if (mimeType !== null) setSelectedQueueIdState(null);
  };

  const setSelectedQueueId = (queueId: string | null) => {
    setSelectedQueueIdState(queueId);
    if (queueId !== null) setSelectedMimeTypeState(null);
  };

  const removeDownload = async (id: number, removeFile = false) => {
    try {
      await invoke('remove_download', { id, removeFile });
      // Optimistic UI update
      setDownloads((prev) => prev.filter((d) => d.id !== id));
      removeDownloadFromQueues(id);
    } catch (err) {
      console.error('Failed to remove download:', err);
    }
  };

  const filteredDownloads = useMemo(() => {
    if (selectedQueueId) {
      const queue = queues.find((q) => q.id === selectedQueueId);
      if (!queue) return downloads;
      const byId = new Map(downloads.map((d) => [d.id, d]));
      return queue.downloadIds
        .map((id) => byId.get(id))
        .filter((d): d is DownloadType => Boolean(d));
    }
    if (!selectedMimeType) return downloads;
    const selectedCategory = labelForMime(selectedMimeType);
    return downloads.filter(
      (d) =>
        labelForMime(resolveEffectiveMime(d.content_type, d.file_name, d.extension)) ===
        selectedCategory,
    );
  }, [downloads, queues, selectedMimeType, selectedQueueId]);

  return (
    <DownloadContext.Provider
      value={{
        downloads,
        filteredDownloads,
        selectedMimeType,
        queues,
        selectedQueueId,
        isLoading,
        setSelectedMimeType,
        setSelectedQueueId,
        removeDownload,
      }}
    >
      {children}
    </DownloadContext.Provider>
  );
}

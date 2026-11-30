'use client';

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  createContext,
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
import { labelForMime } from '@/utils/mime-utils';

import { Status, type DownloadType } from './types';

export const POST_ACTION_TRIGGER_EVENT = 'danDown-trigger-post-action';

function isActiveStatus(s: Status): boolean {
  return (
    s === Status.Downloading || s === Status.Queued || s === Status.Trying || s === Status.Writing
  );
}

function currentHhMm(): string {
  const now = new Date();
  const h = String(now.getHours()).padStart(2, '0');
  const m = String(now.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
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

  const norm = (mime?: string) => (mime || 'application/octet-stream').toLowerCase();

  useEffect(() => {
    setQueues(getQueues());
    const unsubQueues = subscribeQueues(() => {
      const next = getQueues();
      setQueues(next);
      setSelectedQueueIdState((curr) => (curr && !next.some((q) => q.id === curr) ? null : curr));
    });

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
  const lastScheduleMinuteRef = useRef<Record<string, string>>({});

  useEffect(() => {
    downloadsRef.current = downloads;
  }, [downloads]);

  useEffect(() => {
    queuesRef.current = queues;
  }, [queues]);

  useEffect(() => {
    const tick = async () => {
      const currentDownloads = downloadsRef.current;
      const currentQueues = queuesRef.current;
      if (currentQueues.length === 0) return;

      const byId = new Map(currentDownloads.map((d) => [d.id, d]));
      const hhmm = currentHhMm();

      for (const q of currentQueues) {
        let isRunning = q.running;

        if (q.scheduleEnabled) {
          const markerKey = `${q.id}:${hhmm}`;
          if (q.startTime === hhmm && lastScheduleMinuteRef.current[q.id] !== markerKey) {
            lastScheduleMinuteRef.current[q.id] = markerKey;
            if (!isRunning) {
              isRunning = true;
              updateQueue(q.id, { running: true });
            }
          } else if (q.stopTime === hhmm && lastScheduleMinuteRef.current[q.id] !== markerKey) {
            lastScheduleMinuteRef.current[q.id] = markerKey;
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
        }

        if (!isRunning) continue;

        const items = q.downloadIds
          .map((did) => byId.get(did))
          .filter((item): item is DownloadType => Boolean(item));
        const activeItems = items.filter((item) => isActiveStatus(item.status));
        const waitingItems = items.filter(
          (item) => item.status === Status.Paused || item.status === Status.Failed,
        );
        const completedCount = items.filter((item) => item.status === Status.Completed).length;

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
        } else if (activeItems.length === 0 && waitingItems.length === 0 && items.length > 0) {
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
    };

    const timer = setInterval(() => {
      void tick();
    }, 3000);
    return () => clearInterval(timer);
  }, []);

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
    return downloads.filter((d) => labelForMime(norm(d.content_type)) === selectedCategory);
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

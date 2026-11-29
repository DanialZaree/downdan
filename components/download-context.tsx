'use client';

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import {
  getQueues,
  removeDownloadFromQueues,
  subscribeQueues,
  type DownloadQueue,
} from '@/lib/queues';
import { labelForMime } from '@/utils/mime-utils';

import type { DownloadType } from './types';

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
      const idSet = new Set(queue.downloadIds);
      return downloads.filter((d) => idSet.has(d.id));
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

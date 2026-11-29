'use client';

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { AnimatePresence, motion } from 'framer-motion';
import { DownloadIcon, ListPlus, Pause, Play, Trash2, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { BatchImportDialog } from '@/components/batch-import-dialog';
import DownloadBar from '@/components/download-bar';
import { EmptyDownloadsIntro } from '@/components/empty-download-intro';
import { Button } from '@/components/ui/button';
import { getAppSettings } from '@/lib/app-settings';

import { useDownloads } from '../components/download-context';
import DownloadItem from '../components/download-item';
import DownloadSettingSheet from '../components/download-setting/download-setting-sheet';
import { Status } from '../components/types';

const statusRank = (s: Status) => {
  switch (s) {
    case Status.Downloading:
      return 0;
    case Status.Queued:
      return 1;
    default:
      return 2;
  }
};

export default function Page() {
  const { filteredDownloads, isLoading, removeDownload, queues, selectedQueueId } = useDownloads();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [queueBatchOpen, setQueueBatchOpen] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [url, setUrl] = useState('');

  const prevStatus = useRef<Map<number, Status>>(new Map());
  const [justPromotedId, setJustPromotedId] = useState<number | null>(null);

  useEffect(() => {
    const s = getAppSettings();
    fetch('http://127.0.0.1:17890/defaults', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        default_download_dir: s.defaultDownloadDir || null,
        chunk_count: s.chunkCount,
      }),
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const unlisten = listen<string>('error', (ev) => {
      toast.error('Error', { description: ev.payload });
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const unlistenPromise = getCurrentWebview().onDragDropEvent(async (event) => {
      if (cancelled) {
        return;
      }
      if (event.payload.type === 'enter' || event.payload.type === 'over') {
        setIsDraggingFiles(true);
      } else if (event.payload.type === 'leave') {
        setIsDraggingFiles(false);
      } else if (event.payload.type === 'drop') {
        setIsDraggingFiles(false);
        const paths = event.payload.paths;
        if (paths.length === 0) {
          return;
        }
        try {
          const count = await invoke<number>('import_dropped_files', { paths });
          if (count > 0) {
            toast.success(`Imported ${count} download${count === 1 ? '' : 's'} from dropped file`);
          } else {
            toast.info('Drop a .torrent file or .txt URL list to import downloads');
          }
        } catch (err) {
          toast.error('Failed to import dropped file', { description: String(err) });
        }
      }
    });

    return () => {
      cancelled = true;
      unlistenPromise.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    for (const d of filteredDownloads) {
      const prev = prevStatus.current.get(d.id);
      if (prev && prev !== Status.Downloading && d.status === Status.Downloading) {
        setJustPromotedId(d.id);
        setTimeout(() => {
          setJustPromotedId((x) => (x === d.id ? null : x));
        }, 1200);
      }
    }
    for (const d of filteredDownloads) {
      prevStatus.current.set(d.id, d.status);
    }
  }, [filteredDownloads]);

  const activeQueue = useMemo(
    () => (selectedQueueId ? (queues.find((q) => q.id === selectedQueueId) ?? null) : null),
    [queues, selectedQueueId],
  );

  const ordered = useMemo(() => {
    return [...filteredDownloads].sort((a, b) => {
      const rA = statusRank(a.status);
      const rB = statusRank(b.status);
      if (rA !== rB) return rA - rB;

      if (a.status === Status.Downloading && b.status === Status.Downloading) {
        return new Date(b.modified_at).getTime() - new Date(a.modified_at).getTime();
      }

      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }, [filteredDownloads]);

  const stats = useMemo(() => {
    let active = 0;
    let paused = 0;
    let completed = 0;
    for (const d of ordered) {
      if (
        d.status === Status.Downloading ||
        d.status === Status.Queued ||
        d.status === Status.Trying
      ) {
        active += 1;
      } else if (d.status === Status.Paused || d.status === Status.Failed) {
        paused += 1;
      } else if (d.status === Status.Completed) {
        completed += 1;
      }
    }
    return { active, paused, completed };
  }, [ordered]);

  const summaryParts = useMemo(() => {
    const parts: string[] = [];
    if (activeQueue) parts.push(activeQueue.name);
    parts.push(`${ordered.length} total`);
    if (stats.active > 0) parts.push(`${stats.active} active`);
    if (stats.paused > 0) parts.push(`${stats.paused} paused`);
    if (stats.completed > 0) parts.push(`${stats.completed} completed`);
    return parts.join(' · ');
  }, [activeQueue, ordered.length, stats.active, stats.paused, stats.completed]);

  const handlePauseAll = async () => {
    const targets = ordered.filter(
      (d) =>
        d.status === Status.Downloading || d.status === Status.Queued || d.status === Status.Trying,
    );
    await Promise.all(targets.map((d) => invoke('pause_download', { id: d.id })));
  };

  const handleResumeAll = async () => {
    const targets = ordered.filter((d) => d.status === Status.Paused || d.status === Status.Failed);
    await Promise.all(targets.map((d) => invoke('resume_download', { id: d.id })));
  };

  const handleClearCompleted = async () => {
    const targets = ordered.filter((d) => d.status === Status.Completed);
    await Promise.all(targets.map((d) => removeDownload(d.id, false)));
    if (targets.length > 0) {
      toast.success(`Cleared ${targets.length} completed item${targets.length === 1 ? '' : 's'}`);
    }
  };

  if (isLoading) {
    return (
      <div className="mx-auto max-w-4xl px-5 py-4">
        <div className="flex h-64 items-center justify-center">
          <div className="text-center">
            <DownloadIcon className="text-muted-foreground mx-auto mb-2 h-6 w-6 animate-pulse" />
            <p className="text-muted-foreground text-xs">Loading downloads…</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative mx-auto max-w-4xl space-y-3 px-5 py-4">
      {isDraggingFiles && (
        <div className="bg-background/85 fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 backdrop-blur-sm">
          <div className="border-primary/60 bg-card flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-10 py-8 shadow-lg">
            <Upload className="text-primary h-10 w-10" />
            <p className="text-base font-semibold">Drop .torrent or .txt URL list</p>
            <p className="text-muted-foreground text-xs">
              danDown will automatically queue all links and torrents
            </p>
          </div>
        </div>
      )}

      <div className="bg-background/95 sticky top-0 z-20 pb-2 backdrop-blur-sm">
        <DownloadBar
          setUrl={setUrl}
          url={url}
          setIsModalOpen={setIsModalOpen}
          selectedQueueId={selectedQueueId}
        />
      </div>

      {(ordered.length > 0 || activeQueue) && (
        <div className="flex items-center justify-between px-0.5 text-xs">
          <span className="text-muted-foreground tabular-nums">{summaryParts}</span>

          <div className="flex items-center gap-1">
            {activeQueue && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-muted-foreground hover:text-foreground h-7 px-2 text-xs"
                onClick={() => setQueueBatchOpen(true)}
              >
                <ListPlus className="mr-1 h-3 w-3" />
                Add links
              </Button>
            )}
            {stats.active > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-muted-foreground hover:text-foreground h-7 px-2 text-xs"
                onClick={handlePauseAll}
              >
                <Pause className="mr-1 h-3 w-3" />
                Pause all
              </Button>
            )}
            {stats.paused > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-muted-foreground hover:text-foreground h-7 px-2 text-xs"
                onClick={handleResumeAll}
              >
                <Play className="mr-1 h-3 w-3" />
                Resume all
              </Button>
            )}
            {stats.completed > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-muted-foreground hover:text-foreground h-7 px-2 text-xs"
                onClick={handleClearCompleted}
              >
                <Trash2 className="mr-1 h-3 w-3" />
                Clear completed
              </Button>
            )}
          </div>
        </div>
      )}

      {ordered.length === 0 ? (
        <EmptyDownloadsIntro />
      ) : (
        <div className="flex flex-col gap-2">
          <AnimatePresence initial={false}>
            {ordered.map((item) => {
              const highlighted = justPromotedId === item.id;
              return (
                <motion.div
                  key={item.id}
                  layout
                  initial={highlighted ? { opacity: 0, y: 12 } : false}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{
                    duration: 0.18,
                    ease: 'easeOut',
                  }}
                  className={highlighted ? 'rounded-xl ring-2 ring-blue-500/40' : ''}
                >
                  <DownloadItem download={item} />
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}

      <DownloadSettingSheet
        setUrl={setUrl}
        url={url}
        open={isModalOpen}
        onOpenChange={setIsModalOpen}
      />

      <BatchImportDialog
        open={queueBatchOpen}
        onOpenChange={setQueueBatchOpen}
        defaultQueueId={selectedQueueId}
      />
    </div>
  );
}

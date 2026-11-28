'use client';

import { listen } from '@tauri-apps/api/event';
import { clsx } from 'clsx';
import { Activity } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';

import { SpeedChart, type SpeedPoint } from './speed-chart';
import { Status } from './types';

interface SpeedAndRemaining {
  speed: number;
  remaining_time: number;
}

const MAX_POINTS = 90;

function fmtThroughputKB(kb: number) {
  const mb = kb / 1000;
  const gb = mb / 1000;
  if (gb >= 1) return `${gb.toFixed(1)} GB/s`;
  if (mb >= 1) return `${mb.toFixed(1)} MB/s`;
  return `${Math.max(0, kb).toFixed(0)} KB/s`;
}

function fmtRemaining(s: number) {
  if (!s || s <= 0 || !Number.isFinite(s)) return '--';
  const total = Math.round(s);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

function StatusAndSpeed({
  id,
  totalBytes,
  status,
  errorMessage,
  downloadedBytes: initialDownloadedBytes,
}: {
  id: number;
  totalBytes: number;
  status: Status;
  downloadedBytes: number;
  errorMessage: string;
}) {
  const [downloadedBytes, setDownloadedBytes] = useState(initialDownloadedBytes);
  const [wroteBytes, setWroteBytes] = useState(initialDownloadedBytes);
  const [sr, setSr] = useState<SpeedAndRemaining>({ speed: 0, remaining_time: 0 });
  const [lastSpeedKB, setLastSpeedKB] = useState(0);
  const [series, setSeries] = useState<SpeedPoint[]>([]);
  const [showChart, setShowChart] = useState(false);
  const tRef = useRef(0);

  useEffect(() => {
    const un1 = listen<number>(`downloaded_bytes_${id}`, (ev) => {
      setDownloadedBytes(ev.payload);
    });

    const un2 = listen<SpeedAndRemaining>(`speed_and_remaining_${id}`, (ev) => {
      const net = Math.max(0, ev.payload.speed ?? 0);
      setSr({ speed: net, remaining_time: ev.payload.remaining_time ?? 0 });
      if (net > 0) setLastSpeedKB(net);

      tRef.current += 1;
      setSeries((old) => {
        const next = [...old, { t: tRef.current, net }];
        if (next.length > MAX_POINTS) next.shift();
        return next;
      });
    });

    const un3 = listen<number>(`wrote_bytes_${id}`, (ev) => {
      setWroteBytes(ev.payload);
    });

    return () => {
      un1.then((f) => f());
      un2.then((f) => f());
      un3.then((f) => f());
    };
  }, [id]);

  useEffect(() => {
    setDownloadedBytes(initialDownloadedBytes);
    setWroteBytes(initialDownloadedBytes);
  }, [initialDownloadedBytes]);

  const isWriting = status === Status.Writing;
  const isDownloading = status === Status.Downloading || status === Status.Trying;
  const isPaused = status === Status.Paused;
  const isFailed = status === Status.Failed;

  const progress = useMemo(() => {
    if (totalBytes <= 0) {
      return 0;
    }
    const bytes = isWriting ? wroteBytes : downloadedBytes;
    return Math.min(100, Math.round((Math.min(bytes, totalBytes) / Math.max(totalBytes, 1)) * 100));
  }, [isWriting, wroteBytes, downloadedBytes, totalBytes]);

  const currentBytes = isWriting ? wroteBytes : downloadedBytes;
  const currentMB = (currentBytes / (1024 * 1024)).toFixed(1);
  const totalMB = (totalBytes / (1024 * 1024)).toFixed(1);

  const fillColor = isFailed
    ? '#ef4444'
    : isPaused
      ? '#5f7396'
      : isWriting
        ? '#a855f7'
        : isDownloading
          ? '#3b82f6'
          : '#52525b';

  const etaLabel = fmtRemaining(sr.remaining_time);
  const displaySpeed = isDownloading ? sr.speed : lastSpeedKB;

  return (
    <div className="space-y-2">
      <div
        className="h-[5px] w-full overflow-hidden rounded-full bg-[#2a2a2d]"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress}
      >
        <div
          className={clsx('h-full rounded-full transition-[width,background-color] duration-200', {
            'animate-pulse': totalBytes <= 0 && isDownloading,
          })}
          style={{
            width: `${totalBytes <= 0 && isDownloading ? 100 : progress}%`,
            backgroundColor: fillColor,
          }}
        />
      </div>

      <div className="flex items-center justify-between gap-3 text-xs tabular-nums">
        <span className="text-muted-foreground truncate">
          {totalBytes > 0 ? `${currentMB} of ${totalMB} MB · ${progress}%` : `${currentMB} MB`}
          {isFailed && errorMessage && (
            <>
              {' · '}
              <span className="text-red-400">{errorMessage}</span>
            </>
          )}
        </span>

        <div className="flex shrink-0 items-center gap-2">
          {isDownloading && (
            <>
              <span className="font-medium text-emerald-400">{fmtThroughputKB(sr.speed)}</span>
              {sr.speed > 0 && etaLabel !== '--' && (
                <span className="text-muted-foreground">· {etaLabel} left</span>
              )}
              <button
                type="button"
                onClick={() => setShowChart((prev) => !prev)}
                className={clsx(
                  'hover:text-foreground inline-flex h-5 w-5 items-center justify-center rounded transition-colors',
                  showChart ? 'text-foreground bg-white/[0.08]' : 'text-muted-foreground',
                )}
                title={showChart ? 'Hide speed chart' : 'Show speed chart'}
                aria-label={showChart ? 'Hide speed chart' : 'Show speed chart'}
              >
                <Activity className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          {isPaused && (
            <span className="text-[#93a8cc]">
              Paused{displaySpeed > 0 ? ` · ${fmtThroughputKB(displaySpeed)}` : ''}
            </span>
          )}
          {isWriting && <span className="text-purple-400">Finalizing file…</span>}
          {status === Status.Queued && <span className="text-muted-foreground">Queued</span>}
          {isFailed && <span className="text-red-400">Failed</span>}
        </div>
      </div>

      {isDownloading && showChart && <SpeedChart data={series} />}
    </div>
  );
}

export default memo(StatusAndSpeed);

'use client';

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Check, Gauge, Power } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  getAppSettings,
  saveAppSettings,
  subscribeAppSettings,
  syncSettingsToBridge,
  type AppSettings,
  type PostDownloadAction,
} from '@/lib/app-settings';

import { POST_ACTION_TRIGGER_EVENT, useDownloads } from './download-context';
import { Status } from './types';

function fmtSpeedKB(kbps: number): string {
  if (kbps <= 0) return '0 KB/s';
  if (kbps >= 1000) return `${(kbps / 1000).toFixed(1)} MB/s`;
  return `${Math.round(kbps)} KB/s`;
}

const SPEED_PRESETS_MB = [1, 2, 5, 10, 25];

export function StatusFooter() {
  const { downloads } = useDownloads();
  const [settings, setSettings] = useState<AppSettings>(getAppSettings);
  const [limitInputMb, setLimitInputMb] = useState('2');
  const [totalSpeedKB, setTotalSpeedKB] = useState(0);

  const speedsRef = useRef<Map<number, number>>(new Map());
  const hadActiveRef = useRef(false);
  const pendingActionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const refresh = () => {
      const s = getAppSettings();
      setSettings(s);
      const mb = Math.max(0.1, (s.savedSpeedLimitKbps || 2048) / 1024);
      setLimitInputMb(mb % 1 === 0 ? String(mb) : mb.toFixed(1));
    };
    refresh();
    return subscribeAppSettings(refresh);
  }, []);

  const activeDownloads = useMemo(
    () =>
      downloads.filter(
        (d) =>
          d.status === Status.Downloading ||
          d.status === Status.Queued ||
          d.status === Status.Trying ||
          d.status === Status.Writing,
      ),
    [downloads],
  );

  const activeIdsKey = useMemo(
    () =>
      activeDownloads
        .map((d) => d.id)
        .sort((a, b) => a - b)
        .join(','),
    [activeDownloads],
  );

  useEffect(() => {
    const ids = activeIdsKey ? activeIdsKey.split(',').map(Number) : [];
    const activeSet = new Set(ids);
    for (const k of Array.from(speedsRef.current.keys())) {
      if (!activeSet.has(k)) speedsRef.current.delete(k);
    }

    const recompute = () => {
      let sum = 0;
      for (const v of speedsRef.current.values()) sum += v;
      setTotalSpeedKB(sum);
    };
    recompute();

    if (ids.length === 0) return undefined;

    const unlisteners = ids.map((id) =>
      listen<{ speed: number }>(`speed_and_remaining_${id}`, (ev) => {
        speedsRef.current.set(id, Math.max(0, ev.payload?.speed ?? 0));
        recompute();
      }),
    );

    return () => {
      for (const p of unlisteners) {
        void p.then((fn) => fn());
      }
    };
  }, [activeIdsKey]);

  const runPostAction = useCallback((action: PostDownloadAction, source: string) => {
    if (action === 'none') return;
    if (action === 'notify') {
      toast.success(`${source} completed`);
      return;
    }

    if (pendingActionTimerRef.current) {
      clearTimeout(pendingActionTimerRef.current);
      pendingActionTimerRef.current = null;
    }

    const verb =
      action === 'quit' ? 'Quitting danDown' : action === 'sleep' ? 'Sleeping PC' : 'Shutting down';
    const toastId = toast.warning(`${verb} in 15s`, {
      description: `${source} finished all active downloads.`,
      duration: 15_000,
      action: {
        label: 'Cancel',
        onClick: () => {
          if (pendingActionTimerRef.current) {
            clearTimeout(pendingActionTimerRef.current);
            pendingActionTimerRef.current = null;
          }
          toast.info('Post-download action cancelled');
        },
      },
    });

    pendingActionTimerRef.current = setTimeout(() => {
      pendingActionTimerRef.current = null;
      toast.dismiss(toastId);
      void invoke('execute_post_download_action', { action }).catch((err) => {
        toast.error(`Failed to run ${action}`, { description: String(err) });
      });
    }, 15_000);
  }, []);

  useEffect(() => {
    const onQueuePostAction = (ev: Event) => {
      const detail = (ev as CustomEvent<{ action: PostDownloadAction; source: string }>).detail;
      if (detail) runPostAction(detail.action, detail.source);
    };
    window.addEventListener(POST_ACTION_TRIGGER_EVENT, onQueuePostAction);
    return () => window.removeEventListener(POST_ACTION_TRIGGER_EVENT, onQueuePostAction);
  }, [runPostAction]);

  useEffect(() => {
    if (activeDownloads.length > 0) {
      hadActiveRef.current = true;
      return;
    }
    if (hadActiveRef.current) {
      hadActiveRef.current = false;
      if (settings.postDownloadAction !== 'none') {
        runPostAction(settings.postDownloadAction, 'All active downloads');
      }
    }
  }, [activeDownloads.length, runPostAction, settings.postDownloadAction]);

  const applySettingsPatch = (patch: Partial<AppSettings>) => {
    const next = { ...getAppSettings(), ...patch };
    saveAppSettings(next);
    setSettings(next);
    void syncSettingsToBridge(next);
  };

  const applySpeedCapMb = (mb: number | null) => {
    if (mb === null || mb <= 0) {
      applySettingsPatch({ speedLimitEnabled: false });
      toast.info('Speed limit set to Unlimited');
      return;
    }
    const kbps = Math.max(64, Math.round(mb * 1024));
    applySettingsPatch({
      savedSpeedLimitKbps: kbps,
      speedLimitEnabled: true,
    });
    toast.info(`Speed limit set to ${mb % 1 === 0 ? mb : mb.toFixed(1)} MB/s`);
  };

  const limitMbNum = (settings.savedSpeedLimitKbps || 2048) / 1024;
  const limitMbLabel = limitMbNum % 1 === 0 ? String(limitMbNum) : limitMbNum.toFixed(1);

  return (
    <footer className="border-border bg-background/95 sticky bottom-0 z-20 flex h-9 shrink-0 items-center justify-between gap-3 border-t px-6 text-xs backdrop-blur-sm">
      <div className="text-muted-foreground flex items-center gap-2 tabular-nums">
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            activeDownloads.length > 0 ? 'bg-blue-500' : 'bg-zinc-600'
          }`}
        />
        <span>
          {activeDownloads.length > 0
            ? `${activeDownloads.length} active · ${fmtSpeedKB(totalSpeedKB)}`
            : 'Idle'}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={`inline-flex h-6 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors outline-none ${
                settings.speedLimitEnabled
                  ? 'border-blue-500/40 bg-blue-500/15 text-blue-300'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
              }`}
              title="Configure global speed limit"
            >
              <Gauge className="h-3 w-3" />
              <span className="tabular-nums">
                {settings.speedLimitEnabled ? `${limitMbLabel} MB/s` : 'Unlimited'}
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44 text-xs">
            <DropdownMenuItem
              onClick={() => applySpeedCapMb(null)}
              className="flex items-center justify-between"
            >
              <span>Unlimited</span>
              {!settings.speedLimitEnabled && <Check className="h-3.5 w-3.5" />}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {SPEED_PRESETS_MB.map((mb) => {
              const isSelected = settings.speedLimitEnabled && Math.abs(limitMbNum - mb) < 0.05;
              return (
                <DropdownMenuItem
                  key={mb}
                  onClick={() => applySpeedCapMb(mb)}
                  className="flex items-center justify-between tabular-nums"
                >
                  <span>{mb} MB/s</span>
                  {isSelected && <Check className="h-3.5 w-3.5" />}
                </DropdownMenuItem>
              );
            })}
            <DropdownMenuSeparator />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const mb = Number.parseFloat(limitInputMb);
                if (Number.isFinite(mb) && mb > 0) applySpeedCapMb(mb);
              }}
              className="flex items-center gap-1.5 px-2 py-1"
            >
              <input
                type="number"
                step="0.5"
                min="0.1"
                value={limitInputMb}
                onChange={(e) => setLimitInputMb(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
                className="bg-input border-border text-foreground h-6 w-16 rounded border px-1.5 text-right text-[11px] tabular-nums outline-none"
              />
              <button
                type="submit"
                className="bg-secondary text-foreground hover:bg-secondary/80 h-6 flex-1 rounded px-1.5 text-[11px] font-medium"
              >
                Apply MB/s
              </button>
            </form>
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="border-border flex items-center gap-1 border-l pl-2">
          <Power className="text-muted-foreground h-3 w-3 shrink-0" />
          <span className="text-muted-foreground hidden text-[11px] sm:inline">When done</span>
          <Select
            value={settings.postDownloadAction}
            onValueChange={(v) =>
              applySettingsPatch({ postDownloadAction: v as PostDownloadAction })
            }
          >
            <SelectTrigger
              aria-label="Action when all downloads complete"
              className="!h-6 w-[108px] border-none bg-transparent px-1.5 text-[11px] shadow-none hover:bg-white/[0.06] focus-visible:ring-0"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" className="text-xs">
              <SelectItem value="none" className="text-xs">
                Do nothing
              </SelectItem>
              <SelectItem value="notify" className="text-xs">
                Notify
              </SelectItem>
              <SelectItem value="quit" className="text-xs">
                Quit app
              </SelectItem>
              <SelectItem value="sleep" className="text-xs">
                Sleep PC
              </SelectItem>
              <SelectItem value="shutdown" className="text-xs">
                Shut down PC
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
    </footer>
  );
}

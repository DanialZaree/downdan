'use client';

import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { Film, FolderOpen, KeyRound, Loader2, Music, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { getAppSettings, saveAppSettings } from '@/lib/app-settings';
import { assignDownloadsToQueue, type DownloadQueue } from '@/lib/queues';

interface VideoFormatOption {
  format_id: string;
  label: string;
  ext: string;
  filesize: number | null;
  is_audio_only: boolean;
}

interface VideoProbeInfo {
  title: string;
  uploader: string | null;
  duration: number | null;
  thumbnail: string | null;
  webpage_url: string;
  resolved_cookies_source?: string | null;
  resolved_extractor_args?: string | null;
  ffmpeg_available?: boolean;
  formats: VideoFormatOption[];
}

function fmtDuration(secs?: number | null): string {
  if (!secs || secs <= 0) return '';
  const total = Math.round(secs);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function fmtSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes >= 1024 * 1024 * 1024) return `~${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  return `~${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function VideoQualityDialog({
  open: isOpen,
  onOpenChange,
  url,
  queues,
  selectedQueueId,
  onFallbackDirectDownload,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  url: string;
  queues: DownloadQueue[];
  selectedQueueId?: string | null;
  onFallbackDirectDownload: (url: string) => Promise<void>;
}) {
  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<VideoProbeInfo | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [selectedFormatId, setSelectedFormatId] = useState('bv*+ba[ext=m4a]/bv*+ba/b');
  const [saveDir, setSaveDir] = useState('');
  const [targetQueueId, setTargetQueueId] = useState(selectedQueueId || '');
  const [cookiesBrowser, setCookiesBrowser] = useState('auto');
  const [cookiesFile, setCookiesFile] = useState('');
  const [probeTrigger, setProbeTrigger] = useState(0);
  const [installingFfmpeg, setInstallingFfmpeg] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen || !url) return;
    const settings = getAppSettings();
    setSaveDir(settings.defaultDownloadDir || '');
    setTargetQueueId(selectedQueueId || '');
    setCookiesBrowser(settings.ytdlpCookiesBrowser || 'auto');
    setCookiesFile(settings.ytdlpCookiesFile || '');
    setProbe(null);
    setProbeError(null);
    setProbing(true);

    const activeBrowser = settings.ytdlpCookiesBrowser || 'auto';
    const activeFile = activeBrowser === 'file' ? settings.ytdlpCookiesFile || '' : '';

    invoke<VideoProbeInfo>('probe_video_formats', {
      url,
      customPath: settings.ytdlpPath || null,
      cookiesBrowser: activeBrowser,
      cookiesFile: activeFile || null,
    })
      .then((res) => {
        setProbe(res);
        if (res.formats.length > 0) {
          setSelectedFormatId(res.formats[0].format_id);
        }
      })
      .catch((err) => {
        setProbeError(String(err));
      })
      .finally(() => setProbing(false));
  }, [isOpen, url, selectedQueueId, probeTrigger]);

  const handleCookieSourceChange = (nextSource: string) => {
    setCookiesBrowser(nextSource);
    const cur = getAppSettings();
    saveAppSettings({ ...cur, ytdlpCookiesBrowser: nextSource });
    if (nextSource !== 'file') {
      setProbeTrigger((n) => n + 1);
    }
  };

  const handleBrowseCookiesFile = async () => {
    try {
      const picked = await open({
        directory: false,
        multiple: false,
        title: 'Select cookies.txt (Netscape format)',
        filters: [{ name: 'Cookies file', extensions: ['txt'] }],
      });
      if (typeof picked === 'string') {
        setCookiesFile(picked);
        setCookiesBrowser('file');
        const cur = getAppSettings();
        saveAppSettings({ ...cur, ytdlpCookiesBrowser: 'file', ytdlpCookiesFile: picked });
        setProbeTrigger((n) => n + 1);
      }
    } catch {
      // ignore cancel
    }
  };

  const handleBrowseFolder = async () => {
    try {
      const picked = await open({ directory: true, multiple: false, title: 'Select Save Folder' });
      if (typeof picked === 'string') setSaveDir(picked);
    } catch {
      // ignore cancel
    }
  };

  const handleInstallFfmpeg = async () => {
    setInstallingFfmpeg(true);
    try {
      await invoke<string>('install_ffmpeg');
      toast.success('FFmpeg installed — reloading HD formats');
      setProbeTrigger((n) => n + 1);
    } catch (err) {
      toast.error('FFmpeg install failed', { description: String(err) });
    } finally {
      setInstallingFfmpeg(false);
    }
  };

  const handleDownload = async () => {
    const settings = getAppSettings();
    let effectiveBrowser = cookiesBrowser;
    let effectiveFile = cookiesBrowser === 'file' ? cookiesFile : '';
    const resolved = probe?.resolved_cookies_source || '';
    if (resolved.startsWith('browser:')) {
      effectiveBrowser = resolved.slice('browser:'.length);
    } else if (resolved.startsWith('file:')) {
      effectiveFile = resolved.slice('file:'.length);
    }

    const selectedFormat = probe?.formats.find((f) => f.format_id === selectedFormatId);
    setSubmitting(true);
    try {
      const downloadId = await invoke<number>('download_video_with_ytdlp', {
        url: probe?.webpage_url || url,
        formatId: selectedFormatId,
        title: probe?.title || null,
        saveDir: saveDir || null,
        customPath: settings.ytdlpPath || null,
        cookiesBrowser: effectiveBrowser || null,
        cookiesFile: effectiveFile || null,
        extractorArgs: probe?.resolved_extractor_args || null,
        estimatedSize: selectedFormat?.filesize ?? null,
      });
      if (targetQueueId && typeof downloadId === 'number') {
        assignDownloadsToQueue(targetQueueId, [downloadId]);
      }
      toast.success(`Started video download${probe?.title ? `: ${probe.title}` : ''}`);
      onOpenChange(false);
    } catch (err) {
      toast.error('Video download failed', { description: String(err) });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-card max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm font-semibold">
            <Film className="h-4 w-4" />
            <span>Video Download Options</span>
          </DialogTitle>
          <DialogDescription className="text-muted-foreground truncate text-xs">
            {url}
          </DialogDescription>
        </DialogHeader>

        {probing ? (
          <div className="text-muted-foreground flex flex-col items-center justify-center gap-2 py-10 text-xs">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span>Inspecting available video and audio qualities via yt-dlp…</span>
          </div>
        ) : probeError ? (
          <div className="space-y-3 py-2">
            <div className="border-border bg-background rounded-lg border p-3 text-xs leading-relaxed text-amber-300">
              {probeError}
            </div>

            <div className="space-y-1.5">
              <div className="text-muted-foreground flex items-center gap-1.5 text-[11px]">
                <KeyRound className="h-3 w-3" />
                <span>Browser cookies</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Select value={cookiesBrowser} onValueChange={handleCookieSourceChange}>
                  <SelectTrigger className="!h-8 flex-1 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Auto</SelectItem>
                    <SelectItem value="firefox">Firefox</SelectItem>
                    <SelectItem value="edge">Microsoft Edge</SelectItem>
                    <SelectItem value="brave">Brave</SelectItem>
                    <SelectItem value="chrome">Google Chrome</SelectItem>
                    <SelectItem value="file">Cookies.txt file…</SelectItem>
                    <SelectItem value="none">None</SelectItem>
                  </SelectContent>
                </Select>
                {cookiesBrowser === 'file' && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1 px-2.5 text-xs"
                    onClick={handleBrowseCookiesFile}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    {cookiesFile ? 'Change…' : 'Browse…'}
                  </Button>
                )}
              </div>
              {cookiesBrowser === 'file' && cookiesFile && (
                <p
                  className="text-muted-foreground truncate font-mono text-[10px]"
                  title={cookiesFile}
                >
                  {cookiesFile}
                </p>
              )}
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  onOpenChange(false);
                  void onFallbackDirectDownload(url);
                }}
              >
                Download URL directly
              </Button>
              <Button
                type="button"
                size="sm"
                className="gap-1.5 bg-white text-black hover:bg-zinc-200"
                onClick={() => setProbeTrigger((n) => n + 1)}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry
              </Button>
            </DialogFooter>
          </div>
        ) : probe ? (
          <div className="space-y-4">
            <div className="border-border bg-background flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-foreground truncate text-xs font-medium">{probe.title}</div>
                <div className="text-muted-foreground mt-0.5 text-[11px]">
                  {[probe.uploader, fmtDuration(probe.duration)].filter(Boolean).join(' · ') ||
                    'Ready to download'}
                </div>
              </div>
              <Select value={cookiesBrowser} onValueChange={handleCookieSourceChange}>
                <SelectTrigger
                  className="!h-7 w-auto min-w-28 text-[11px]"
                  title="Cookie session source"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Auto</SelectItem>
                  <SelectItem value="firefox">Firefox</SelectItem>
                  <SelectItem value="edge">Microsoft Edge</SelectItem>
                  <SelectItem value="brave">Brave</SelectItem>
                  <SelectItem value="chrome">Google Chrome</SelectItem>
                  <SelectItem value="file">Cookies.txt file…</SelectItem>
                  <SelectItem value="none">No cookies</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {probe.ffmpeg_available === false && (
              <div className="border-border bg-background/70 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs">
                <span className="text-muted-foreground">
                  FFmpeg needed for 1080p/4K video+audio merging
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 shrink-0 gap-1.5 px-2.5 text-[11px]"
                  disabled={installingFfmpeg}
                  onClick={handleInstallFfmpeg}
                >
                  {installingFfmpeg && <Loader2 className="h-3 w-3 animate-spin" />}
                  {installingFfmpeg ? 'Installing…' : 'Install FFmpeg'}
                </Button>
              </div>
            )}

            <div className="max-h-52 space-y-1.5 overflow-y-auto pr-0.5">
              {probe.formats.map((fmt) => {
                const active = fmt.format_id === selectedFormatId;
                return (
                  <button
                    key={fmt.format_id}
                    type="button"
                    onClick={() => setSelectedFormatId(fmt.format_id)}
                    className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                      active
                        ? 'border-white/40 bg-white/[0.08] text-white'
                        : 'border-border bg-background text-muted-foreground hover:border-white/20 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2 font-medium">
                      {fmt.is_audio_only ? (
                        <Music className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <Film className="h-3.5 w-3.5 shrink-0" />
                      )}
                      {fmt.label}
                    </span>
                    <span className="text-[11px] tabular-nums opacity-80">
                      {[fmt.ext.toUpperCase(), fmtSize(fmt.filesize)].filter(Boolean).join(' · ')}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <div className="text-muted-foreground mb-1 text-[11px]">Save folder</div>
                <div className="flex items-center gap-1.5">
                  <Input
                    value={saveDir}
                    onChange={(e) => setSaveDir(e.target.value)}
                    placeholder="Default Downloads folder"
                    className="bg-input border-border text-foreground placeholder:text-muted-foreground/70 h-8 min-w-0 flex-1 rounded-md border px-2.5 text-xs shadow-none focus-visible:ring-0"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 px-2"
                    onClick={handleBrowseFolder}
                    title="Browse folder"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>

              <div>
                <div className="text-muted-foreground mb-1 text-[11px]">Queue</div>
                <Select
                  value={targetQueueId || '__none__'}
                  onValueChange={(v) => setTargetQueueId(v === '__none__' ? '' : v)}
                >
                  <SelectTrigger className="!h-8 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">None (All Downloads)</SelectItem>
                    {queues.map((q) => (
                      <SelectItem key={q.id} value={q.id}>
                        {q.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={submitting}
                onClick={handleDownload}
                className="bg-white text-black hover:bg-zinc-200"
              >
                {submitting ? 'Starting…' : 'Start Video Download'}
              </Button>
            </DialogFooter>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

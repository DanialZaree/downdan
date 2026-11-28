'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { DownloadIcon, FileUp, Link2, ListPlus, SlidersHorizontal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getAppSettings, looksLikeDownloadableUrl } from '@/lib/app-settings';
import { cn } from '@/lib/utils';
import { urlFormSchema } from '@/lib/validation';

import { BatchImportDialog } from './batch-import-dialog';
import { Form, FormControl, FormField, FormItem } from './ui/form';
import { Loading } from './ui/loading';

import type React from 'react';
import type { z } from 'zod';

interface DownloadBarProps {
  setIsModalOpen: (open: boolean) => void;
  url: string;
  setUrl: (url: string) => void;
}

type UrlFormData = z.infer<typeof urlFormSchema>;

export default function DownloadBar({ setIsModalOpen, setUrl, url }: DownloadBarProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const lastCapturedClipboard = useRef<string>('');

  const form = useForm<UrlFormData>({
    resolver: zodResolver(urlFormSchema),
    defaultValues: { url },
    mode: 'onChange',
  });

  useEffect(() => {
    if (form.getValues('url') !== url) {
      form.setValue('url', url, { shouldValidate: false });
    }
  }, [form, url]);

  useEffect(() => {
    const checkClipboard = async () => {
      const settings = getAppSettings();
      if (!settings.clipboardMonitor || form.getValues('url').trim()) {
        return;
      }
      try {
        const clip = (await navigator.clipboard.readText())?.trim();
        if (!clip || clip === lastCapturedClipboard.current) {
          return;
        }
        if (looksLikeDownloadableUrl(clip)) {
          lastCapturedClipboard.current = clip;
          setUrl(clip);
          form.setValue('url', clip, { shouldValidate: true });
          toast.info('Download link detected from clipboard');
        }
      } catch {
        // Clipboard permission unavailable when unfocused; ignore quietly.
      }
    };

    window.addEventListener('focus', checkClipboard);
    return () => window.removeEventListener('focus', checkClipboard);
  }, [form, setUrl]);

  const urlError = form.formState.errors.url;
  const hasUrl = url.trim().length > 0;

  const handleSubmit = async (value: z.infer<typeof urlFormSchema>) => {
    if (!value.url.trim()) {
      return;
    }

    const defaults = getAppSettings();
    setIsLoading(true);
    try {
      await invoke('add_new_download', {
        url: value.url.trim(),
        options: {
          chunk_count: defaults.chunkCount,
          max_retries: defaults.maxRetries,
          backoff_factor: defaults.backoffFactor,
          timeout_secs: defaults.timeoutSecs,
          engine: defaults.defaultEngine,
          aria2_path: defaults.aria2Path || undefined,
          ...(defaults.defaultDownloadDir ? { file_path: defaults.defaultDownloadDir } : {}),
        },
      });
      form.setValue('url', '');
      setUrl('');
    } catch (error) {
      toast.error(`${error}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleImportFile = async () => {
    try {
      const selected = await open({
        directory: false,
        multiple: true,
        title: 'Import .torrent or URL list (.txt)',
        filters: [{ name: 'Torrents & URL Lists', extensions: ['torrent', 'txt', 'lst', 'urls'] }],
      });
      const paths = Array.isArray(selected) ? selected : selected ? [selected] : [];
      if (paths.length === 0) {
        return;
      }
      const count = await invoke<number>('import_dropped_files', { paths });
      if (count > 0) {
        toast.success(`Queued ${count} download${count === 1 ? '' : 's'}`);
      } else {
        toast.info('No downloadable links found in selected file');
      }
    } catch (err) {
      toast.error('Failed to import file', { description: String(err) });
    }
  };

  const handleUrlFieldChange = (ev: React.ChangeEvent<HTMLInputElement>) => {
    if (urlError) {
      form.clearErrors('url');
    }
    setUrl(ev.target.value);
    form.setValue('url', ev.target.value, { shouldValidate: false });
  };

  return (
    <>
      <BatchImportDialog open={batchOpen} onOpenChange={setBatchOpen} />

      <div
        className={cn(
          'bg-card border-border flex h-10 items-center gap-1.5 rounded-lg border px-3 transition-colors focus-within:border-white/20',
          {
            'border-red-500/40 focus-within:border-red-500/60': urlError,
          },
        )}
      >
        <Link2 className="text-muted-foreground h-4 w-4 shrink-0" />

        <Form {...form}>
          <form
            className="flex min-w-0 flex-1 items-center gap-1.5"
            onSubmit={form.handleSubmit(handleSubmit, (errors) => {
              if (errors.url?.message) {
                toast.error(errors.url.message);
              }
            })}
          >
            <FormField
              control={form.control}
              name="url"
              render={({ field }) => (
                <FormItem className="min-w-0 flex-1">
                  <FormControl>
                    <Input
                      inputMode="url"
                      placeholder="Paste download URL, .m3u8 stream, or magnet link…"
                      {...field}
                      onChange={handleUrlFieldChange}
                      className="placeholder:text-muted-foreground/75 h-9 w-full border-none !bg-transparent px-1.5 text-[13px] shadow-none focus-visible:ring-0"
                    />
                  </FormControl>
                </FormItem>
              )}
            />
            {hasUrl && (
              <Button
                type="submit"
                size="sm"
                disabled={isLoading}
                className="h-7 shrink-0 rounded-md px-2.5 text-xs font-medium"
                title="Download now"
                aria-label="Download now"
              >
                {isLoading ? (
                  <Loading className="h-3.5 w-3.5" />
                ) : (
                  <>
                    <DownloadIcon className="mr-1 h-3.5 w-3.5" />
                    Add
                  </>
                )}
              </Button>
            )}
          </form>
        </Form>

        <div className="bg-border mx-0.5 h-4 w-px shrink-0" />

        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            type="button"
            onClick={handleImportFile}
            variant="ghost"
            className="text-muted-foreground hover:text-foreground h-7 w-7 p-0"
            title="Import .torrent or .txt URL list"
            aria-label="Import .torrent or .txt URL list"
          >
            <FileUp className="h-3.5 w-3.5" />
          </Button>

          <Button
            type="button"
            onClick={() => setBatchOpen(true)}
            variant="ghost"
            className="text-muted-foreground hover:text-foreground h-7 w-7 p-0"
            title="Batch URL import"
            aria-label="Batch URL import"
          >
            <ListPlus className="h-3.5 w-3.5" />
          </Button>

          <Button
            type="button"
            onClick={() => setIsModalOpen(true)}
            variant="ghost"
            className="text-muted-foreground hover:text-foreground h-7 w-7 p-0"
            title="Advanced download options"
            aria-label="Advanced download options"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </>
  );
}

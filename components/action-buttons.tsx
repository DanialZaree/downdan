'use client';

import { invoke } from '@tauri-apps/api/core';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { Folder, Link2, Pause, Play, RotateCw, X } from 'lucide-react';
import { useCallback, useState } from 'react';

import { RemoveDownloadDialog } from './confirm-modal';
import { useDownloads } from './download-context';
import { RefreshUrlDialog } from './refresh-url-dialog';
import { Status } from './types';
import { Button } from './ui/button';

const buttonClassName =
  'h-7 w-7 p-0 text-muted-foreground hover:text-foreground hover:bg-white/[0.06] rounded-md transition-colors';

interface ActionButtonsProps {
  status: Status;
  downloadId: number;
  url: string;
  filePath: string;
  filename: string;
  fileExist: boolean;
}

export default function ActionButtons({
  status,
  downloadId,
  url,
  filePath,
  fileExist,
  filename,
}: ActionButtonsProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [refreshOpen, setRefreshOpen] = useState(false);
  const { removeDownload } = useDownloads();

  const isResumeDisabled = status === Status.Writing;
  const canToggle = status !== Status.Completed && status !== Status.Failed;
  const canRemove = status !== Status.Downloading && status !== Status.Writing;
  const canReveal = status === Status.Completed && fileExist;
  const canRetry = status === Status.Failed;
  const canRefreshUrl = status === Status.Paused || status === Status.Failed;

  const handleToggleDownload = useCallback(async () => {
    if (status === Status.Paused || status === Status.Failed) {
      await invoke('resume_download', { id: downloadId });
    } else {
      await invoke('pause_download', { id: downloadId });
    }
  }, [status, downloadId]);

  const handleRemoveConfirmed = useCallback(
    async (removeFile?: boolean) => {
      await removeDownload(downloadId, !!removeFile);
      setConfirmOpen(false);
    },
    [removeDownload, downloadId],
  );

  const handleOpenFile = useCallback(async () => {
    try {
      await revealItemInDir(filePath);
    } catch (e) {
      console.error('Failed to reveal in folder:', e);
    }
  }, [filePath]);

  return (
    <>
      <RemoveDownloadDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onConfirm={handleRemoveConfirmed}
        filename={filename}
        fileExist={fileExist}
      />

      <RefreshUrlDialog
        open={refreshOpen}
        onOpenChange={setRefreshOpen}
        downloadId={downloadId}
        currentUrl={url}
        filename={filename}
      />

      <div className="flex shrink-0 items-center gap-1">
        {canToggle && (
          <Button
            onClick={handleToggleDownload}
            variant="ghost"
            size="sm"
            className={buttonClassName}
            disabled={isResumeDisabled}
            aria-label={status === Status.Paused ? 'Resume' : 'Pause'}
            title={status === Status.Paused ? 'Resume' : 'Pause'}
          >
            {status === Status.Paused ? (
              <Play className="h-3.5 w-3.5" />
            ) : (
              <Pause className="h-3.5 w-3.5" />
            )}
          </Button>
        )}

        {canRetry && (
          <Button
            onClick={handleToggleDownload}
            variant="ghost"
            size="sm"
            className={buttonClassName}
            aria-label="Retry"
            title="Retry"
          >
            <RotateCw className="h-3.5 w-3.5" />
          </Button>
        )}

        {canRefreshUrl && (
          <Button
            onClick={() => setRefreshOpen(true)}
            variant="ghost"
            size="sm"
            className={buttonClassName}
            aria-label="Refresh expired URL"
            title="Refresh expired URL"
          >
            <Link2 className="h-3.5 w-3.5" />
          </Button>
        )}

        {canReveal && (
          <Button
            onClick={handleOpenFile}
            variant="ghost"
            size="sm"
            className={buttonClassName}
            aria-label="Show in folder"
            title="Show in folder"
          >
            <Folder className="h-3.5 w-3.5" />
          </Button>
        )}

        {canRemove && (
          <Button
            onClick={() => setConfirmOpen(true)}
            variant="ghost"
            size="sm"
            className={`${buttonClassName} hover:bg-red-500/10 hover:text-red-400`}
            aria-label="Remove"
            title="Remove"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
    </>
  );
}

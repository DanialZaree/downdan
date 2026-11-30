'use client';

import { memo, useState } from 'react';

import ActionButtons from './action-buttons';
import { FileIcon } from './file-icon';
import StatusAndSpeed from './status-and-speed';
import { Status } from './types';
import { Checkbox } from './ui/checkbox';

import type { DownloadType } from './types';

function DownloadItem({
  download,
  selected = false,
  onToggleSelect,
  queueId,
  canMoveUp,
  canMoveDown,
}: {
  download: DownloadType;
  selected?: boolean;
  selectionMode?: boolean;
  onToggleSelect?: (id: number, shiftKey: boolean) => void;
  queueId?: string | null;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const isDone = download.status === Status.Completed;
  const sizeLabel =
    download.total_bytes > 0
      ? `${(download.total_bytes / (1024 * 1024)).toFixed(1)} MB`
      : download.downloaded_bytes > 0
        ? `${(download.downloaded_bytes / (1024 * 1024)).toFixed(1)} MB`
        : 'Unknown size';

  const showCheckbox = selected;

  return (
    <div
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuOpen(true);
      }}
      className={`group bg-card rounded-xl border px-4 py-3 transition-colors ${
        selected ? 'border-white/30 bg-white/[0.04]' : 'border-border hover:border-white/[0.12]'
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {onToggleSelect && (
            <div
              className={
                showCheckbox
                  ? 'flex w-4 shrink-0 items-center opacity-100 transition-all duration-150'
                  : 'pointer-events-none -mr-3 flex w-0 shrink-0 items-center overflow-hidden opacity-0 transition-all duration-150 group-hover:pointer-events-auto group-hover:mr-0 group-hover:w-4 group-hover:opacity-100'
              }
            >
              <Checkbox
                checked={selected}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleSelect(download.id, e.shiftKey);
                  (e.currentTarget as HTMLButtonElement).blur();
                }}
                aria-label={`Select ${download.file_name}`}
              />
            </div>
          )}
          <div className="text-muted-foreground grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-white/[0.05] bg-white/[0.03]">
            <FileIcon extension={download.extension} />
          </div>
          <div className="min-w-0 flex-1">
            <h3
              className="text-foreground truncate text-[13.5px] leading-snug font-medium"
              title={download.file_name}
            >
              {download.file_name}
            </h3>
            {isDone && (
              <p className="text-muted-foreground mt-0.5 flex items-center gap-1.5 text-xs tabular-nums">
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Completed · {sizeLabel}
              </p>
            )}
          </div>
        </div>

        <ActionButtons
          fileExist={download.file_exist}
          filePath={download.file_path}
          downloadId={download.id}
          url={download.url}
          status={download.status}
          filename={download.file_name}
          queueId={queueId}
          canMoveUp={canMoveUp}
          canMoveDown={canMoveDown}
          menuOpen={menuOpen}
          onMenuOpenChange={setMenuOpen}
        />
      </div>

      {!isDone && (
        <div className="mt-2.5">
          <StatusAndSpeed
            errorMessage={download.error_message}
            id={download.id}
            totalBytes={download.total_bytes}
            downloadedBytes={download.downloaded_bytes}
            status={download.status}
          />
        </div>
      )}
    </div>
  );
}

export default memo(DownloadItem);

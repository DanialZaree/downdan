'use client';

import { FileIcon, Layers, Plus, Settings as SettingsIcon, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar';
import { getAppSettings } from '@/lib/app-settings';
import { createQueue, deleteQueue } from '@/lib/queues';
import { checkForAppUpdates, UPDATE_STATUS_EVENT, type UpdateCheckResult } from '@/lib/updater';
import { cn } from '@/lib/utils';
import { iconForMime, labelForMime } from '@/utils/mime-utils';

import { useDownloads } from './download-context';

export default function AppSidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const {
    downloads,
    queues,
    selectedMimeType,
    selectedQueueId,
    setSelectedMimeType,
    setSelectedQueueId,
  } = useDownloads();
  const [bridgeOnline, setBridgeOnline] = useState<boolean | null>(null);
  const [updateAvailableVersion, setUpdateAvailableVersion] = useState<string | null>(null);
  const [creatingQueue, setCreatingQueue] = useState(false);
  const [newQueueName, setNewQueueName] = useState('');
  const newQueueInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    const checkBridge = () => {
      fetch('http://127.0.0.1:17890/ping')
        .then((res) => {
          if (active) setBridgeOnline(res.ok);
        })
        .catch(() => {
          if (active) setBridgeOnline(false);
        });
    };
    checkBridge();
    const timer = setInterval(checkBridge, 10_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (getAppSettings().autoCheckUpdates) {
      checkForAppUpdates()
        .then((res) => {
          if (active) {
            setUpdateAvailableVersion(res.hasUpdate ? res.latestVersion : null);
          }
        })
        .catch(() => {});
    }

    const onUpdateStatus = (ev: Event) => {
      const detail = (ev as CustomEvent<UpdateCheckResult>).detail;
      if (detail) {
        setUpdateAvailableVersion(detail.hasUpdate ? detail.latestVersion : null);
      }
    };

    window.addEventListener(UPDATE_STATUS_EVENT, onUpdateStatus);
    return () => {
      active = false;
      window.removeEventListener(UPDATE_STATUS_EVENT, onUpdateStatus);
    };
  }, []);

  useEffect(() => {
    if (creatingQueue) {
      newQueueInputRef.current?.focus();
    }
  }, [creatingQueue]);

  const existingDownloadIds = useMemo(() => new Set(downloads.map((d) => d.id)), [downloads]);

  const mimeCounts = downloads.reduce(
    (acc, d) => {
      const mime = (d.content_type || 'application/octet-stream').toLowerCase();
      acc[mime] = (acc[mime] || 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );

  const grouped = Object.entries(mimeCounts).reduce(
    (acc, [mime, count]) => {
      const label = labelForMime(mime);
      if (!acc[label]) acc[label] = { count: 0, mimeTypes: [] as string[] };
      acc[label].count += count;
      acc[label].mimeTypes.push(mime);
      return acc;
    },
    {} as Record<string, { count: number; mimeTypes: string[] }>,
  );

  const categories = Object.entries(grouped).sort((a, b) => {
    if (b[1].count !== a[1].count) return b[1].count - a[1].count;
    return a[0].localeCompare(b[0]);
  });

  const total = downloads.length;
  const isFiltered = selectedMimeType !== null || selectedQueueId !== null;

  const goHomeThen = (fn?: () => void) => {
    if (pathname !== '/') router.push('/');
    fn?.();
  };

  const commitNewQueue = () => {
    const trimmed = newQueueName.trim();
    if (trimmed) {
      const created = createQueue(trimmed);
      goHomeThen(() => setSelectedQueueId(created.id));
    }
    setNewQueueName('');
    setCreatingQueue(false);
  };

  return (
    <Sidebar className="border-none">
      <SidebarContent className="flex flex-col px-2">
        <SidebarGroup className="pt-10 pb-1">
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  isActive={pathname === '/' && !isFiltered}
                  onClick={() =>
                    goHomeThen(() => {
                      setSelectedMimeType(null);
                      setSelectedQueueId(null);
                    })
                  }
                  className="h-[34px] w-full justify-between rounded-lg px-2.5 text-[13px]"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <FileIcon className="h-4 w-4 shrink-0" />
                    <span className="truncate font-medium">All Downloads</span>

                    {isFiltered && (
                      <span
                        role="button"
                        tabIndex={0}
                        onClick={(e) => {
                          e.stopPropagation();
                          goHomeThen(() => {
                            setSelectedMimeType(null);
                            setSelectedQueueId(null);
                          });
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            e.stopPropagation();
                            goHomeThen(() => {
                              setSelectedMimeType(null);
                              setSelectedQueueId(null);
                            });
                          }
                        }}
                        className="text-muted-foreground hover:text-foreground ml-1 inline-flex items-center gap-1 text-xs"
                        title="Clear filter"
                        aria-label="Clear filter"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                        Clear
                      </span>
                    )}
                  </div>

                  <span className="text-muted-foreground ml-2 text-xs tabular-nums">{total}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup className="py-1">
          <div className="flex items-center justify-between px-2.5 py-1">
            <span className="text-muted-foreground/80 text-[11px] font-medium">Queues</span>
            <button
              type="button"
              onClick={() => setCreatingQueue((prev) => !prev)}
              className="text-muted-foreground hover:text-foreground inline-flex h-5 w-5 items-center justify-center rounded transition-colors hover:bg-white/[0.06]"
              title="Create new queue"
              aria-label="Create new queue"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          <SidebarGroupContent>
            {creatingQueue && (
              <div className="px-1 pb-1.5">
                <input
                  ref={newQueueInputRef}
                  type="text"
                  value={newQueueName}
                  onChange={(e) => setNewQueueName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitNewQueue();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setNewQueueName('');
                      setCreatingQueue(false);
                    }
                  }}
                  onBlur={commitNewQueue}
                  placeholder="Queue name…"
                  className="bg-input border-border text-foreground placeholder:text-muted-foreground/70 h-8 w-full rounded-lg border px-2.5 text-xs outline-none focus:border-white/25"
                />
              </div>
            )}

            <SidebarMenu>
              {queues.map((queue) => {
                const count = queue.downloadIds.filter((id) => existingDownloadIds.has(id)).length;
                const isSelected = pathname === '/' && selectedQueueId === queue.id;
                return (
                  <SidebarMenuItem key={queue.id}>
                    <SidebarMenuButton
                      isActive={isSelected}
                      onClick={() =>
                        goHomeThen(() => setSelectedQueueId(isSelected ? null : queue.id))
                      }
                      className="group h-[34px] w-full justify-between rounded-lg px-2.5 text-[13px]"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <Layers className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{queue.name}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="text-muted-foreground text-xs tabular-nums">{count}</span>
                        <span
                          role="button"
                          tabIndex={0}
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteQueue(queue.id);
                            if (selectedQueueId === queue.id) setSelectedQueueId(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              e.stopPropagation();
                              deleteQueue(queue.id);
                              if (selectedQueueId === queue.id) setSelectedQueueId(null);
                            }
                          }}
                          className="text-muted-foreground hover:text-foreground hidden h-4 w-4 items-center justify-center rounded group-hover:inline-flex hover:bg-white/[0.08]"
                          title="Delete queue"
                          aria-label={`Delete ${queue.name}`}
                        >
                          <X className="h-3 w-3" />
                        </span>
                      </div>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}

              {queues.length === 0 && !creatingQueue && (
                <SidebarMenuItem>
                  <button
                    type="button"
                    onClick={() => setCreatingQueue(true)}
                    className="text-muted-foreground hover:text-foreground flex h-[30px] w-full items-center gap-2 rounded-lg px-2.5 text-xs transition-colors hover:bg-white/[0.04]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>New queue</span>
                  </button>
                </SidebarMenuItem>
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {!!total && (
          <SidebarGroup className="py-1">
            <SidebarGroupLabel className="text-muted-foreground/80 px-2.5 text-[11px] font-medium">
              File Types
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {categories.map(([label, { count, mimeTypes }]) => {
                  const isSelected =
                    selectedQueueId === null && mimeTypes.some((mime) => selectedMimeType === mime);
                  const primaryMime = mimeTypes[0];

                  return (
                    <SidebarMenuItem key={label}>
                      <SidebarMenuButton
                        isActive={pathname === '/' && isSelected}
                        onClick={() =>
                          goHomeThen(() => setSelectedMimeType(isSelected ? null : primaryMime))
                        }
                        className={cn(
                          'h-[34px] w-full justify-between rounded-lg px-2.5 text-[13px]',
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          {iconForMime(primaryMime)}
                          <span className="truncate">{label}</span>
                        </div>
                        <span className="text-muted-foreground ml-2 text-xs tabular-nums">
                          {count}
                        </span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}

        <SidebarGroup className="border-border/60 mt-auto border-t pt-2 pb-2">
          <SidebarGroupContent>
            {updateAvailableVersion && (
              <Link
                href="/settings"
                className="mb-1 flex h-8 items-center justify-between rounded-lg border border-blue-500/20 bg-blue-500/10 px-2.5 text-xs font-medium text-blue-400 transition-colors hover:bg-blue-500/15"
              >
                <span>Update available</span>
                <span className="tabular-nums">v{updateAvailableVersion}</span>
              </Link>
            )}
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={pathname.startsWith('/settings')}
                  className="h-[34px] w-full justify-between rounded-lg px-2.5 text-[13px]"
                >
                  <Link href="/settings">
                    <div className="flex items-center gap-2">
                      <SettingsIcon className="h-4 w-4 shrink-0" />
                      <span className="font-medium">Settings</span>
                    </div>
                    <span
                      className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        bridgeOnline === true
                          ? 'bg-emerald-400'
                          : bridgeOnline === false
                            ? 'bg-amber-400/80'
                            : 'bg-muted-foreground/40',
                      )}
                      title={
                        bridgeOnline === true
                          ? 'Extension bridge connected'
                          : bridgeOnline === false
                            ? 'Extension bridge offline'
                            : 'Checking bridge'
                      }
                    />
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}

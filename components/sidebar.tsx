'use client';

import { FileIcon, Settings as SettingsIcon, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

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
import { checkForAppUpdates, UPDATE_STATUS_EVENT, type UpdateCheckResult } from '@/lib/updater';
import { cn } from '@/lib/utils';
import { iconForMime, labelForMime } from '@/utils/mime-utils';

import { useDownloads } from './download-context';

export default function AppSidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { downloads, selectedMimeType, setSelectedMimeType } = useDownloads();
  const [bridgeOnline, setBridgeOnline] = useState<boolean | null>(null);
  const [updateAvailableVersion, setUpdateAvailableVersion] = useState<string | null>(null);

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
  const isFiltered = selectedMimeType !== null;

  const goHomeThen = (fn?: () => void) => {
    if (pathname !== '/') router.push('/');
    fn?.();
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
                  onClick={() => goHomeThen(() => setSelectedMimeType(null))}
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
                          goHomeThen(() => setSelectedMimeType(null));
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            e.stopPropagation();
                            goHomeThen(() => setSelectedMimeType(null));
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

        {!!total && (
          <SidebarGroup className="py-1">
            <SidebarGroupLabel className="text-muted-foreground/80 px-2.5 text-[11px] font-medium">
              File Types
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {categories.map(([label, { count, mimeTypes }]) => {
                  const isSelected = mimeTypes.some((mime) => selectedMimeType === mime);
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

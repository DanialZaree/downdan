import { Download } from 'lucide-react';

export function EmptyDownloadsIntro() {
  return (
    <div className="flex flex-col items-center py-20 text-center">
      <div className="bg-card border-border text-muted-foreground grid h-11 w-11 place-items-center rounded-xl border">
        <Download className="h-5 w-5" />
      </div>
      <h3 className="text-foreground mt-3 text-sm font-medium">No downloads yet</h3>
      <p className="text-muted-foreground mt-1 max-w-xs text-xs leading-relaxed">
        Paste a URL above or drop a .torrent or .txt link list anywhere in this window.
      </p>
    </div>
  );
}

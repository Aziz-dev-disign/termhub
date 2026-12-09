import { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, Sparkles, Trash2, Upload } from 'lucide-react';
import { DEFAULT_TERMINAL_ART_GALLERY } from '@termhub/shared/constants';

import { Button } from '@renderer/components/ui/button';
import { IconButton } from '@renderer/components/ui/icon-button';
import { Panel, PanelContent, PanelHeader } from '@renderer/components/ui/panel';
import { errorMessage } from '@renderer/lib/app-error';
import { cn } from '@renderer/lib/utils';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import { useTerminalArtStore } from '@renderer/stores/terminal-art-store';

const ACCEPT = 'image/png,image/jpeg,image/webp';
const EXTENSION_BY_MIME: Record<string, 'png' | 'jpeg' | 'webp'> = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/webp': 'webp',
};

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      // "data:<mime>;base64,<data>" — only the payload is sent to Main.
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Settings → Appearance → Terminal Art (Phase 12, v1 reduced scope): global
 * on/off switch, default gallery, imported images, import button. ASCII
 * Classic is the only rendering mode in this v1; the result is shown only on
 * the workspace's idle screen (see TerminalArtBackdrop), never behind an
 * active session.
 */
const PREVIEW_COLUMNS = 56;

export function TerminalArtSettings() {
  const preferences = useTerminalArtStore((s) => s.preferences);
  const images = useTerminalArtStore((s) => s.images);
  const rendered = useTerminalArtStore((s) => s.rendered);
  const error = useTerminalArtStore((s) => s.error);
  const load = useTerminalArtStore((s) => s.load);
  const setEnabled = useTerminalArtStore((s) => s.setEnabled);
  const selectImage = useTerminalArtStore((s) => s.selectImage);
  const importImage = useTerminalArtStore((s) => s.importImage);
  const deleteImage = useTerminalArtStore((s) => s.deleteImage);
  const fetchRendered = useTerminalArtStore((s) => s.fetchRendered);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const m = useMessages();
  const t = m.settings.terminalArt;
  const language = useLanguage();
  const galleryNames: Partial<Record<string, string>> = t.galleryNames;

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void fetchRendered(PREVIEW_COLUMNS);
  }, [preferences?.enabled, preferences?.imageId, fetchRendered]);

  const onFileChosen = async (file: File): Promise<void> => {
    const extension = EXTENSION_BY_MIME[file.type];
    if (!extension) return;
    setImporting(true);
    try {
      const data = await readAsBase64(file);
      await importImage(data, extension);
    } finally {
      setImporting(false);
    }
  };

  if (!preferences) return null;

  return (
    <Panel data-testid="terminal-art-panel">
      <PanelHeader
        title="Terminal Art"
        description={t.description}
        aside={
          <button
            type="button"
            role="switch"
            aria-checked={preferences.enabled}
            aria-label={t.toggle}
            data-testid="terminal-art-toggle"
            onClick={() => void setEnabled(!preferences.enabled)}
            className={cn(
              'relative h-5 w-9 shrink-0 rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
              preferences.enabled ? 'bg-primary' : 'bg-(--th-switch-track)',
            )}
          >
            <span
              className={cn(
                'absolute top-0.5 left-0.5 size-4 rounded-full bg-(--th-switch-thumb) shadow-(--th-switch-thumb-shadow) transition-transform',
                preferences.enabled && 'translate-x-4',
              )}
            />
          </button>
        }
      />
      <PanelContent className="space-y-3">
        {error ? (
          <p className="text-sm text-destructive select-text">
            <span className="font-mono text-2xs">{error.code}</span> — {errorMessage(error, language)}
          </p>
        ) : null}

        <div>
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">{t.gallery}</p>
          <div className="flex flex-wrap gap-1.5">
            {DEFAULT_TERMINAL_ART_GALLERY.map((entry) => (
              <button
                key={entry.id}
                type="button"
                data-testid="terminal-art-gallery-item"
                onClick={() => void selectImage(entry.id)}
                className={cn(
                  'flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors',
                  preferences.imageId === entry.id
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border bg-surface hover:bg-surface-3',
                )}
              >
                <Sparkles className="size-3" aria-hidden />
                {galleryNames[entry.id] ?? entry.name}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">{t.imported}</p>
          {images.length === 0 ? (
            <p className="text-xs text-subtle-foreground">{t.noImage}</p>
          ) : (
            <ul className="space-y-1">
              {images.map((image) => (
                <li
                  key={image.id}
                  data-testid="terminal-art-image-item"
                  className={cn(
                    'flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs',
                    preferences.imageId === image.id ? 'border-primary bg-primary/10' : 'border-border bg-surface',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => void selectImage(image.id)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    <ImageIcon className="size-3 shrink-0" aria-hidden />
                    <span className="truncate font-mono">{image.id.slice(0, 8)}</span>
                  </button>
                  <IconButton label={t.deleteImage} size="sm" onClick={() => void deleteImage(image.id)}>
                    <Trash2 className="size-3" />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">{m.settings.common.preview}</p>
          <div
            data-testid="terminal-art-preview"
            className="flex h-32 items-center justify-center overflow-hidden rounded-md border border-border bg-background"
          >
            {!preferences.enabled ? (
              <p className="text-xs text-subtle-foreground">{t.off}</p>
            ) : !preferences.imageId ? (
              <p className="text-xs text-subtle-foreground">{t.pickImage}</p>
            ) : !rendered ? (
              <p className="text-xs text-subtle-foreground">…</p>
            ) : rendered.available ? (
              <pre className="text-[7px] leading-[1.05] font-mono text-primary select-none">
                {rendered.lines.join('\n')}
              </pre>
            ) : (
              <p className="text-xs text-subtle-foreground">
                {rendered.reason === 'error' ? t.renderError : t.noPreview}
              </p>
            )}
          </div>
        </div>

        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPT}
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void onFileChosen(file);
            }}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={importing}
            onClick={() => fileInputRef.current?.click()}
            data-testid="terminal-art-import-btn"
          >
            <Upload />
            {importing ? t.importing : t.import}
          </Button>
          <span className="ml-2 text-2xs text-subtle-foreground">{t.formats}</span>
        </div>
      </PanelContent>
    </Panel>
  );
}

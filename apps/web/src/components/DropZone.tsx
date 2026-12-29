import { useRef, useState, type DragEvent } from 'react';

const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp';

interface Props {
  onFile: (file: File) => void;
  busy?: boolean;
}

/** Envio de documento: clique ou arraste um arquivo para cá. */
export function DropZone({ onFile, busy = false }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (busy) return;
    const file = e.dataTransfer.files[0];
    if (file) onFile(file);
  };

  return (
    <button
      type="button"
      className={`flex w-full cursor-pointer flex-col items-center gap-1 rounded-[10px] border border-dashed px-4 py-4 text-center transition-colors ${
        busy
          ? 'cursor-progress border-accent bg-accent-soft text-accent'
          : over
            ? 'border-accent bg-accent-soft text-ink'
            : 'border-line bg-panel text-muted hover:border-accent hover:text-ink'
      }`}
      onClick={() => !busy && inputRef.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={handleDrop}
      disabled={busy}
      aria-busy={busy}
    >
      <span className="text-sm font-semibold text-ink">
        {busy ? 'Enviando…' : 'Enviar documento'}
      </span>
      <span className="text-xs">
        Arraste aqui ou clique · PDF, JPEG, PNG ou WebP até 10 MB
      </span>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file && !busy) onFile(file);
          e.target.value = '';
        }}
      />
    </button>
  );
}

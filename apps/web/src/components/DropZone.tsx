import { useRef, useState, type DragEvent } from 'react';

const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp';

interface Props {
  onFile: (file: File) => void;
  busy?: boolean;
}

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

  const state = busy
    ? 'animate-pulse cursor-progress border-solid border-brand text-ink'
    : over
      ? 'over -translate-x-0.5 -translate-y-0.5 border-brand text-ink shadow-tag-brand'
      : 'hover:-translate-x-0.5 hover:-translate-y-0.5 hover:border-brand hover:text-ink hover:shadow-tag-brand';

  return (
    <div
      className={`reg shadow-tag relative mb-11 cursor-pointer border-[1.5px] border-dashed border-edge bg-sheet px-6 py-11 text-center text-xs font-bold tracking-[0.18em] uppercase text-muted transition-all duration-150 ${state}`}
      onClick={() => !busy && inputRef.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={handleDrop}
    >
      {busy ? (
        <>Enviando volume…</>
      ) : (
        <>
          Área de recebimento — solte o volume aqui ou{' '}
          <strong className="text-brand">escolha um arquivo</strong>
          <small className="mt-2 block font-mono text-[10.5px] font-normal tracking-normal normal-case text-muted">
            pdf · jpeg · png · webp — até 10 MB
          </small>
        </>
      )}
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
    </div>
  );
}

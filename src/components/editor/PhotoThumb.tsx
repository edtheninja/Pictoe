import { useEffect, useState } from "react";

/**
 * A photo's thumbnail. The picture is a decoration: the photo's name, which is what says which
 * photo it is, is always given by the control around it. Until there is one, a plain tile of the
 * same size stands in, so nothing moves when it arrives (the tiles are always square).
 */
export function PhotoThumb({ blob, className = "" }: { blob: Blob | null; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);

  return url ? (
    <img src={url} alt="" draggable={false} className={`object-cover ${className}`} />
  ) : (
    <span aria-hidden="true" className={`block bg-surface ${className}`} />
  );
}

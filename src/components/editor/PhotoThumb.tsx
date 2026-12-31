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

  // Clicks go to the control around the picture. The placeholder is replaced when the picture
  // arrives, and a browser drops the click if the element that was pressed has gone.
  return url ? (
    <img
      src={url}
      alt=""
      draggable={false}
      className={`pointer-events-none object-cover ${className}`}
    />
  ) : (
    <span aria-hidden="true" className={`pointer-events-none block bg-surface ${className}`} />
  );
}

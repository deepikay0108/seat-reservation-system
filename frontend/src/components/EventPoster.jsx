import { useEffect, useState } from 'react';
import { resolveFallbackPoster } from '../utils/eventPosters';

export default function EventPoster({ event, alt, className = 'h-40 w-full object-cover' }) {
  const fallbackSrc = resolveFallbackPoster(event);
  const customUrl = event?.image_url || event?.event_image_url || null;
  const [src, setSrc] = useState(customUrl || fallbackSrc);

  useEffect(() => {
    setSrc(customUrl || fallbackSrc);
  }, [customUrl, fallbackSrc]);

  return (
    <img
      src={src}
      alt={alt || event?.title || event?.event_title || 'Event poster'}
      loading="lazy"
      onError={() => {
        if (src !== fallbackSrc) {
          setSrc(fallbackSrc);
        }
      }}
      className={className}
    />
  );
}

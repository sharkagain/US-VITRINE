import { useState, type ImgHTMLAttributes } from 'react';

export function ProductImage({
  src,
  alt,
  className,
  ...props
}: ImgHTMLAttributes<HTMLImageElement>) {
  const [failedSource, setFailedSource] = useState<string>();
  return (
    <img
      {...props}
      decoding="async"
      className={`${className ?? ''} ${src && /-a[12]\.webp$/.test(src) ? 'processed-photo' : 'original-photo'}`}
      src={failedSource === src ? '/placeholder.svg' : src}
      alt={alt}
      onError={() => setFailedSource(src)}
    />
  );
}

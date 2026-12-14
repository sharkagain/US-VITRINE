import { useState, type ImgHTMLAttributes } from 'react';

export function ProductImage({
  src,
  alt,
  ...props
}: ImgHTMLAttributes<HTMLImageElement>) {
  const [failedSource, setFailedSource] = useState<string>();
  return (
    <img
      {...props}
      src={failedSource === src ? '/placeholder.svg' : src}
      alt={alt}
      onError={() => setFailedSource(src)}
    />
  );
}

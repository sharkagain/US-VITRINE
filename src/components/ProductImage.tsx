import { photoBackground } from '../../shared/photo';
import { useState, type ImgHTMLAttributes } from 'react';
import './product-image.css';

export function ProductImage({
  src,
  alt,
  className,
  thumbnail = false,
  ...props
}: ImgHTMLAttributes<HTMLImageElement> & { thumbnail?: boolean }) {
  const [failedSource, setFailedSource] = useState<string>();
  const [failedThumbnail, setFailedThumbnail] = useState<string>();
  const previewSrc =
    thumbnail &&
    failedThumbnail !== src &&
    /^\/uploads\/[a-f0-9-]+\.webp$/.test(src ?? '')
      ? `${src}/thumbnail`
      : undefined;
  const failed = Boolean(src && failedSource === src);
  const mode = failed ? 'original' : photoBackground(src ?? '');
  const image = (
    <img
      {...props}
      decoding="async"
      className={`${src && !failed ? 'catalog-photo ' : ''}surface-${mode} ${className ?? ''} ${src && /-a[1-5]\.webp$/.test(src) ? 'processed-photo' : 'original-photo'}`}
      src={failed || !src ? '/placeholder.svg' : (previewSrc ?? src)}
      alt={alt}
      onError={(event) => {
        if (previewSrc) {
          setFailedThumbnail(src);
        } else if (!failed) {
          setFailedSource(src);
          props.onError?.(event);
        }
      }}
    />
  );
  return mode === 'stone' ? (
    <span className="stone-photo">{image}</span>
  ) : (
    image
  );
}

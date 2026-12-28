import React, { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';

const MIME_TYPES = {
  apng: 'image/apng',
  avif: 'image/avif',
  bmp: 'image/bmp',
  gif: 'image/gif',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  webp: 'image/webp',
};

const selectSyncBackendClient = (state) => state.syncBackend.get('client');

const mimeTypeForPath = (path) => {
  const filename = path.split(/[?#]/, 1)[0];
  const extension = filename.substring(filename.lastIndexOf('.') + 1).toLowerCase();
  return MIME_TYPES[extension] || 'application/octet-stream';
};

const InlineImage = ({ alt, filePath, src }) => {
  const client = useSelector(selectSyncBackendClient);
  const [imageSrc, setImageSrc] = useState(src || null);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    let objectUrl;

    setHasError(false);
    setImageSrc(src || null);

    if (src || !filePath) {
      return () => {
        isCurrent = false;
      };
    }

    if (!client || typeof client.getFileContentsAsBlob !== 'function') {
      setHasError(true);
      return () => {
        isCurrent = false;
      };
    }

    client
      .getFileContentsAsBlob(filePath)
      .then((contents) => {
        objectUrl = URL.createObjectURL(
          new Blob([contents], {
            type: mimeTypeForPath(filePath),
          })
        );
        if (isCurrent) {
          setImageSrc(objectUrl);
        } else {
          URL.revokeObjectURL(objectUrl);
        }
      })
      .catch(() => {
        if (isCurrent) {
          setHasError(true);
        }
      });

    return () => {
      isCurrent = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [client, filePath, src]);

  if (hasError) {
    return (
      <span className="attributed-string__image-fallback" title={filePath || src}>
        {alt}
      </span>
    );
  }

  if (!imageSrc) {
    return null;
  }

  return (
    <img
      className="attributed-string__image"
      src={imageSrc}
      alt={alt}
      title={alt}
      loading="lazy"
      decoding="async"
      onError={() => setHasError(true)}
    />
  );
};

export default InlineImage;

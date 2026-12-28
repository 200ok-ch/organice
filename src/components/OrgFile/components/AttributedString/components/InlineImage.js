import React, { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { getCachedBinaryFile } from '../../../../../util/binary_file_cache';

const MIME_TYPES = {
  apng: 'image/apng',
  avif: 'image/avif',
  bmp: 'image/bmp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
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

const MIN_SCALE = 0.5;
const MAX_SCALE = 4;

const InlineImage = ({ alt, filePath, src, toggleText }) => {
  const client = useSelector(selectSyncBackendClient);
  const [imageSrc, setImageSrc] = useState(src || null);
  const [hasError, setHasError] = useState(false);
  const [showingImage, setShowingImage] = useState(true);
  const [scale, setScale] = useState(1);
  const [baseWidth, setBaseWidth] = useState(null);
  const [baseHeight, setBaseHeight] = useState(null);
  const imageRef = useRef(null);
  const resizeRef = useRef(null);
  const draggedRef = useRef(false);

  useEffect(() => {
    let isCurrent = true;
    let objectUrl;

    setHasError(false);
    setImageSrc(src || null);
    setShowingImage(true);
    setScale(1);
    setBaseWidth(null);
    setBaseHeight(null);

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

    const cacheKey = JSON.stringify([
      client.binaryCacheNamespace || client.type || 'sync',
      filePath,
    ]);

    getCachedBinaryFile(cacheKey, () => client.getFileContentsAsBlob(filePath))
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

  useEffect(() => {
    const image = imageRef.current;
    if (image && image.complete && image.naturalWidth) {
      const bounds = image.getBoundingClientRect();
      setBaseWidth((currentWidth) => currentWidth || bounds.width || image.naturalWidth);
      setBaseHeight((currentHeight) => currentHeight || bounds.height || image.naturalHeight);
    }
  }, [imageSrc]);

  useEffect(
    () => () => {
      if (resizeRef.current?.preventTouchScroll) {
        document.removeEventListener('touchmove', resizeRef.current.preventTouchScroll, true);
      }
    },
    []
  );

  const stopEventPropagation = (event) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const toggleImage = (event) => {
    stopEventPropagation(event);
    setShowingImage((isShowingImage) => !isShowingImage);
  };

  const scaleFromWidth = (width, referenceWidth = baseWidth, referenceHeight = baseHeight) => {
    if (!referenceWidth) {
      return;
    }

    const viewportWidth = typeof window === 'undefined' ? Infinity : window.innerWidth - 16;
    const viewportHeight = typeof window === 'undefined' ? Infinity : window.innerHeight * 0.7;
    const minWidth = referenceWidth * MIN_SCALE;
    const maxWidthByHeight = referenceHeight
      ? (referenceWidth * viewportHeight) / referenceHeight
      : Infinity;
    const maxWidth = Math.max(
      referenceWidth,
      Math.min(referenceWidth * MAX_SCALE, viewportWidth, maxWidthByHeight)
    );
    const clampedWidth = Math.max(minWidth, Math.min(maxWidth, width));
    setBaseWidth((currentWidth) => currentWidth || referenceWidth);
    setScale(clampedWidth / referenceWidth);
  };

  const startResize = (event) => {
    event.stopPropagation();
    const image = imageRef.current;
    if (!image) {
      return;
    }

    const bounds = image.getBoundingClientRect();
    const measuredWidth = baseWidth || bounds.width || image.naturalWidth;
    const measuredHeight = baseHeight || bounds.height || image.naturalHeight;
    if (!measuredWidth || !measuredHeight) {
      return;
    }

    setBaseWidth((currentWidth) => currentWidth || measuredWidth);
    setBaseHeight((currentHeight) => currentHeight || measuredHeight);
    resizeRef.current = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      baseWidth: measuredWidth,
      baseHeight: measuredHeight,
      startWidth: bounds.width || measuredWidth,
      moved: false,
    };
    if (event.pointerType === 'touch') {
      resizeRef.current.preventTouchScroll = (touchEvent) => {
        if (touchEvent.cancelable) {
          touchEvent.preventDefault();
        }
      };
      document.addEventListener('touchmove', resizeRef.current.preventTouchScroll, {
        capture: true,
        passive: false,
      });
    } else {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };

  const updateResize = (drag, clientX, clientY, event) => {
    const deltaX = clientX - drag.startX;
    const deltaY = clientY - drag.startY;
    if (!drag.moved && Math.hypot(deltaX, deltaY) < 4) {
      return;
    }

    event.stopPropagation();
    drag.moved = true;
    draggedRef.current = true;
    const delta = (deltaX + deltaY) / 2;
    scaleFromWidth(drag.startWidth + delta, drag.baseWidth, drag.baseHeight);
  };

  const resize = (event) => {
    const drag = resizeRef.current;
    if (!drag || drag.pointerId !== event.pointerId || drag.pointerType === 'touch') {
      return;
    }

    updateResize(drag, event.clientX, event.clientY, event);
  };

  const resizeTouch = (event) => {
    const drag = resizeRef.current;
    const touch = event.touches[0] || event.changedTouches[0];
    if (!drag || drag.pointerType !== 'touch' || !touch) {
      return;
    }

    updateResize(drag, touch.clientX, touch.clientY, event);
  };

  const finishResize = () => {
    const drag = resizeRef.current;
    if (drag?.preventTouchScroll) {
      document.removeEventListener('touchmove', drag.preventTouchScroll, true);
    }
    if (drag?.moved) {
      window.setTimeout(() => {
        draggedRef.current = false;
      }, 0);
    }
    resizeRef.current = null;
  };

  const endResize = (event) => {
    if (!resizeRef.current || resizeRef.current.pointerId !== event.pointerId) {
      return;
    }

    event.stopPropagation();
    finishResize();
  };

  const endTouchResize = (event) => {
    if (!resizeRef.current || resizeRef.current.pointerType !== 'touch') {
      return;
    }

    event.stopPropagation();
    finishResize();
  };

  const resizeWithKeyboard = (event) => {
    if (!baseWidth) {
      return;
    }

    const step = baseWidth * 0.1;
    let nextWidth;

    if (['ArrowRight', 'ArrowDown'].includes(event.key)) {
      nextWidth = baseWidth * scale + step;
    } else if (['ArrowLeft', 'ArrowUp'].includes(event.key)) {
      nextWidth = baseWidth * scale - step;
    } else if (event.key === 'Home') {
      nextWidth = baseWidth;
    } else if (event.key === 'End') {
      nextWidth = baseWidth * MAX_SCALE;
    } else {
      return;
    }

    stopEventPropagation(event);
    scaleFromWidth(nextWidth);
  };

  const handleImageLoad = (event) => {
    const image = event.currentTarget;
    const bounds = image.getBoundingClientRect();
    const width = bounds.width || image.naturalWidth;
    const height = bounds.height || image.naturalHeight;
    setBaseWidth((currentWidth) => currentWidth || width);
    setBaseHeight((currentHeight) => currentHeight || height);
  };

  const handleResizeClick = (event) => {
    stopEventPropagation(event);
    if (draggedRef.current) {
      draggedRef.current = false;
      return;
    }

    setShowingImage((isShowingImage) => !isShowingImage);
  };

  if (hasError) {
    return (
      <span className="attributed-string__image-fallback" title={filePath || src}>
        {toggleText}
      </span>
    );
  }

  if (!imageSrc) {
    return <span className="attributed-string__image-loading">{toggleText}</span>;
  }

  if (!showingImage) {
    return (
      <button
        type="button"
        className="attributed-string__image-toggle attributed-string__image-toggle--text"
        aria-label={`Show image: ${toggleText}`}
        aria-pressed="false"
        title="Show image"
        onClick={toggleImage}
      >
        {toggleText}
      </button>
    );
  }

  const imageWrapperStyle =
    scale !== 1 && baseWidth
      ? {
          width: `${baseWidth * scale}px`,
        }
      : undefined;
  const resizeHandleStyle =
    baseWidth && baseHeight
      ? {
          width: `${Math.min(44, baseWidth * scale)}px`,
          height: `${Math.min(44, baseHeight * scale)}px`,
        }
      : undefined;

  return (
    <span
      className={`attributed-string__image-wrapper${
        scale !== 1 ? ' attributed-string__image-wrapper--resized' : ''
      }`}
      style={imageWrapperStyle}
    >
      <button
        type="button"
        className="attributed-string__image-toggle"
        aria-label={`Show link text: ${toggleText}`}
        aria-pressed="true"
        title="Show link text"
        onClick={toggleImage}
      >
        <img
          ref={imageRef}
          className="attributed-string__image"
          src={imageSrc}
          alt={alt}
          title={alt}
          loading="lazy"
          decoding="async"
          onLoad={handleImageLoad}
          onError={() => setHasError(true)}
        />
      </button>
      <button
        type="button"
        className="attributed-string__image-resize-handle"
        aria-label={`Resize image: ${toggleText}; ${Math.round(scale * 100)}%`}
        aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Home End"
        title={`Drag to resize (${Math.round(
          scale * 100
        )}%); tap to show link text; use arrow keys or Home to reset`}
        style={resizeHandleStyle}
        onPointerDown={startResize}
        onPointerMove={resize}
        onPointerUp={endResize}
        onPointerCancel={endResize}
        onLostPointerCapture={() => {
          if (resizeRef.current?.pointerType !== 'touch') {
            resizeRef.current = null;
          }
        }}
        onTouchMove={resizeTouch}
        onTouchEnd={endTouchResize}
        onTouchCancel={endTouchResize}
        onKeyDown={resizeWithKeyboard}
        onClick={handleResizeClick}
      >
        <span aria-hidden="true" />
      </button>
    </span>
  );
};

export default InlineImage;

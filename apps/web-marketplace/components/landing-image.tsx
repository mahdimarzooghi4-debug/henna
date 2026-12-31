"use client";

import NextImage from "next/image";
import type { ImageProps } from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";

type LandingImageProps = Omit<ImageProps, "src"> & { src: string };

function RetryableImage({src, onError, ...props}: LandingImageProps) {
  const [retry, setRetry] = useState(false);
  const didRetry = useRef(false);
  const imageRef = useRef<HTMLImageElement>(null);
  const retryOnce = useCallback(() => {
    // Only bundled, same-origin public landing artwork. Never retry arbitrary
    // catalog URLs, external images or authorized content.
    if (didRetry.current || !/^\/(?:landing\/[a-z0-9/_\-.]+|hana-logo\.png)$/i.test(src)) return;
    didRetry.current = true;
    setRetry(true);
  }, [src]);
  useEffect(() => {
    const image = imageRef.current;
    // A weak connection can fail an eager request before React hydrates.
    if (image?.complete && image.getAttribute("src") && image.naturalWidth === 0) retryOnce();
  }, [retryOnce]);
  return <NextImage {...props} unoptimized={props.unoptimized || src.endsWith(".svg")} ref={imageRef} src={retry ? src + "?retry=1" : src}
    onError={event => { retryOnce(); onError?.(event); }} />;
}

export default function LandingImage(props: LandingImageProps) {
  return <RetryableImage key={props.src} {...props} />;
}

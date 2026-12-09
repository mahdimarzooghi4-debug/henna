"use client";

import { useState } from "react";
import { catalogImageBrowserPath } from "../lib/buyer-catalog";

function ImageForPath({ path, name }: { path: string; name: string }) {
  const [failed, setFailed] = useState(false);
  return failed ? <span role="status">تصویر در دسترس نیست</span>
    : <img src={path} alt={name} referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        style={{ width: "100%", height: "100%", maxHeight: 240, objectFit: "contain" }} />;
}

/** Only a server-issued catalog reference; never substitute a sample photo. */
export function CatalogProductImage({ imageUrl, name }: {
  imageUrl?: string | null; name: string;
}) {
  const path = catalogImageBrowserPath(imageUrl);
  return path ? <ImageForPath key={path} path={path} name={name}/>
    : <span aria-label="بدون تصویر" role="img">✿</span>;
}

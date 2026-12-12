import { useEffect, useState } from "react";
import { Image, Text } from "react-native";
import { MobileCatalogClient, validMobileCatalogImagePath } from "./mobile-catalog.ts";

function LoadedImage({ catalog, path, name }: {
  catalog: MobileCatalogClient; path: string; name: string;
}) {
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    void catalog.image(path, abort.signal).then(result => {
      if (abort.signal.aborted) return;
      if (result.status === "ok") setUri(result.data);
      else setFailed(true);
    });
    return () => abort.abort();
  }, [catalog, path]);
  return uri && !failed
    ? <Image source={{ uri }} accessibilityLabel={name} resizeMode="contain"
        style={{ width: "100%", height: "100%" }} onError={() => setFailed(true)}/>
    : <Text>{failed ? "تصویر در دسترس نیست" : "✿"}</Text>;
}

/** Keyed by the validated server path to prevent stale image display. */
export function MobileCatalogImage({ catalog, imageUrl, name }: {
  catalog: MobileCatalogClient; imageUrl?: string | null; name: string;
}) {
  return validMobileCatalogImagePath(imageUrl)
    ? <LoadedImage key={imageUrl} catalog={catalog} path={imageUrl} name={name}/>
    : <Text accessibilityLabel="بدون تصویر">✿</Text>;
}

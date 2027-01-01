"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {toPersianDigits} from "../lib/normalize-digits";
import {
  IRAN_MAP_OVERVIEW,
  MAP_MAX_ZOOM,
  MAP_MIN_ZOOM,
  MAP_TILE_SIZE,
  mapPointFromPixel,
  mapTiles,
  osmTileUrl,
  validMapPoint,
  type MapPoint,
} from "../../../packages/buyer-commerce/map-tiles";

export function CoordinateMapPicker({
  value,
  onChange,
  disabled = false,
  label = "انتخاب موقعیت روی نقشه",
}: {
  value: MapPoint | null;
  onChange: (point: MapPoint) => void;
  disabled?: boolean;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [zoom, setZoom] = useState(validMapPoint(value)?15:6);
  const [mapNotice,setMapNotice]=useState("");
  const [size,setSize]=useState({width:640,height:300});
  const {width,height}=size;
  const [center, setCenter] = useState<MapPoint>(
    validMapPoint(value) ? value : IRAN_MAP_OVERVIEW,
  );
  const viewport = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (validMapPoint(value)) setCenter(value);
  }, [value]);

  useEffect(() => {
    if (!open || !viewport.current) return;
    const element = viewport.current;
    const update = () => setSize({width:Math.max(1,element.clientWidth),height:Math.max(1,element.clientHeight)});
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [open]);

  const tiles = useMemo(
    () => open ? mapTiles(center, zoom, width, height, 1) : [],
    [center, height, open, width, zoom],
  );

  function choosePoint(element:HTMLDivElement,x:number,y:number){
    if(disabled)return;
    // A blank/failed tile does not establish a meaningful map selection.
    // The selected screen pixel must be covered by an actually decoded tile.
    const loaded=Array.from(element.querySelectorAll("img")).some(img=>
      img.complete&&img.naturalWidth>0&&x>=img.offsetLeft&&x<img.offsetLeft+img.offsetWidth&&
      y>=img.offsetTop&&y<img.offsetTop+img.offsetHeight);
    if(!loaded){setMapNotice("نقشه در این نقطه بارگیری نشده؛ پس از بارگیری دوباره انتخاب کنید.");return;}
    const point=mapPointFromPixel(center,zoom,element.clientWidth,element.clientHeight,x,y);
    const normalized={latitude:Number(point.latitude.toFixed(6)),longitude:Number(point.longitude.toFixed(6))};
    if(!validMapPoint(normalized))return;
    setMapNotice("");setCenter(normalized);onChange(normalized);
  }
  function choose(event:React.MouseEvent<HTMLDivElement>){
    const element=event.currentTarget,box=element.getBoundingClientRect();
    choosePoint(element,event.clientX-box.left-element.clientLeft,event.clientY-box.top-element.clientTop);
  }
  function navigate(event:React.KeyboardEvent<HTMLDivElement>){
    if(disabled)return;
    const element=event.currentTarget;
    if(event.key==="Enter"||event.key===" "){event.preventDefault();choosePoint(element,element.clientWidth/2,element.clientHeight/2);return;}
    const offsets:Record<string,[number,number]>={ArrowUp:[0,-70],ArrowDown:[0,70],ArrowLeft:[-70,0],ArrowRight:[70,0]};
    const delta=offsets[event.key];if(!delta)return;
    event.preventDefault();setMapNotice("");
    const next=mapPointFromPixel(center,zoom,element.clientWidth,element.clientHeight,
      element.clientWidth/2+delta[0],element.clientHeight/2+delta[1]);
    if(validMapPoint(next))setCenter(next);
  }

  if (!open) {
    return (
      <div className="coordinate-map-picker coordinate-map-picker--closed">
        <button type="button" className="commerce-button commerce-button--secondary"
          disabled={disabled} onClick={() => {setMapNotice("");setOpen(true);}}>
          باز کردن نقشه
        </button>
        <p>
          نقشه فقط پس از اقدام شما بارگیری می‌شود. انتخاب نقطه، اثبات پوشش
          ارسال یا سرویس‌پذیری نیست.
        </p>
      </div>
    );
  }

  return (
    <div className="coordinate-map-picker">
      <div className="coordinate-map-picker__toolbar">
        <button type="button" disabled={disabled || zoom >= MAP_MAX_ZOOM}
          aria-label="بزرگ‌نمایی نقشه"
          onClick={() => setZoom(value => Math.min(MAP_MAX_ZOOM, value + 1))}>
          +
        </button>
        <button type="button" disabled={disabled || zoom <= MAP_MIN_ZOOM}
          aria-label="کوچک‌نمایی نقشه"
          onClick={() => setZoom(value => Math.max(MAP_MIN_ZOOM, value - 1))}>
          −
        </button>
        <button type="button" disabled={disabled}
          onClick={() => setOpen(false)}>
          بستن نقشه
        </button>
      </div>
      <div ref={viewport}
        className="coordinate-map-picker__viewport"
        role="application"
        aria-label={label}
        aria-disabled={disabled}
        tabIndex={disabled?-1:0} onKeyDown={navigate} onClick={choose}>
        {tiles.map(tile => (
          <img key={tile.key} src={osmTileUrl(tile)} alt=""
            draggable={false} referrerPolicy="no-referrer" onError={()=>setMapNotice("بخشی از نقشه بارگیری نشد؛ دوباره بزرگ‌نمایی یا باز کردن نقشه را امتحان کنید.")}
            width={MAP_TILE_SIZE} height={MAP_TILE_SIZE}
            style={{
              position: "absolute",
              width: MAP_TILE_SIZE,
              height: MAP_TILE_SIZE,
              left: tile.left,
              top: tile.top,
            }} />
        ))}
        <span className="coordinate-map-picker__pin" aria-hidden="true">⌖</span>
      </div>
      {mapNotice&&<p role="status">{mapNotice}</p>}
      <div className="coordinate-map-picker__footer">
        <span>
          {validMapPoint(value)
            ? `مختصات انتخاب‌شده: ${toPersianDigits(value.latitude.toFixed(6))}، ${toPersianDigits(value.longitude.toFixed(6))}`
            : "برای ثبت مختصات روی نقشه کلیک کنید؛ با صفحه‌کلید جهت‌ها و سپس Enter را فشار دهید."}
        </span>
        <a href="https://www.openstreetmap.org/copyright"
          target="_blank" rel="noreferrer">
          © OpenStreetMap contributors
        </a>
      </div>
    </div>
  );
}

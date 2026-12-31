"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "./landing-image";
import Link from "./landing-link";
import styles from "./henna-homepage.module.css";

const slides = [
  {
    src: "/landing/optimized/hero-slide-1-3ec452260e84.webp",
    alt: "تصویر اسلاید اول هیرو از طرح فیگما",
    eyebrow: "همراه با ارزش‌آفرینی محلی و اجتماعی",
    title: <>خرید روزمره،<br />با اثری فراتر از خرید</>,
    description: "در حنا ابتدا با خیال آسوده کالاها، تخفیف‌ها و اقلام کالابرگ خود را انتخاب و سبد خریدتان را کامل کنید. پس از آماده شدن سبد، حنا به طور خودکار فروشگاه‌های تا شعاع ۵ کیلومتری شما را از نظر قیمت و موجودی کالاها مقایسه کرده و بهترین پیشنهاد خرید را ارائه می‌دهد.",
    primary: "شروع خرید روزانه",
  },
  {
    src: "/landing/optimized/hero-slide-2-d9bf57cc8fd1.webp",
    alt: "تصویر اسلاید دوم هیرو از طرح فیگما",
    eyebrow: "عدالت اجتماعی و توسعه پایدار شهری",
    title: <>کسب‌وکارهای محلی،<br />رگ‌های حیاتی محله ما</>,
    description: "حنا با فراهم کردن بستری عادلانه برای رقابت، به سوپرمارکت‌های محلی اجازه می‌دهد بدون نیاز به پورسانت‌های سنگین، خدمات آنلاین ارائه دهند. هدف ما کمک به رشد کسب‌وکارها و حمایت اجتماعی است؛ اثر واقعی در گزارش‌های تأییدشده منتشر می‌شود.",
    primary: "خرید از کسب‌وکارهای محلی",
  },
  {
    src: "/landing/optimized/hero-slide-3-d9b9caef617e.webp",
    alt: "تصویر اسلاید سوم هیرو از طرح فیگما",
    eyebrow: "آماده‌سازی امکان کالابرگ",
    title: <>مدیریت هوشمند اعتبار<br />کالابرگ الکترونیکی حنا</>,
    description: "پس از اتصال و تأیید سرویس کالابرگ، امکان بررسی اعتبار و استفاده از آن برای اقلام مجاز فراهم می‌شود.",
    primary: "مشاهده کالاها",
  },
] as const;

function prepareImage(src: string): Promise<boolean> {
  return new Promise(resolve => {
    const image = new window.Image();
    let finished = false;
    const finish = (ready: boolean) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timeout);
      image.onload = null;
      image.onerror = null;
      resolve(ready);
    };
    const timeout = window.setTimeout(() => finish(false), 12000);
    image.onload = () => {
      if (typeof image.decode === "function") image.decode().then(() => finish(true), () => finish(false));
      else finish(image.naturalWidth > 0);
    };
    image.onerror = () => finish(false);
    image.src = src;
  });
}

export default function HeroCarousel() {
  const [active, setActive] = useState(0);
  const activeRef = useRef(0);
  const requestId = useRef(0);
  const busy = useRef(false);
  const automaticCursor = useRef(0);
  const slide = slides[active];

  const select = useCallback(async (index: number, manual = false) => {
    if (!manual && busy.current) return;
    const id = ++requestId.current;
    if (index === activeRef.current) { busy.current = false; return; }
    busy.current = true;
    // Keep both the current image and text on screen until the next image
    // actually downloads and decodes. Don't request all hero images at once.
    const ready = await prepareImage(slides[index].src);
    if (id !== requestId.current) return;
    busy.current = false;
    if (!ready) return;
    activeRef.current = index;
    automaticCursor.current = index;
    setActive(index);
  }, []);

  const move = (direction: number) => {
    void select((activeRef.current + direction + slides.length) % slides.length, true);
  };

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (busy.current) return;
      automaticCursor.current = (automaticCursor.current + 1) % slides.length;
      void select(automaticCursor.current);
    }, 5000);
    return () => {
      requestId.current++;
      window.clearInterval(timer);
    };
  }, [select]);

  return (
    <>
      <div className={styles.heroCopy} aria-live="polite">
        <span className={styles.eyebrow}>{slide.eyebrow}</span>
        <h1 id="home-title">{slide.title}</h1>
        <p>{slide.description}</p>
        <div className={styles.heroButtons}>
          <Link className={styles.primaryButton} href="/products">{slide.primary}</Link>
        </div>
      </div>
      <div className={styles.heroVisual} aria-roledescription="اسلایدر" aria-label="پیشنهادهای حنا">
        <Image src={slide.src} alt={slide.alt} fill priority unoptimized sizes="(max-width: 640px) 100vw, 50vw" />
        <div className={styles.carouselControls}>
          <button type="button" onClick={() => move(-1)} aria-label="اسلاید قبلی">‹</button>
          <button type="button" onClick={() => move(1)} aria-label="اسلاید بعدی">›</button>
        </div>
        <div className={styles.carouselDots} role="group" aria-label="انتخاب اسلاید">
          {slides.map((item, index) => <button key={item.src} type="button" aria-label={`رفتن به اسلاید ${index + 1}`} aria-current={active === index ? "true" : undefined} onClick={() => { void select(index, true); }} />)}
        </div>
      </div>
    </>
  );
}

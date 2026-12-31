import assert from "node:assert/strict";

/** Page must fit; tables may legitimately scroll inside their own wrappers. */
export async function assertResponsivePanel(page) {
  const prior = page.viewportSize();
  try {
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const state = await page.evaluate(async () => {
        await document.fonts.ready;
        return { rtl: document.documentElement.dir, lang: document.documentElement.lang,
          overflow: document.documentElement.scrollWidth - innerWidth };
      });
      assert.equal(state.rtl, "rtl");
      assert.equal(state.lang, "fa");
      assert.ok(state.overflow <= 1, `${new URL(page.url()).pathname} at ${width}px has ${state.overflow}px page overflow`);
    }
  } finally {
    if (prior) await page.setViewportSize(prior);
  }
}

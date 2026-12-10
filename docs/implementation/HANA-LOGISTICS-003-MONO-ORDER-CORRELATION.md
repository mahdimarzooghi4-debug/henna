# HANA-LOGISTICS-003 — نگاشت پایدار سفارش حنا و شناسه‌های مونو

**وضعیت:** زیرساخت هم‌بستگی و ثبت fingerprint پیاده‌سازی شده؛ dispatcher سفارش به Mono وجود ندارد.

## داده پایدار

جدول commerce.mono_delivery_correlations برای هر سفارش ارسال فقط یک ردیف دارد و این موارد را نگه می‌دارد:

- شناسه سفارش حنا؛
- کلید idempotency ثابت مشتق‌شده از شناسه سفارش؛
- وضعیت محلی PREPARED، REQUEST_RECEIVED یا MISSION_LINKED؛
- delivery_request_id و mission_id مونو، فقط پس از پاسخ معتبر؛
- SHA-256 بدنه دقیق درخواست و revision/زمان‌ها.

آدرس، نام، شماره تماس، اقلام بسته، Quote، بدنه درخواست و payload رویدادهای بیرونی در این جدول ذخیره نمی‌شوند. شناسه‌های Mono روی ستون‌های مربوط یکتا هستند تا یک درخواست یا مأموریت به دو سفارش حنا وصل نشود.

## رفتار retry

PrepareAsync فقط سفارش موجود با FulfillmentMode=DELIVERY و غیرلغوشده/غیرتحویل‌شده را می‌پذیرد. کلید ثابت henna-delivery-{order-guid} را می‌سازد. RecordRequestIntentAsync ابتدا نگاشت فعال فروشنده به شعبه Mono را می‌خواند و BranchId درخواست را با آن تطبیق می‌دهد؛ سپس فقط digest بدنه‌ای را ذخیره می‌کند که MonoDeliveryRequestFingerprint با همان serializer/بایت‌های مورد استفاده transport تولید کرده است. تکرار همان درخواست idempotent است؛ بدنه متفاوت با همان کلید به REQUEST_PAYLOAD_CONFLICT می‌رسد.

ثبت پاسخ فقط پس از status=RECEIVED مجاز است. این وضعیت پذیرش مأموریت نیست. لینک Mission فقط از پاسخ خواندنی‌ای انجام می‌شود که شناسه درخواست و external_reference دقیقاً به همان سفارش حنا تعلق داشته باشند.

## محدوده و آزمون

- این store هیچ درخواست شبکه‌ای ارسال نمی‌کند.
- checkout فعلی همچنان فقط PICKUP را قبول می‌کند.
- ذخیره‌سازی فقط شناسه و digest است؛ payload حاوی PII نگهداری نمی‌شود.
- تست PostgreSQL مهاجرت، کلید ثابت، replay، تعارض fingerprint، اتصال شناسه‌ها و رد سفارش حضوری را می‌سنجد.
- این پیاده‌سازی به معنی آماده‌بودن sandbox، API key، Quote معتبر، dispatcher یا ارسال واقعی نیست.

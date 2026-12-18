# آزمایش خواندن از مونو در حنا

CI کد مونو را از کامیت قطعی `75029806adff2d6e9f3e20610b50056f1e777328` می‌گیرد و API آن را در TestServer، بدون شبکهٔ HTTP بیرونی، اجرا می‌کند. PostgreSQL محلی و موقت است و خواندن با نقش فقط‌خواندنی انجام می‌شود. هیچ ارسال یا پیش‌فاکتور واقعی ساخته نمی‌شود: دادهٔ مصنوعی مستقیم در fixture قرار می‌گیرد، نه از طریق API نوشتن. Workerهای مونو شروع نمی‌شوند.

کلاینت واقعی فقط‌خواندنی حنا فقط GET شعب و جزئیات همان درخواست را می‌فرستد؛ مرز اعشاری زیر ۵۰۰۰، دقیقاً ۵۰۰۰، بالاتر و پاسخ یکسان ۴۰۴ برای درخواست ناموجود و متعلق به مشتری دیگر آزموده می‌شوند. تفاوت scope شعب و وضعیت هم باید رعایت شود. ایمیج، کلید آزمایشی، دیتابیس و بسته‌ای برای انتشار وجود ندارد؛ این آزمون، TLS یا دسترسی روی سرور واقعی مونو/حنا را اثبات نمی‌کند.

مسیر تطبیق وضعیت سفارش حنا هم با همین پاسخ واقعی API مونو و PostgreSQL آزمایشی آزموده می‌شود. تطبیق دقیق شناسهٔ سفارش الزامی است و وضعیت «دریافت‌شده» معادل تخصیص پیک نیست. اگر شناسهٔ خارجی متعلق به سفارش دیگری باشد، وضعیت و مبلغ نمایش داده نمی‌شود. مخزن تطبیق حنا در این آزمون حافظه‌ای و فقط‌خواندنی است؛ اتصال واقعی به دیتابیس حنا، ساخت سفارش ارسال، تخصیص پیک و اعلان در دامنهٔ این آزمون نیستند.

### پذیرش درخواست ساختگی

یک مسیر جدا با نقش محدود PostgreSQL که فقط اجازهٔ درج در `delivery_requests` دارد، ثبت درخواست ساختگی از کلاینت حنا تا endpoint واقعی مونو را آزمون می‌کند. مسیرهای شبکه فقط POST همان endpoint و GET همان شناسهٔ ساخته‌شده‌اند. درخواست بدون مختصات است و هیچ تماس خارجی، قیمت، تعهد تحویل، مأموریت یا سفارش واقعی ایجاد نمی‌کند. ثبت دوباره با کلید و محتوای یکسان همان شناسه را برمی‌گرداند؛ تغییر محتوا و نبود دسترسی یا شعبهٔ متعلق به مشتری دیگر تأیید نمی‌شود. به غیر از تنها درخواست آزمایشی، هیچ جدول نوشتنی در اختیار این نقش نیست. این آزمون هیچ تغییر عملیاتی یا فعال‌سازی ارسال ندارد.

### Exact order composition fixture

The synthetic intake request is composed from a disposable paid delivery order, the actual active branch returned by pinned Mono B2B branch discovery, and the seller's per-product packaging profile. Pickup/cancelled orders, wrong seller packaging, foreign buyer address and mismatched branch do not produce an eligible payload. The remaining cross-repository test still proves one persisted request through replay; there is no quote, promise, mission, payment or dispatch. The order model is only a fixture, not an enabled buyer checkout.

The intake fixture now stores and reloads the synthetic Henna order from a separate disposable Henna database. It records the durable intent before the pinned Mono POST, rejects changed composition with the same Henna order, records the one observed receipt, and reads it through the non-writing support inspection path with a fresh Henna database context. This demonstrates existing correlation and restart behavior, not a buyer checkout, payment, real order or dispatched mission. No credentials or database URLs outside local isolated CI.

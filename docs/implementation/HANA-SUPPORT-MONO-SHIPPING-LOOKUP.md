# Support order shipping
The existing support panel can look up an exact Henna order UUID. The API requires
the established commerce SUPPORT permission (implicit ADMIN access remains unchanged).
It queries only that order and emits a three-field projection. No addresses, phone
numbers, prices, coordinates, provider IDs or provider payload are exposed.

Server setting `MonoLogistics:SupportOrderStatusEnabled` defaults to false. Leave
disabled until rollout is explicitly approved. Without it, non-pickup orders keep their
Henna state and explicitly show that Mono tracking is unavailable in this panel.
Confirmed pickup is a delivery method, not a statement that purchase is offline.

When enabled the backend alone consults the existing scoped Mono status adapter, only
after Hana authorization, and repeats the permission/order check after lookup. It
does not persist any mission links or call any provider mutation. Missing correlation
means no Hana tracking correlation, not evidence that no parcel exists. A read failure
or unrecognized provider state is not a missing shipment. Received requests do not
imply paid, dispatched or assigned. The source does not expose a provider status
change timestamp in this support DTO; the panel does not invent one.

Test with synthetic data only. Browser fixture verifies on-travel, no correlation,
unavailable, and wrong-order response rejection. No live lookup or rollout.

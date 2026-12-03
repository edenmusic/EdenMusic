-- Applied as secure_order_payment_references.
create unique index if not exists merch_orders_payment_reference_unique
on public.merch_orders(payment_reference) where payment_reference is not null;
create unique index if not exists event_orders_payment_reference_unique
on public.event_orders(payment_reference) where payment_reference is not null;

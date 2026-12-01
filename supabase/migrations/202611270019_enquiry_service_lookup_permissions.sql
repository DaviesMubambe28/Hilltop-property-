GRANT SELECT (
    id,
    type,
    property_id,
    name,
    email,
    phone,
    message,
    preferred_date,
    idempotency_key
)
ON TABLE public.enquiries
TO service_role;

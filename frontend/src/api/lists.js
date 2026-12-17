// DRF list endpoints may or may not be paginated; always hand back an array.
export const asList = (data) => (Array.isArray(data) ? data : (data?.results || []));

/** A date as the viewer's locale writes it, e.g. 10/1/2026. */
export const formatDate = (iso: string) => new Date(iso).toLocaleDateString();

/** A date and time as the viewer's locale writes them. */
export const formatDateTime = (iso: string) => new Date(iso).toLocaleString();

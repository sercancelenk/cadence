import { PATH_LABELS } from '../../lib/routes';

/** The Labels page with this label chosen. */
export const labelPath = (id: string) => `${PATH_LABELS}?label=${encodeURIComponent(id)}`;

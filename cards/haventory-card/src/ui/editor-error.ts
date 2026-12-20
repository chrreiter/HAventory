import { t } from '../i18n';
import type { ErrorEntry } from '../store/types';

/**
 * What an open editor says about a refused save; a conflict repeats the banner's heading, not its version
 * numbers.
 */
export function editorErrorText(entry: ErrorEntry): string {
  return entry.kind === 'conflict' ? t('hv.banner.conflict.heading') : entry.message;
}

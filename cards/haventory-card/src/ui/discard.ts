import { t } from '../i18n';

/**
 * The question asked before typed edits are discarded. A function because the language loads after this module.
 * Spread into `HostSurfaces.confirm()` with an `onConfirm`.
 */
export function discardPrompt(): {
  heading: string;
  message: string;
  confirmLabel: string;
  destructive: true;
} {
  return {
    heading: t('hv.discard.heading'),
    message: t('hv.discard.message'),
    confirmLabel: t('hv.action.discard'),
    destructive: true,
  };
}

/** Ask the discard question and run `onConfirm` on yes; asked by the form's host so it outlives the surface. */
export type ConfirmDiscard = (onConfirm: () => void) => void;

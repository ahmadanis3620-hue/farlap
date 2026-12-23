import * as StoreReview from 'expo-store-review';
import { countRecorded } from '../db/activities';
import { saveSettings, useSettings } from '../db/settings';

/** Recordings saved before Farlap asks for a rating. By then someone knows whether it works for them. */
export const ASK_AFTER = 3;
/** Lets the activity screen open first, so the question does not cover the save. */
const WAIT_MS = 2000;

/**
 * Asks once for a rating, using the store's own window, after the third recording.
 * The store decides whether the window really shows, and Farlap never asks again.
 */
export async function askForReviewOnce(wait = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<boolean> {
  if (useSettings.getState().reviewAsked) return false;
  if ((await countRecorded()) < ASK_AFTER) return false;
  if (!(await StoreReview.hasAction())) return false;
  await saveSettings({ reviewAsked: true });
  await wait(WAIT_MS);
  await StoreReview.requestReview();
  return true;
}

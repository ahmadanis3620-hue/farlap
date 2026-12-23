/**
 * Everything that names the app lives here and in app.config.ts.
 * The package ID cannot change after the first store upload.
 */
export const BRAND = {
  name: 'Farlap',
  /** The same as APP_ID in app.config.ts. */
  appId: 'com.ahmaddataguru.farlap',
  tagline: 'Every run, ride and ramble. Free.',
  siteUrl: 'https://ahmaddataguru.com/farlap',
  /** How to reach us. A page, so the way can change without an app update. */
  feedbackUrl: 'https://ahmaddataguru.com/farlap/feedback.html',
} as const;

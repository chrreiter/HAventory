// Sign in to the Home Assistant frontend for every harness.
//
// HA accepts a `hassTokens` localStorage entry: the long-lived token as `access_token`, a future `expires`, and
// `clientId` equal to the origin with a trailing slash (otherwise HA silently drops it). Installed through
// `addInitScript`; pass a context to sign in several pages.

/** The message every harness prints when the injection was not accepted. */
export const LOGIN_REJECTED =
  "Redirected to the login page — hassTokens injection was rejected. Is HA_TOKEN valid?";

/**
 * Sign a page or browser context in before it navigates. `dark` is HA's own dark mode, separate from the OS
 * scheme.
 */
export async function signIn(target, { base, token, dark = false }) {
  await target.addInitScript(
    ([hassUrl, accessToken, wantDark]) => {
      localStorage.setItem(
        "hassTokens",
        JSON.stringify({
          access_token: accessToken,
          token_type: "Bearer",
          refresh_token: "unused-long-lived",
          expires_in: 1800,
          expires: Date.now() + 365 * 24 * 3600 * 1000,
          hassUrl,
          clientId: hassUrl + "/",
        }),
      );
      if (wantDark) localStorage.setItem("selectedTheme", JSON.stringify({ dark: true }));
    },
    [base, token, dark],
  );
}

/** True when HA redirected this page to its login form (a refused token otherwise shows only as timeouts). */
export function atLoginPage(page) {
  return page.url().includes("/auth/authorize");
}

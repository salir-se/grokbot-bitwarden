// Reviewed direct top → child pair only. A shared suffix is never sufficient.
export const APPLE_ACCOUNT = "https://account.apple.com";
export const APPLE_SIGN_IN = "https://idmsa.apple.com";

export function appleUsernameTarget(
  website: string,
  target: { origin: string; frame_id: number },
  fields: number,
) {
  return (
    website === APPLE_ACCOUNT &&
    target.origin === APPLE_SIGN_IN &&
    target.frame_id > 0 &&
    fields === 1
  );
}

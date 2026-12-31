/** Shared by the server's password check and every form that takes a new password. */
export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;
export const PASSWORD_HINT = `At least ${MIN_PASSWORD_LENGTH} characters`;
export const PASSWORD_TOO_SHORT = `Use at least ${MIN_PASSWORD_LENGTH} characters.`;

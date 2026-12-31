import { signOutAction } from "@/app/actions";
import { fullLoad } from "@/lib/full-load";

/** Signs out, from Settings or the account menu, and loads the sign-in page as a new document. */
export async function signOut(beforeSignOut: () => Promise<void>, onFailed: () => void): Promise<void> {
  try {
    await beforeSignOut();
    await signOutAction();
  } catch (error) {
    console.error("sign_out_rejected", error);
    onFailed();
    return;
  }
  fullLoad("/login");
}

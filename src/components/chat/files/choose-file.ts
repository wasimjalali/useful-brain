import { CHAT_FILE_TYPES } from "@/lib/contracts/chat-files";

/** Opens the computer's or phone's own window to pick one file. Only from a press: browsers refuse it otherwise. */
export function chooseFile(onFiles: (files: File[]) => void): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = CHAT_FILE_TYPES.map((type) => `.${type}`).join(",");
  input.hidden = true;
  // On the page until it's answered: Safari can forget one that isn't.
  input.addEventListener("change", () => {
    input.remove();
    onFiles([...(input.files ?? [])]);
  });
  input.addEventListener("cancel", () => input.remove());
  document.body.append(input);
  input.click();
}

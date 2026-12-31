function execCopy(text: string): boolean {
  const previous =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.left = "-9999px";
  document.body.appendChild(area);
  area.select();
  let copied: boolean;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  area.remove();
  previous?.focus();
  return copied;
}

export async function copyText(text: string): Promise<boolean> {
  const write = navigator.clipboard?.writeText;
  if (write) {
    try {
      await write.call(navigator.clipboard, text);
      return true;
    } catch {
      return execCopy(text);
    }
  }
  return execCopy(text);
}

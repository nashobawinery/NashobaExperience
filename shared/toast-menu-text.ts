/**
 * Decides which wording a menu item keeps when menus are synced from Toast.
 * Staff edits made in Media Center are kept. Everything else follows Toast.
 */
export type SavedText = { text: string | null; fromToast: string | null };
const same = (a: string | null, b: string | null) => (a ?? "").trim() === (b ?? "").trim();

/**
 * `saved` is the row before the sync: `text` is what guests see, and `fromToast` is what Toast said last time.
 * A row saved before `fromToast` existed can't tell us who wrote its text, so the text is kept and shown to staff as different from Toast.
 */
export function chooseText(saved: SavedText | undefined, toast: string | null): SavedText {
  if (!saved || (saved.fromToast === null && !saved.text?.trim())) return { text: toast, fromToast: toast ?? "" };
  const edited = saved.fromToast === null ? !same(saved.text, toast) : !same(saved.text, saved.fromToast);
  return { text: edited ? saved.text : toast, fromToast: toast ?? "" };
}

/** True when guests see something other than Toast's wording. */
export const differsFromToast = (row: SavedText): boolean => row.fromToast !== null && !same(row.text, row.fromToast);

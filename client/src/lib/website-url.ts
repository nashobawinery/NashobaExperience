/** The address of a draft page, shown inside Media Center. Only signed-in staff can load it. */
export const draftUrl = (path: string, options: Record<string, string> = {}): string => `${path}?${new URLSearchParams({ preview: "draft", ...options })}`;
/** The address of a photo that comes with the site or is in the Media Library. */
export const photoSrc = (src: string): string => src;

/** Keeps a value on one line, and stops it from opening an HTML comment that hides the rest. */
export const inline = (value: string) => value.replace(/\s+/g, ' ').trim().replaceAll('<', '&lt;');

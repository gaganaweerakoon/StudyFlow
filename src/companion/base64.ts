// Keep WebView's existing atob validation, including its padding rules. A
// preallocated byte buffer avoids materializing an array of characters for
// every packet and each attachment restored during a sync.
export function decodeBytes(text: string) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function encodeBytes(bytes: Uint8Array) {
  if ('toBase64' in bytes && typeof bytes.toBase64 === 'function') return bytes.toBase64() as string;
  // Older WebViews lack Uint8Array.toBase64. Bound each call's argument count.
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

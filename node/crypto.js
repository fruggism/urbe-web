export const randomUUID = () => globalThis.crypto.randomUUID();
export const randomFillSync = (a) => { globalThis.crypto.getRandomValues(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)); return a; };
export default { randomUUID, randomFillSync };

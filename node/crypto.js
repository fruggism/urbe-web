export const randomUUID = () => crypto.randomUUID();
export const randomFillSync = (a) => { crypto.getRandomValues(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)); return a; };
export default { randomUUID, randomFillSync };

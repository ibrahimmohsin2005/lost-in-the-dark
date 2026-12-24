/** Cheap deterministic wobble for knocking shapes about. */
export const lumpy = (x: number, y: number, z: number, k: number) =>
  Math.sin(x * 9.1 + k) * Math.sin(y * 11.3 + k * 2.7) * Math.sin(z * 8.3 + k * 1.3);

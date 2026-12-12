// Use the same two-pixel highlights and stepped shapes as Bloom’s meadow.
// Coordinates are in scene pixels, with a fixed height and a responsive width.
export const height = 112;
export const blue = "#2851ff";
export const white = "#ffffff";

// Scenes are drawn at four device pixels per scene pixel so they stay sharp when scaled.
const scale = 4;

export function paint(
  canvas: HTMLCanvasElement,
  width: number,
  rows = height,
  seed = 41,
) {
  canvas.width = width * scale;
  canvas.height = rows * scale;
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  function rand(n: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed * n) / 4294967296);
  }

  function box(x: number, y: number, w: number, h: number, ink: string) {
    ctx.fillStyle = ink;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }
  function dot(x: number, y: number, ink: string) {
    box(x, y, 1, 1, ink);
  }
  function oval(x: number, y: number, rx: number, ry: number, ink: string) {
    for (let j = -ry; j <= ry; j++) {
      const d = Math.round(rx * Math.sqrt(1 - (j / (ry + 0.25)) ** 2));
      box(x - d, y + j, d * 2 + 1, 1, ink);
    }
  }
  function line(x: number, y: number, toX: number, toY: number, ink: string) {
    const steps = Math.max(
      1,
      Math.ceil(Math.abs(toX - x)),
      Math.ceil(Math.abs(toY - y)),
    );
    for (let i = 0; i <= steps; i++)
      dot(x + ((toX - x) * i) / steps, y + ((toY - y) * i) / steps, ink);
  }
  function cloud(x: number, y: number, size: number) {
    const shadow = "#c8deff",
      light = "#e4efff";
    for (let i = 0; i < size; i++) {
      const t = i / size;
      const rise =
        t < 0.18 || t > 0.85
          ? 0
          : t < 0.32 || t > 0.72
            ? 1
            : t < 0.47 || t > 0.62
              ? 2
              : 3;
      const d =
        1 + Math.round(((rise + (i > size * 0.6 ? 0.2 : 0)) * size) / 16);
      box(x + i, y - d, 1, d, light);
    }
    box(x, y, size, 1, shadow);
    box(x + size * 0.18, y + 3, size * 0.41, 1, light);
  }
  function house(x: number, y: number, s: number, roof = "#ff7246") {
    box(x - s, y - s, s * 2, s, "#fff9de");
    box(x + 1, y - s, s - 1, s, "#b6c9f3");
    box(x - 2, y - 3, 2, 3, "#495d99");
    box(x + 2, y - 4, 2, 2, "#526795");
    for (let j = 0; j < s; j++)
      box(
        x - s + j - 1,
        y - s - j,
        2 * (s - j) + 2,
        1,
        j === 0 ? "#cd5645" : roof,
      );
    box(x - 1, y - 2 * s + 1, 3, 1, "#ffad67");
  }
  function bud(x: number, y: number, color = blue, s = 1) {
    const shape = [
      "   ####   ",
      "  ######  ",
      "  ######  ",
      "###o##o###",
      "###o##o###",
      "###o##o###",
      "####oo####",
      "  ######  ",
      "  ######  ",
      "   ####   ",
    ];
    box(x - 1, y - 5 * s, 2, 5 * s, "#137d78");
    line(x, y - 1, x + 4, y - 4, "#137d78");
    box(x + 2, y - 4, 4, 2, "#137d78");
    shape.forEach((row, j) =>
      [...row].forEach((ch, i) => {
        if (ch !== " ")
          box(
            x + (i - 5) * s,
            y + (j - 13) * s,
            s,
            s,
            ch === "o" ? white : color,
          );
      }),
    );
  }
  function grass(x: number, y: number, depth: number) {
    box(x, y, 1, depth, "#35b67c");
    box(x, y, 1, Math.min(depth, 5 + rand(5)), "#7bd356");
    box(x, y, 1, Math.min(depth, 1 + rand(3)), "#cced65");
    for (let j = 0; j < depth * 0.23; j++)
      dot(
        x,
        y + rand(depth),
        ["#9bdf64", "#51c961", "#78d65d", "#138e77"][rand(4)],
      );
    if (rand(3) === 0)
      box(
        x,
        y + rand(depth),
        1 + rand(2),
        1,
        [white, white, "#ffe93c", "#ff8c53"][rand(4)],
      );
  }
  return { width, box, dot, oval, line, house, cloud, bud, grass, rand };
}
export type Pen = ReturnType<typeof paint>;
export type Scene = {
  name: string;
  draw: (back: Pen, front: Pen) => void;
  sprite: {
    width: number;
    height: number;
    top: number;
    left: number;
    draw: (p: Pen) => void;
  };
};
